import hashlib
import json
import logging
import shutil
import time
from contextlib import asynccontextmanager
from pathlib import Path
from threading import Event, Thread
from uuid import UUID, uuid4

import cv2
import psycopg
from fastapi import Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import FileResponse
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field

from preprocessing import ImagePipeline, PreprocessingStep, image_files, manifest, signature
from sampling import Sampler, SamplingStep
from dense import build_surface
from reuse import find_source, original_model, result_available, restore_prefixes, reuse_file, save_prefixes
from pipeline import reconstruct, read_model, carve

DATA = Path('/datasets')
STORE = Path('/artifacts')


def db():
    return psycopg.connect(row_factory=dict_row)


def profile(request: Request, response: Response):
    try:
        owner = UUID(request.cookies.get('selector', ''))
    except ValueError:
        owner = uuid4()
        response.set_cookie('selector', str(owner), httponly=True, samesite='strict', max_age=31536000)
    with db() as conn:
        conn.execute('INSERT INTO profiles VALUES (%s) ON CONFLICT DO NOTHING', (owner,))
    return owner


def catalog():
    return {p.name: p for p in sorted(DATA.iterdir()) if p.is_dir() and not p.is_symlink()
            and not p.name.startswith('.')}


def dataset_folder(name, source=None):
    folder = catalog().get(name)
    if not folder:
        raise HTTPException(404, 'Папка не подключена')
    if source:
        if Path(source).name != source or not source.startswith(name + '_'):
            raise HTTPException(404, 'Неизвестная папка обработки')
        folder = folder / source
        if not manifest(folder, verify=False):
            raise HTTPException(404, 'Папка обработки отсутствует или изменена')
    return folder


def scan(name, source=None):
    files = image_files(dataset_folder(name, source))
    return files, *signature(files)


def process(job):
    start = time.monotonic()
    progress = job['progress']
    offset = 0
    shared_cloud = None
    timings = progress['timings'] = {}
    path = STORE / str(job['id'])

    def report(stage, **fields):
        elapsed = round(offset + time.monotonic() - start, 6)
        # Boundaries are cumulative. Store only the time since the preceding module.
        def finish(name):
            timings[name] = round(max(0, elapsed - sum(timings.values())), 6)

        if stage == 'sfm' and 'matches' in fields:
            finish('matching')
        if stage == 'adjustment' and 'sfm' not in timings:
            finish('sfm')
        if stage == 'mesh' and 'faces' in fields:
            finish('mesh')
        if stage == 'done':
            # The last module reported its result before the progress write.
            elapsed = progress['elapsed']
        if stage == 'dense' and 'dense_points' in fields:
            if shared_cloud:
                elapsed = offset
            else:
                finish('dense')
            fields['dense_seconds'] = elapsed
        if stage == 'sparse':
            if stage_reused >= 3:
                elapsed = offset
            else:
                finish('adjustment' if config.get('ba_iterations') else 'sfm')
            fields['sfm_seconds'] = elapsed
        progress.update(fields, stage=stage, elapsed=elapsed)
        status = stage if stage in ('done', 'failed') else 'running'
        with db() as conn:
            conn.execute('UPDATE reconstructions SET progress=%s,status=%s,updated_at=now() WHERE id=%s',
                         (Jsonb(progress), status, job['id']))
    try:
        files, fingerprint, _ = scan(job['dataset'], job['source_folder'])
        if fingerprint != (job['source_fingerprint'] or job['fingerprint']):
            raise ValueError('Набор изменился. Повторите выборку.')
        path.mkdir()
        config = dict(progress['pipeline'], dataset=job['dataset'])
        with db() as conn:
            stage_reused, source, origin = find_source(conn, job['selection_id'], config, STORE)
        if stage_reused:
            stages = ['input','matching','sfm','adjustment']
            limit = (0, 2, 3, 4, 4)[stage_reused]
            timings.update({k: source['timings'][k] for k in stages[:limit] if k in source['timings']})
            progress['reused'] = list(timings)
            progress['source_run'] = origin.name
            progress.update({k: source[k] for k in ('total','processed','features','matches','pairs',
                            'sift_device','matching_device') if k in source})
            offset = round(sum(timings.values()), 6)
        if job['pairs']:
            with (path / 'pairs.txt').open('w') as stream:
                for a, b in job['pairs']:
                    stream.write(f'{files[a-1].name} {files[b-1].name}\n')
            report('features', requested_pairs=len(job['pairs']))
        if stage_reused < 3:
            model = None
            if stage_reused:
                reuse_file(origin/'matches.jpg', path/'matches.jpg')
                if stage_reused == 1:
                    shutil.copyfile(origin/'features.db', path/'features.db')
                else:
                    model = original_model(origin, source['pipeline'])
                start = time.monotonic()
            else:
                timings['input'] = round(time.monotonic()-start, 6)
            reconstruct(files[0].parent, [files[i-1].name for i in job['frames']], path, report, config,
                        matched=bool(stage_reused), initial_model=model)
        else:
            for filename in ('frames.txt','matches.jpg','images.txt','cameras.txt','points3D.txt','sparse.ply'):
                reuse_file(origin / filename, path / filename)
            report('sparse', **{k: source[k] for k in
                ('points','registered','error','orientation','cameras') if k in source})
        if len(config['stages']) > 3:
            offset = progress['sfm_seconds']
            start = time.monotonic()
            cameras, points, _ = read_model(path)
            if 'visual_hull' in config['stages']:
                carve(files[0].parent, path, cameras, points, report, config['resolution'])
            else:
                if stage_reused == 4:
                    shared_cloud = (origin/'dense.ply', source['dense_points'], source.get('dense_bounds'))
                    offset = source['dense_seconds']
                    timings['dense'] = source['timings']['dense']
                    progress['reused'].append('dense')
                    start = time.monotonic()
                build_surface(files[0].parent, path, cameras, points, report, config, shared_cloud)
        report('done')
    except Exception as exc:
        logging.exception('Reconstruction %s failed',job['id'])
        report('failed', message=exc.detail if isinstance(exc, HTTPException) else str(exc) if isinstance(exc, ValueError)
               else 'Ошибка обработки. Проверьте снимки и журнал сервиса api.')


