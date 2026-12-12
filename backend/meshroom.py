"""Adapter between the studio's verified SIFT matches and AliceVision SfM."""
import json
import os
from pathlib import Path
import sqlite3
import subprocess

import numpy as np
from scipy.spatial.transform import Rotation


def write_inputs(database, folder, work):
    with sqlite3.connect(database) as db:
        width, height, params = db.execute('SELECT width,height,params FROM cameras').fetchone()
        focal, cx, cy = np.frombuffer(params, np.float64)
        camera = dict(intrinsicId=1, width=width, height=height, type='pinhole',
                      serialNumber='studio', pxFocalLength=focal, pxInitialFocalLength=focal,
                      principalPoint=[cx, cy], sensorWidth=36, sensorHeight=36*height/width)
        views = []
        for image_id, name, cols, blob in db.execute(
                'SELECT image_id,name,cols,data FROM images JOIN keypoints USING(image_id)'):
            views.append(dict(viewId=image_id, poseId=image_id, intrinsicId=1,
                              path=str(folder/name), width=width, height=height))
            keys = np.frombuffer(blob or b'', np.float32).reshape(-1, cols)
            if cols == 6:
                # Affine keypoints store a 2x2 local frame in place of scale and angle.
                a, b, c, d = keys[:, 2:].T
                keys = np.column_stack((keys[:, :2], np.sqrt(abs(a*d-b*c)), np.arctan2(c, a)))
            np.savetxt(work/f'{image_id}.sift.feat', keys, fmt='%.9g')
        scene = dict(version=[1, 1, 0], views=views, intrinsics=[camera])
        (work/'input.sfm').write_text(json.dumps(scene))
        with (work/'matches.txt').open('w') as matches:
            for pair, count, blob in db.execute('SELECT pair_id,rows,data FROM two_view_geometries WHERE rows>0'):
                left, right = divmod(pair, 2147483647)
                matches.write(f'{left} {right}\n1\nsift {count}\n')
                np.savetxt(matches, np.frombuffer(blob, np.uint32).reshape(-1, 2), fmt='%d')


def export_model(scene, target):
    """Write a SIMPLE_PINHOLE text model including bidirectional observation tracks."""
    intrinsic = scene['intrinsics'][0]
    width, height = int(intrinsic['width']), int(intrinsic['height'])
    focal = float(intrinsic['focalLength'])*width/float(intrinsic['sensorWidth'])
    center = np.array(intrinsic['principalPoint'], float) + [width/2, height/2]
    poses = {p['poseId']: p['pose']['transform'] for p in scene.get('poses', [])}
    cameras, observations = {}, {}
    for view in scene['views']:
        pose = poses.get(view['poseId'])
        if pose is None:
            continue
        # AliceVision writes Eigen matrices in column-major order.
        rotation = np.array(pose['rotation'], float).reshape(3, 3).T
        translation = -rotation @ np.array(pose['center'], float)
        key = view['viewId']
        cameras[key] = rotation, translation, Path(view['path']).name
        observations[key] = []
    if len(cameras) < 4 or not scene.get('structure'):
        raise ValueError('Meshroom: недостаточно зарегистрированных камер или точек.')
    target.mkdir()
    with (target/'cameras.txt').open('w') as stream:
        print(1, 'SIMPLE_PINHOLE', width, height, focal, *center, file=stream)
    with (target/'points3D.txt').open('w') as stream:
        for index, landmark in enumerate(scene['structure'], 1):
            xyz = np.array(landmark['X'], float)
            track, errors = [], []
            for obs in landmark['observations']:
                key = obs['observationId']
                rotation, translation, _ = cameras[key]
                point = rotation @ xyz + translation
                xy = np.array(obs['x'], float)
                errors.append(np.linalg.norm(center + focal*point[:2]/point[2] - xy))
                track.extend((key, len(observations[key])//3))
                observations[key].extend((*xy, index))
            print(index, *xyz, *landmark['color'], np.mean(errors), *track, file=stream)
    with (target/'images.txt').open('w') as stream:
        for key, (rotation, translation, name) in cameras.items():
            quaternion = np.roll(Rotation.from_matrix(rotation).as_quat(), 1)
            print(key, *quaternion, *translation, 1, name, file=stream)
            print(*observations[key], file=stream)


def meshroom_mapping(database, folder, path, config, fixed_focal):
    root = Path('/opt/aliceVision')
    work = path/'alicevision'
    work.mkdir()
    write_inputs(database, folder, work)
    output = work/'result.sfm'
    args = [root/'bin/aliceVision_incrementalSfM', '-i', work/'input.sfm', '-o', output,
            '-f', work, '-m', work, '--minAngleInitialPair', str(config.get('min_angle', 3)),
            '--lockAllIntrinsics', str(int(fixed_focal)), '--maxCoresAvailable', '4']
    env = dict(os.environ, ALICEVISION_ROOT=str(root),
               LD_LIBRARY_PATH=str(root/'lib')+':'+os.getenv('LD_LIBRARY_PATH', ''))
    with (path/'colmap.log').open('a') as log:
        proc = subprocess.run(args, cwd=work, env=env, stdout=log, stderr=subprocess.STDOUT)
    if proc.returncode or not output.exists():
        raise ValueError('Meshroom: AliceVision не восстановил модель. Проверьте угол начальной пары и перекрытие снимков.')
    target = path/'models'/'alicevision'
    export_model(json.loads(output.read_text()), target)
    return target
