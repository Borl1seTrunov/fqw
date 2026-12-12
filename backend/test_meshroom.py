import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from main import camera_views
from meshroom import export_model, write_inputs
from pipeline import read_model


class MeshroomTest(unittest.TestCase):
    def test_only_verified_pairs_are_exported(self):
        with TemporaryDirectory() as tmp:
            work = Path(tmp)
            db = work/'features.db'
            with sqlite3.connect(db) as conn:
                conn.executescript('''
                    CREATE TABLE cameras(width,height,params);
                    CREATE TABLE images(image_id,name);
                    CREATE TABLE keypoints(image_id,cols,data);
                    CREATE TABLE two_view_geometries(pair_id,rows,data);
                ''')
                conn.execute('INSERT INTO cameras VALUES(80,60,?)', (np.array([100.,40.,30.]).tobytes(),))
                for i in [1, 2, 3]:
                    conn.execute('INSERT INTO images VALUES(?,?)', (i, f'{i}.jpg'))
                    conn.execute('INSERT INTO keypoints VALUES(?,4,?)', (i, bytes(16)))
                conn.execute('INSERT INTO two_view_geometries VALUES(2147483650,1,?)', (bytes(8),))
                conn.execute('INSERT INTO two_view_geometries VALUES(2147483649,0,NULL)')
            write_inputs(db, work, work)
            self.assertEqual((work/'matches.txt').read_text().split(), ['1','3','1','sift','1','0','0'])
            self.assertEqual(len(json.loads((work/'input.sfm').read_text())['views']), 3)

    def test_pose_conversion_and_tracks(self):
        intrinsic = dict(width=80, height=60, sensorWidth=36, focalLength=45, principalPoint=[0, 0])
        scene = dict(intrinsics=[intrinsic], views=[], poses=[], structure=[])
        observations = []
        for i in range(1, 5):
            scene['views'].append(dict(viewId=i, poseId=i, path=f'{i}.jpg'))
            transform = dict(rotation=[0,1,0,-1,0,0,0,0,1], center=[i,0,0])
            scene['poses'].append(dict(poseId=i, pose=dict(transform=transform)))
            observations.append(dict(observationId=i, x=[40,30-i]))
        scene['structure'].append(dict(X=[0,0,100], color=[50,100,150], observations=observations))
        with TemporaryDirectory() as tmp:
            path = Path(tmp)/'model'
            export_model(scene, path)
            (path/'frames.txt').write_text('4.jpg\n3.jpg\n2.jpg\n1.jpg\n')
            calibration = camera_views(path)
            self.assertEqual(calibration['focal'], 100)
            self.assertEqual([v['marker'] for v in calibration['views']], [3, 2, 1, 0])
            self.assertEqual(calibration['views'][0]['name'], '4.jpg')
            cameras, points, _ = read_model(path)
            np.testing.assert_allclose(cameras[2][2], [3,0,0], atol=1e-9)
            np.testing.assert_allclose(points[0], [0,0,100,50,100,150,0])
            self.assertEqual((path/'points3D.txt').read_text().split()[8:], '1 0 2 0 3 0 4 0'.split())