def worker(stop):
    while not stop.is_set():
        try:
            with db() as conn:
                job = conn.execute('''SELECT r.id,r.selection_id,r.progress,s.dataset,s.fingerprint,s.frames,s.pairs,s.source_folder,s.source_fingerprint
                    FROM reconstructions r JOIN selections s ON s.id=r.selection_id
                    WHERE status='queued' ORDER BY r.created_at LIMIT 1 FOR UPDATE OF r SKIP LOCKED''').fetchone()
                if job:
                    conn.execute("UPDATE reconstructions SET status='running' WHERE id=%s", (job['id'],))
            if job:
                process(job)
                continue
        except Exception:
            logging.exception('Worker failed')
        stop.wait(.5)


@asynccontextmanager
async def lifespan(app):
    # This local deployment has one worker and runs one CPU-intensive job at a time.
    with db() as conn:
        conn.execute("""CREATE TABLE IF NOT EXISTS dataset_catalog (
            owner uuid NOT NULL REFERENCES profiles(id),
            dataset text NOT NULL,
            alias text NOT NULL,
            cover integer NOT NULL CHECK (cover > 0),
            PRIMARY KEY (owner, dataset)
        )""")
        conn.execute("""CREATE TABLE IF NOT EXISTS sampling_cache (
            owner uuid NOT NULL REFERENCES profiles(id),
            dataset text NOT NULL,
            fingerprint text NOT NULL,
            digest text NOT NULL,
            state jsonb NOT NULL,
            PRIMARY KEY (owner,dataset,fingerprint,digest)
        )""")
        # Migrate existing volumes. A stride alone no longer identifies a sample.
        conn.execute("""ALTER TABLE selections
            ADD COLUMN IF NOT EXISTS source_folder text,
            ADD COLUMN IF NOT EXISTS source_fingerprint text,
            ADD COLUMN IF NOT EXISTS pairs jsonb NOT NULL DEFAULT '[]',
            ADD COLUMN IF NOT EXISTS variant text NOT NULL DEFAULT '',
            DROP CONSTRAINT IF EXISTS selections_owner_dataset_fingerprint_start_index_stride_key""")
        conn.execute("""CREATE UNIQUE INDEX IF NOT EXISTS selection_variant
            ON selections(owner,dataset,fingerprint,start_index,stride,variant)""")
        conn.execute("""CREATE TABLE IF NOT EXISTS studio_history (
            id uuid PRIMARY KEY, owner uuid NOT NULL REFERENCES profiles(id),
            dataset text NOT NULL, fingerprint text NOT NULL, studio int NOT NULL,
            snapshot jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT now())""")
        conn.execute("""UPDATE reconstructions SET status='failed',
            progress=progress || %s WHERE status='running'""",
            (Jsonb({'stage':'failed','message':'Сервис перезапущен. Запустите повторно.'}),))
    stop = Event()
    Thread(target=worker, args=(stop,), daemon=True).start()
    yield
    stop.set()


