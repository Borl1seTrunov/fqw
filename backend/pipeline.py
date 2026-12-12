"""Reconstruction. COLMAP for geometry, silhouette carving for turntable images."""
import os
import sys
import re
import sqlite3
import struct
import subprocess
import time
from pathlib import Path

import cv2
import numpy as np
from scipy.ndimage import gaussian_filter
from scipy.spatial.transform import Rotation
from skimage.measure import marching_cubes

from meshroom import meshroom_mapping


def write_ply(path, vertices, colors, triangles=None):
    triangles = [] if triangles is None else triangles
    header = f"""ply
format binary_little_endian 1.0
element vertex {len(vertices)}
property float x
property float y
property float z
property uchar red
property uchar green
property uchar blue
element face {len(triangles)}
property list uchar int vertex_indices
end_header
"""
    data = np.empty(len(vertices), dtype=[('xyz', '<f4', 3), ('rgb', 'u1', 3)])
    data['xyz'], data['rgb'] = vertices, colors
    with path.open('wb') as out:
        out.write(header.encode())
        data.tofile(out)
        if len(triangles):
            faces = np.empty(len(triangles), dtype=[('size', 'u1'), ('ids', '<i4', 3)])
            faces['size'], faces['ids'] = 3, triangles
            faces.tofile(out)


