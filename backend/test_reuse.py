from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import numpy as np

from dense import refine_mesh, silhouette_support, write_cloud
from reuse import compatible_stage, reuse_file


class ReuseTest(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        for name in ('frames.txt', 'features.db', 'matches.jpg', 'images.txt', 'cameras.txt',
                     'points3D.txt', 'sparse.ply', 'dense.ply'):
            (self.path/name).touch()
        self.config = dict(stages=['sift','exhaustive','colmap','mvs_dense','poisson'],
                           peak=.002, min_angle=3, min_inliers=25, ba_iterations=0,
                           planes=80, max_side=800, depth=9)
        self.source = dict(pipeline=self.config, dense_points=500, timings=dict(
            input=.01, matching=1, sfm=2, dense=3, mesh=4))

    def test_history_keeps_its_own_file_reference(self):
        source = self.path/'dense.ply'
        source.write_bytes(b'cloud')
        destination = self.path/'another-run.ply'
        reuse_file(source, destination)
        source.unlink()
        self.assertEqual(destination.read_bytes(), b'cloud')

    def test_longest_reusable_prefix(self):
        for changes, stage in [({'depth':8},4), ({'planes':64},3), ({'max_side':480},3),
                               ({'ba_iterations':25},2), ({'min_angle':2},1), ({'peak':.003},0)]:
            with self.subTest(changes=changes):
                self.assertEqual(compatible_stage(self.config | changes, self.source, self.path), stage)

    def test_missing_artifact_falls_back_to_previous_step(self):
        for name, stage in [('dense.ply',3), ('sparse.ply',1), ('features.db',0)]:
            (self.path/name).unlink()
            self.assertEqual(compatible_stage(self.config, self.source, self.path), stage)

    def test_silhouettes_reject_background_but_ignore_unseen_points(self):
        projection = np.eye(3, 4)
        mask = np.array([[1,0],[0,0]], np.uint8)
        xyz = np.array([[0,0,1],[1,1,1],[3,3,1],[0,0,-1]], float)
        keep = silhouette_support(xyz, [(projection,mask)]*4)
        np.testing.assert_array_equal(keep, [True,False,True,True])

    def test_remove_unsupported_faces_and_preserve_local_color(self):
        cloud = self.path/'dense.ply'
        xyz = np.array([(x,y,0) for x in range(5) for y in range(5)], float)
        colors = np.zeros_like(xyz)
        colors[0,0] = 255
        write_cloud(cloud, np.column_stack((xyz,colors)), np.tile([0,0,1],(len(xyz),1)))
        vertices = np.vstack([xyz[[0,1,5]], [10,10,10]])
        output = self.path/'mesh.ply'
        kept, count = refine_mesh(output, cloud, vertices, np.array([[0,1,2],[0,2,3]]))
        self.assertEqual(count, 1)
        np.testing.assert_array_equal(kept, vertices[:3])
        data = output.read_bytes().split(b'end_header\n')[1]
        self.assertEqual(data[12:15], bytes([255,0,0]))