app = FastAPI(lifespan=lifespan)


@app.get('/api/health')
def health():
    with db() as conn:
        conn.execute('SELECT 1')
    return {'ok':True}


def dataset_info(name):
    files, fingerprint, size = scan(name)
    if not files:
        return None
    im = cv2.imread(str(files[0]))
    if im is None:
        return None
    return dict(name=name, count=len(files), width=im.shape[1], height=im.shape[0],
                size=size, fingerprint=fingerprint)


@app.get('/api/datasets')
def datasets(available: bool = False, owner: UUID = Depends(profile)):
    with db() as conn:
        rows = conn.execute('SELECT dataset,alias,cover FROM dataset_catalog WHERE owner=%s',
                            (owner,)).fetchall()
    registered = {row['dataset']: row for row in rows}
    items = []
    for name in catalog():
        if available == (name in registered):
            continue
        item = dataset_info(name)
        if item:
            if not available:
                row = registered[name]
                item.update(alias=row['alias'], cover=min(row['cover'], item['count']))
            items.append(item)
    return items


class DatasetRegistration(BaseModel):
    name: str
    alias: str = Field(max_length=256)
    cover: int = Field(ge=1)


@app.post('/api/datasets', status_code=201)
def register_dataset(params: DatasetRegistration, owner: UUID = Depends(profile)):
    item = dataset_info(params.name)
    if not item or params.cover > item['count']:
        raise HTTPException(422, 'Состав папки изменился. Обновите список.')
    alias = params.alias.strip() or params.name
    with db() as conn:
        result = conn.execute('''INSERT INTO dataset_catalog (owner,dataset,alias,cover)
            VALUES (%s,%s,%s,%s) ON CONFLICT DO NOTHING''',
            (owner, params.name, alias, params.cover))
        if not result.rowcount:
            raise HTTPException(409, 'Датасет уже добавлен.')
    return dict(item, alias=alias, cover=params.cover)


@app.get('/api/images/{dataset}/{number}')
def image(dataset: str, number: int, folder: str | None = None):
    directory = dataset_folder(dataset, folder)
    if folder:
        # Generated names map directly to original indices. No directory scan per thumbnail.
        path = directory / f'{number:08d}.png'
        if number < 1 or path.is_symlink() or not path.is_file():
            raise HTTPException(404)
    else:
        files = image_files(directory)
        if not 1 <= number <= len(files):
            raise HTTPException(404)
        path = files[number-1]
    return FileResponse(path, headers={'Cache-Control':'private, max-age=60'})



SelectionStep = SamplingStep | PreprocessingStep


class Selection(BaseModel):
    steps: list[SelectionStep] | None = None
    dataset: str
    stride: int = Field(default=1, ge=1)
    start: int = Field(default=0, ge=0)


@app.post('/api/selections')
def select(params: Selection, owner: UUID = Depends(profile)):
    with db() as conn:
        return create_select(conn, params, owner)