def preview_matches(db, folder, path):
    with sqlite3.connect(db) as con:
        row = con.execute(
            'SELECT pair_id,rows,data FROM two_view_geometries ORDER BY rows DESC LIMIT 1'
        ).fetchone()
        if not row or not row[1]:
            raise ValueError('Нет геометрически согласованных пар. Уменьшите шаг выборки.')
        pair, count, raw = row
        images, points = [], []
        for image_id in divmod(pair, 2147483647):
            name, cols, blob = con.execute(
                'SELECT name,cols,data FROM images JOIN keypoints USING(image_id) WHERE image_id=?',
                (image_id,)).fetchone()
            images.append(cv2.imread(str(folder / name)))
            points.append(np.frombuffer(blob, np.float32).reshape(-1, cols)[:, :2])
        matches = np.frombuffer(raw, np.uint32).reshape(-1, 2)
        canvas = np.hstack(images)
        for a, b in matches[::max(1, count // 60)]:
            p = tuple(points[0][a].astype(int))
            q = tuple(points[1][b].astype(int) + [images[0].shape[1], 0])
            cv2.line(canvas, p, q, (0, 205, 170), 1, cv2.LINE_AA)
            for pt in (p, q):
                cv2.circle(canvas, pt, 3, (0, 255, 215), -1)
        cv2.imwrite(str(path), canvas)
        return con.execute('SELECT count(*),sum(rows) FROM two_view_geometries WHERE rows>0').fetchone()


def read_model(path):
    def records(filename):
        with (path / filename).open() as f:
            yield from (line for line in f if not line.startswith('#'))
    cam = next(records('cameras.txt')).split()
    f, cx, cy = map(float, cam[4:7])
    K = np.array([[f, 0, cx], [0, f, cy], [0, 0, 1]])
    cameras = []
    lines = records('images.txt')
    for line in lines:
        items = line.strip().split(maxsplit=9)
        q = np.array(items[1:5], float)
        R = Rotation.from_quat(np.roll(q, -1)).as_matrix()
        t = np.array(items[5:8], float)
        cameras.append((items[9], K @ np.column_stack((R, t)), -R.T @ t))
        next(lines)
    points = np.array([ln.split()[1:8] for ln in records('points3D.txt')], float)
    return cameras, points, (np.diag([1,-1,-1]) @ R).flatten().tolist()


def carve(folder, path, cameras, points, report, n):
    # Bounds are in the arbitrary coordinate system of the sparse reconstruction.
    low, high = np.percentile(points[:, :3], [3, 97], axis=0)
    center = (low + high) / 2
    radius = np.max(high - low) * .81
    spacing = 2 * radius / (n - 1)
    origin = center - radius
    grid = np.indices((n, n, n), dtype=np.float32).reshape(3, -1).T
    grid *= spacing
    grid += origin
    votes = np.zeros(len(grid), np.uint16)
    views = []
    for name, projection, camera in cameras:
        image = cv2.imread(str(folder / name))
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        mask = cv2.morphologyEx((gray > 30).astype('uint8'), cv2.MORPH_CLOSE,
                                np.ones((7, 7), np.uint8))
        contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        if not contours:
            continue
        cv2.drawContours(mask, [max(contours, key=cv2.contourArea)], -1, 1, -1)
        views.append((projection, image, mask, camera))
        for start in range(0, len(grid), 200000):
            xyz = grid[start:start+200000]
            uvz = xyz @ projection[:, :3].astype('f').T + projection[:, 3].astype('f')
            uv = np.rint(uvz[:, :2] / uvz[:, 2:]).astype(np.int32)
            x, y = uv.T
            ok = (uvz[:, 2] > 0) & (x >= 0) & (x < gray.shape[1]) & (y >= 0) & (y < gray.shape[0])
            votes[start:start+len(xyz)][ok] += mask[y[ok], x[ok]]
        report('mesh', views_used=len(views))
    field = gaussian_filter(votes.reshape(n,n,n).astype('f'), .85)
    level = len(views) - max(.5, len(views)*.07)
    if field.max() <= level or field.min() >= level:
        raise ValueError('Не удалось согласовать силуэты. Нужны кадры объекта на тёмном фоне.')
    field[[0,-1],:,:] = field[:,[0,-1],:] = field[:,:,[0,-1]] = 0
    vertices, triangles, normals, _ = marching_cubes(field, level, allow_degenerate=False)
    vertices = vertices * spacing + origin
    colors = np.zeros_like(vertices)
    weight = np.zeros((len(vertices),1))
    for projection, image, mask, camera in views:
        uvz = vertices @ projection[:, :3].T + projection[:, 3]
        x, y = np.rint(uvz[:, :2] / uvz[:, 2:]).astype(int).T
        valid = (x>=0)&(x<image.shape[1])&(y>=0)&(y<image.shape[0])
        x, y = x[valid], y[valid]
        look = camera - vertices[valid]
        look /= np.linalg.norm(look,axis=1,keepdims=True)
        w = (np.maximum(0,(look*normals[valid]).sum(1))**4*mask[y,x])[:,None]
        colors[valid] += image[y,x,::-1]*w
        weight[valid] += w
    colors = np.divide(colors, weight, out=np.full_like(colors,150), where=weight>0)
    write_ply(path / 'mesh.ply', vertices, colors, triangles)
    report('mesh', vertices=len(vertices), faces=len(triangles),
           bounds=np.ptp(vertices,axis=0).round(3).tolist())


def reconstruct(folder, files, path, report, config, matched=False, initial_model=None):
    db = path / 'features.db'
    selected = path / 'frames.txt'
    selected.write_text(''.join(f'{name}\n' for name in files))
    models = path / 'models'
    models.mkdir()

    def colmap(cmd, **opts):
        args = ['colmap', cmd]
        for key, value in opts.items():
            args.extend(['--'+key, str(value)])
        with (path / 'colmap.log').open('a') as log:
            proc = subprocess.Popen(args, stdout=log, stderr=subprocess.STDOUT)
            try:
                while proc.poll() is None:
                    try:
                        proc.wait(timeout=.45)
                        break
                    except subprocess.TimeoutExpired:
                        pass
                    if cmd in ('feature_extractor', 'exhaustive_matcher', 'matches_importer') and db.exists():
                        try:
                            with sqlite3.connect(db, timeout=.1) as conn:
                                frames, features = conn.execute('SELECT count(*),sum(rows) FROM keypoints').fetchone()
                                if frames:
                                    report('features' if cmd=='feature_extractor' else 'matching',
                                           processed=frames, features=features)
                        except sqlite3.OperationalError:
                            pass
                    if cmd=='mapper':
                        lines = (path / 'colmap.log').read_text(errors='replace')
                        registrations = re.findall(r'Registering image #\d+ \((\d+)\)', lines)
                        if registrations:
                            report('sfm', registering=int(registrations[-1]))
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait()
            if proc.returncode:
                raise ValueError(f'COLMAP: ошибка на этапе {cmd}. Проверьте перекрытие кадров и шаг.')

    dataset = config.get('dataset', folder.name)
    dino = dataset.lower() == 'dinoring'
    global_sfm = 'glomap' in config.get('stages', ())
    if not matched:
        report('features', total=len(files))
        gpu = os.getenv('USE_CUDA') == '1'
        if gpu:
            report('features', sift_device='GPU')
            with (path / 'colmap.log').open('a') as log:
                result = subprocess.run(
                    [sys.executable, str(Path(__file__).with_name('sift_cuda.py')),
                     str(folder), str(path), str(config['peak']), dataset],
                    stdout=log, stderr=subprocess.STDOUT)
            gpu = result.returncode == 0
        if global_sfm and not gpu:
            # GLOMAP needs the modern rig/frame database schema, also on CPU.
            (path / 'cuda.db').unlink(missing_ok=True)
            report('features', sift_device='CPU')
            with (path / 'colmap.log').open('a') as log:
                result = subprocess.run([sys.executable, str(Path(__file__).with_name('sift_cuda.py')),
                    str(folder), str(path), str(config['peak']), dataset, 'cpu'],
                    stdout=log, stderr=subprocess.STDOUT)
            if result.returncode:
                raise ValueError('GLOMAP: не удалось сопоставить снимки. Проверьте перекрытие кадров.')
        if gpu or global_sfm:
            (path / 'cuda.db').replace(db)
            with sqlite3.connect(db) as conn:
                frames, features = conn.execute('SELECT count(*),sum(rows) FROM keypoints').fetchone()
            report('matching', processed=frames, features=features, matching_device='GPU' if gpu else 'CPU')
        else:
            report('features', sift_device='CPU')
            colmap('feature_extractor', image_path=folder, database_path=db, image_list_path=selected, **{
                'ImageReader.single_camera':1, 'ImageReader.camera_model':'SIMPLE_PINHOLE',
                'ImageReader.default_focal_length_factor':5 if dino else 1.2,
                'SiftExtraction.use_gpu':0, 'SiftExtraction.num_threads':4,
                'SiftExtraction.peak_threshold':config['peak']})
            pairs_file = path / 'pairs.txt'
            report('matching', matching_device='CPU')
            matching = dict(match_list_path=pairs_file, match_type='pairs') if pairs_file.exists() else {}
            colmap('matches_importer' if matching else 'exhaustive_matcher', database_path=db, **matching, **{
                'SiftMatching.use_gpu':0, 'SiftMatching.num_threads':4})
        pairs, matches = preview_matches(db,folder,path/'matches.jpg')
        report('sfm', pairs=pairs, matches=matches)
    else:
        report('sfm')
    best = initial_model
    if best is None:
        meshroom = 'meshroom' in config.get('stages', ())
        if meshroom:
            best = meshroom_mapping(db, folder, path, config, dino)
        elif global_sfm:
            with (path / 'colmap.log').open('a') as log:
                result = subprocess.run([sys.executable, str(Path(__file__).with_name('global_sfm.py')),
                    str(db), str(folder), str(models), str(config['min_inliers']), str(int(dino))],
                    stdout=log, stderr=subprocess.STDOUT)
            if result.returncode:
                raise ValueError('GLOMAP: ошибка глобальной реконструкции. Проверьте журнал и связи кадров.')
        else:
            colmap('mapper', image_path=folder,database_path=db,output_path=models, **{
                'Mapper.num_threads':4, 'Mapper.init_min_tri_angle':config.get('min_angle', 3),
                'Mapper.init_min_num_inliers':config.get('min_inliers', 25), 'Mapper.abs_pose_min_num_inliers':15,
                'Mapper.min_model_size':4,'Mapper.max_focal_length_ratio':12,
                'Mapper.ba_refine_focal_length':0 if dino else 1})
        if not meshroom:
            def registered(model):
                with (model/'images.bin').open('rb') as f:
                    return struct.unpack('<Q',f.read(8))[0]
            best = max(models.iterdir(),key=registered,default=None)
            if not best or registered(best)<4:
                raise ValueError('Мало зарегистрированных камер. Уменьшите шаг выборки.')
    if config.get('ba_iterations'):
        report('adjustment')
        adjusted = path / 'adjusted'
        adjusted.mkdir()
        colmap('bundle_adjuster', input_path=best, output_path=adjusted, **{
            'BundleAdjustment.max_num_iterations':config['ba_iterations'],
            'BundleAdjustment.refine_focal_length':0 if dino else 1})
        best = adjusted
    colmap('model_converter',input_path=best,output_path=path,output_type='TXT')
    cameras,points,orientation = read_model(path)
    write_ply(path/'sparse.ply',points[:,:3],points[:,3:6])
    report('sparse', orientation=orientation, registered=len(cameras), points=len(points),
           error=round(float(points[:,6].mean()),4), cameras=[c.tolist() for _,_,c in cameras])
