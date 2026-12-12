"""Saved module results are scoped to one profile and immutable input selection."""
import hashlib
import shutil

from psycopg.types.json import Jsonb
from preprocessing import image_files, manifest


def restore_prefixes(conn, owner, dataset, fingerprint, files, steps, prefixes):
    """Populate the same prefix map used for sibling branches, stopping on a miss."""
    keys = []
    prefix = ()
    for step in steps:
        prefix += (step.model_dump_json(),)
        digest = hashlib.sha256(repr(prefix).encode()).hexdigest()
        keys.append((prefix, digest))
    missing = [digest for key, digest in keys if key not in prefixes]
    if not missing:
        return []
    rows = conn.execute('''SELECT digest,state FROM sampling_cache
        WHERE owner=%s AND dataset=%s AND fingerprint=%s AND digest=ANY(%s)''',
        (owner, dataset, fingerprint, missing)).fetchall()
    states = {row['digest']: row['state'] for row in rows}
    root = files[0].parent
    for i, (key, digest) in enumerate(keys):
        if key in prefixes:
            files = prefixes[key][3]
            continue
        state = states.get(digest)
        if not state:
            return keys[i:]
        stages = state['stages']
        if stages and files[0].parent.name != stages[-1]['folder']:
            folder = root/stages[-1]['folder']
            data = manifest(folder) if folder.parent == root else None
            if not data or data['output'] != state['source']:
                return keys[i:]
            files = image_files(folder)
        prefixes[key] = (state['frames'], state['pairs'], state['duration'], files, state['source'], stages)
        prefixes[()] = (prefixes[()][0], fingerprint, state['input_seconds'])
    return []


def save_prefixes(conn, owner, dataset, fingerprint, prefixes, keys):
    for key, digest in keys:
        frames, pairs, duration, _, source, stages = prefixes[key]
        state = dict(frames=frames, pairs=pairs, duration=duration, source=source,
                     stages=stages, input_seconds=prefixes[()][2])
        conn.execute('''INSERT INTO sampling_cache(owner,dataset,fingerprint,digest,state)
            VALUES (%s,%s,%s,%s,%s) ON CONFLICT (owner,dataset,fingerprint,digest)
            DO UPDATE SET state=excluded.state''', (owner,dataset,fingerprint,digest,Jsonb(state)))


def reuse_file(source, destination):
    # Completed exports are immutable. Each run keeps its own directory entry.
    try:
        destination.hardlink_to(source)
    except OSError:
        shutil.copyfile(source, destination)


def result_available(path, stages):
    files = ['frames.txt','matches.jpg','images.txt','cameras.txt','points3D.txt','sparse.ply']
    if 'mvs_dense' in stages:
        files.append('dense.ply')
    if 'poisson' in stages or 'visual_hull' in stages:
        files.append('mesh.ply')
    return all((path/name).is_file() for name in files)


def original_model(path, config):
    if not config.get('ba_iterations'):
        return path if (path/'images.txt').is_file() else None
    models = path/'models'
    if (models/'alicevision'/'images.txt').is_file():
        return models/'alicevision'
    def size(model):
        with (model/'images.bin').open('rb') as stream:
            return int.from_bytes(stream.read(8), 'little')
    candidates = (file.parent for file in models.glob('*/images.bin')
                  if all((file.parent/name).is_file() for name in ('cameras.bin','points3D.bin')))
    return max(candidates, key=size, default=None)


def compatible_stage(config, source, path):
    old = source['pipeline']
    times = source.get('timings', {})
    if 'matching' not in times or old['peak'] != config['peak']:
        return 0
    # The CPU GLOMAP path requires the modern PyCOLMAP schema.
    match = int((path/'features.db').is_file() and (path/'matches.jpg').is_file() and
                ('glomap' not in config['stages'] or 'glomap' in old['stages'] or source.get('sift_device') == 'GPU'))
    if (old['stages'][:3] != config['stages'][:3] or 'sfm' not in times or
            any(old.get(k) != config.get(k) for k in ('min_angle', 'min_inliers'))):
        return match
    if not result_available(path, []):
        return match
    if old.get('ba_iterations', 0) != config['ba_iterations']:
        if config['ba_iterations'] and original_model(path, old):
            return 2
        return match
    if ('mvs_dense' in config['stages'] and 'dense' in times and source.get('dense_points')
            and old['planes'] == config['planes'] and old.get('max_side') == config['max_side']
            and (path/'dense.ply').is_file()):
        return 4
    return 3


def find_source(conn, selection, config, store):
    rows = conn.execute('''SELECT id,progress FROM reconstructions
        WHERE selection_id=%s AND status IN ('done','failed') AND progress ? 'timings'
        ORDER BY created_at DESC''', (selection,))
    best = (0, None, None)
    for row in rows:
        path = store/str(row['id'])
        stage = compatible_stage(config, row['progress'], path)
        if stage > best[0]:
            best = stage, row['progress'], path
        if stage == 4 or (stage == 3 and 'mvs_dense' not in config['stages']):
            break
    return best