def create_select(conn, params: Selection, owner: UUID, prefixes=None):
    if prefixes is not None and () in prefixes:
        files, fingerprint, input_seconds = prefixes[()]
    else:
        start = time.perf_counter()
        files, fingerprint, _ = scan(params.dataset)
        input_seconds = time.perf_counter()-start
        if prefixes is not None:
            prefixes[()] = (files, fingerprint, input_seconds)
    steps = params.steps
    if steps is None:
        steps = [SamplingStep(module='uniform', start=params.start, stride=params.stride)]
    if not files:
        raise HTTPException(422, 'В папке нет снимков.')
    pipeline = ImagePipeline(files, fingerprint)
    pending = []
    if prefixes is not None:
        pending = restore_prefixes(conn, owner, params.dataset, fingerprint, files, steps, prefixes)
        input_seconds = prefixes[()][2]
    try:
        sampler = Sampler(files)
        frames, pairs = sampler.select(steps, pipeline, prefixes)
    except (OSError, cv2.error) as exc:
        logging.exception('Image processing failed')
        raise HTTPException(422, 'Не удалось обработать снимки. Проверьте права на папку и свободное место.') from exc
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    save_prefixes(conn, owner, params.dataset, fingerprint, prefixes, pending)
    first, stride, variant = 0, 1, ''
    if all(step.module == 'uniform' for step in steps):
        for step in steps:
            first += stride * step.start
            stride *= step.stride
            if stride > 2147483647:
                raise HTTPException(422,'Слишком большой суммарный шаг.')
    else:
        variant = hashlib.sha256(json.dumps([[s.model_dump() for s in steps], frames, pairs], sort_keys=True).encode()).hexdigest()
    source = pipeline.stages[-1]['folder'] if pipeline.stages else None
    source_hash = pipeline.fingerprint if source else None
    if source:
        variant = hashlib.sha256((variant+source+source_hash).encode()).hexdigest()
    durations = [input_seconds, *sampler.step_seconds]
    ms = round(sum(durations)*1000)
    result = conn.execute('''INSERT INTO selections
        (id,owner,dataset,fingerprint,start_index,stride,frames,elapsed_ms,pairs,variant,source_folder,source_fingerprint)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
        ON CONFLICT (owner,dataset,fingerprint,start_index,stride,variant)
        DO UPDATE SET frames=excluded.frames, elapsed_ms=excluded.elapsed_ms RETURNING id,frames,pairs,start_index,stride,fingerprint''',
        (uuid4(),owner,params.dataset,fingerprint,first,stride,Jsonb(frames),ms,Jsonb(pairs),variant,source,source_hash)).fetchone()
    return dict(result, elapsed_ms=ms, timings=durations,
                reused=len(steps)-len(pending) if prefixes is not None else 0, folder=source, preprocessing=pipeline.stages)


class Reconstruction(BaseModel):
    stages: list[str] = ['sift', 'exhaustive', 'colmap', 'visual_hull']
    shared_sfm: UUID | None = None
    ba_iterations: int = Field(default=0, ge=0, le=500)
    min_angle: float = Field(default=3, gt=0, le=90)
    min_inliers: int = Field(default=25, ge=8, le=10000)
    peak: float = Field(default=.002, gt=0, le=.1)
    max_side: int = Field(default=800, ge=320, le=1280)
    planes: int = Field(default=80, ge=16, le=128)
    depth: int = Field(default=9, ge=5, le=10)
    resolution: int = Field(default=144, ge=64, le=192)


@app.post('/api/selections/{selection}/runs' , status_code=202)
def launch(selection: UUID, params: Reconstruction, owner: UUID = Depends(profile)):
    with db() as conn:
        return create_launch(conn, selection, params, owner)


def create_launch(conn, selection: UUID, params: Reconstruction, owner: UUID, reuse=True, selection_ms=None):
    bases = [['sift', 'exhaustive', engine] for engine in ('colmap', 'glomap', 'meshroom')]
    tails = [[], ['visual_hull'], ['mvs_dense'], ['poisson'], ['mvs_dense','poisson']]
    if params.stages[:3] not in bases or params.stages[3:] not in tails:
        raise HTTPException(422,'Проверьте порядок модулей реконструкции.')
    row = conn.execute('SELECT frames,pairs,elapsed_ms FROM selections WHERE id=%s AND owner=%s FOR UPDATE',
                       (selection,owner)).fetchone()
    if not row:
        raise HTTPException(404)
    if len(row['frames'])<4:
        raise HTTPException(422,'Выберите минимум четыре кадра с перекрытием.')
    values = params.model_dump(mode='json')
    if row['pairs']:
        values['stages'][1] = 'selected_pairs'
    config = Jsonb(values)
    if params.shared_sfm:
        shared = conn.execute('''SELECT progress FROM reconstructions
            WHERE id=%s AND selection_id=%s''', (params.shared_sfm,selection)).fetchone()
        previous = shared['progress']['pipeline'] if shared else {}
        defaults = {'ba_iterations': 0, 'peak': None, 'min_angle': 3, 'min_inliers': 25}
        if (previous.get('stages', [])[:3] != values['stages'][:3]
                or any(previous.get(k, default) != values[k] for k, default in defaults.items())):
            raise HTTPException(422,'Несовместимая ветка SfM.')
    if reuse:
        active=conn.execute("""SELECT id FROM reconstructions WHERE selection_id=%s
                           AND status IN ('queued','running') AND progress->'pipeline'=%s""",(selection,config)).fetchone()
        if active:
            return active
    return conn.execute("INSERT INTO reconstructions (id,selection_id,created_at,progress) VALUES (%s,%s,clock_timestamp(),jsonb_build_object('pipeline',%s,'selection_ms',%s::bigint)) RETURNING id",
                        (uuid4(),selection,config,selection_ms if selection_ms is not None else row['elapsed_ms'])).fetchone()


@app.get('/api/runs')
def history(owner: UUID = Depends(profile)):
    with db() as conn:
        return conn.execute('''SELECT r.id,r.status,r.progress,r.created_at,s.dataset,s.fingerprint,
            s.stride,s.start_index,COALESCE((r.progress->>'selection_ms')::bigint,s.elapsed_ms) AS elapsed_ms,s.frames,s.pairs,s.source_folder FROM reconstructions r
            JOIN selections s ON s.id=r.selection_id WHERE s.owner=%s ORDER BY r.created_at DESC''',
            (owner,)).fetchall()


@app.get('/api/runs/{run}')
def status(run: UUID, owner: UUID = Depends(profile)):
    with db() as conn:
        row = conn.execute('''SELECT r.id,r.status,r.progress,COALESCE((r.progress->>'selection_ms')::bigint,s.elapsed_ms) AS elapsed_ms FROM reconstructions r
            JOIN selections s ON s.id=r.selection_id WHERE s.owner=%s AND r.id=%s''',(owner,run)).fetchone()
    if not row:
        raise HTTPException(404)
    return row


def camera_views(path):
    # Keep the marker index aligned with read_model, but navigate in input order.
    order = {name: i for i, name in enumerate((path/'frames.txt').read_text().splitlines())}
    with (path/'cameras.txt').open() as stream:
        camera = next(line for line in stream if not line.startswith('#')).split()
    width, height, focal, cx, cy = map(float, camera[2:7])
    views = []
    with (path/'images.txt').open() as stream:
        lines = (line for line in stream if not line.startswith('#'))
        for marker, line in enumerate(lines):
            fields = line.strip().split(maxsplit=9)
            views.append(dict(marker=marker, name=fields[9], rotation=list(map(float, fields[1:5]))))
            next(lines)  # 2D observations
    views.sort(key=lambda view: order.get(view['name'], len(order)))
    return dict(width=width, height=height, focal=focal, cx=cx, cy=cy, views=views)


@app.get('/api/runs/{run}/views')
def registered_views(run: UUID, owner: UUID = Depends(profile)):
    if 'points' not in status(run, owner)['progress']:
        raise HTTPException(404)
    try:
        return camera_views(STORE / str(run))
    except (OSError, ValueError, IndexError, StopIteration) as exc:
        raise HTTPException(404, 'Параметры камер недоступны.') from exc


@app.get('/api/runs/{run}/{filename}')
def artifact(run: UUID, filename: str, owner: UUID = Depends(profile)):
    row = status(run,owner)
    required={'pairs.txt':'requested_pairs','matches.jpg':'pairs','sparse.ply':'points','dense.ply':'dense_points','mesh.ply':'faces','images.txt':'points',
              'cameras.txt':'points','points3D.txt':'points','frames.txt':'features'}
    path=STORE/str(run)/filename
    if filename not in required or required[filename] not in row['progress'] or not path.is_file():
        raise HTTPException(404)
    return FileResponse(path)


class Branch(Reconstruction):
    sfm: int
    output: int


class StudioRun(BaseModel):
    dataset: str
    fingerprint: str
    graph: list[dict]
    samples: list[dict] = Field(min_length=1)
    sample: int = Field(ge=0)
    steps: list[list[SelectionStep]] | None = None
    plans: list[Branch] | None = None


@app.post('/api/studio')
def run_studio(run: StudioRun, owner: UUID = Depends(profile)):
    snapshot = run.model_dump(exclude={'dataset','fingerprint','steps','plans'})
    with db() as conn:
        if run.steps and run.sample == 0 and len(run.steps) == len(run.samples):
            studio = 1
            prefixes = {}
            for sample, steps in zip(snapshot['samples'], run.steps):
                result = create_select(conn, Selection(dataset=run.dataset, steps=steps), owner, prefixes)
                if result['fingerprint'] != run.fingerprint:
                    raise HTTPException(409, 'Обновите каталог, набор изменился')
                sample.update(selection=str(result['id']), frames=result['frames'], pairs=result['pairs'],
                              folder=result['folder'], preprocessing=result['preprocessing'],
                              graph=bool(result['pairs']),
                              elapsed=result['elapsed_ms'], timings=result['timings'], reused=result['reused'], outputs=[], jobs={})
        elif run.plans and run.sample < len(run.samples):
            studio = 2
            sample = snapshot['samples'][run.sample]
            row = conn.execute('''SELECT id FROM selections WHERE owner=%s AND dataset=%s
                AND fingerprint=%s AND id=%s''',
                (owner, run.dataset, run.fingerprint, sample.get('selection'))).fetchone()
            if not row:
                raise HTTPException(404, 'Выборка не найдена')
            previous_jobs = sample.get('jobs', {})
            sample['jobs'] = {}
            for branch in run.plans:
                plan = Reconstruction(**branch.model_dump(exclude={'output','sfm','shared_sfm'}))
                key = str(branch.output)
                previous = previous_jobs.get(key)
                if previous:
                    prior = conn.execute('''SELECT progress FROM reconstructions
                        WHERE id::text=%s AND selection_id=%s AND status='done' ''',
                        (str(previous), row['id'])).fetchone()
                    if prior:
                        old = prior['progress']['pipeline']
                        if (old['stages'][2:] == plan.stages[2:] and
                                all(old.get(k) == v for k,v in plan.model_dump().items()
                                    if k not in ('shared_sfm','stages')) and
                                result_available(STORE/str(previous), plan.stages)):
                            sample['jobs'][key] = previous
                            continue
                job = create_launch(conn, row['id'], plan, owner, reuse=False, selection_ms=sample.get('elapsed'))
                sample['jobs'][key] = str(job['id'])
        else:
            raise HTTPException(422, 'Проверьте выходы конвейера')
        conn.execute('''INSERT INTO studio_history (id,owner,dataset,fingerprint,studio,snapshot)
            VALUES (%s,%s,%s,%s,%s,%s)''',
            (uuid4(),owner,run.dataset,run.fingerprint,studio,Jsonb(snapshot)))
    return snapshot


@app.get('/api/studio')
def studio_history(dataset: str, fingerprint: str, owner: UUID = Depends(profile)):
    with db() as conn:
        return conn.execute("""
            SELECT h.id, studio, h.created_at,
                CASE WHEN studio=1 THEN snapshot->'graph' ELSE active->'pipeline' END AS graph,
                (SELECT jsonb_agg(jsonb_build_object('name', item->'name',
                    'count', jsonb_array_length(item->'frames')))
                 FROM jsonb_array_elements(CASE WHEN studio=1 THEN snapshot->'samples'
                    ELSE jsonb_build_array(active) END) item) AS items,
                (SELECT jsonb_agg(r.status) FROM jsonb_each_text(active->'jobs') job
                 JOIN reconstructions r ON r.id=job.value::uuid
                 JOIN selections s ON s.id=r.selection_id WHERE s.owner=h.owner) AS statuses
            FROM studio_history h
            CROSS JOIN LATERAL (SELECT snapshot->'samples'->(snapshot->>'sample')::int AS active) a
            WHERE h.owner=%s AND h.dataset=%s AND h.fingerprint=%s ORDER BY h.created_at DESC
            """, (owner,dataset,fingerprint)).fetchall()


@app.get('/api/studio/{entry}')
def studio_snapshot(entry: UUID, owner: UUID = Depends(profile)):
    with db() as conn:
        row = conn.execute('SELECT studio,snapshot FROM studio_history WHERE id=%s AND owner=%s',
                           (entry,owner)).fetchone()
    if not row:
        raise HTTPException(404)
    return row
