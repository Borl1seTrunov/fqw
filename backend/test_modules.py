import unittest
from unittest.mock import patch
from types import SimpleNamespace
from tempfile import TemporaryDirectory
from pathlib import Path

import cv2
import numpy as np

from preprocessing import ImagePipeline, signature, Denoise, Mask, Undistort, transform
from sampling import Sampler, SamplingStep


class TestModules(unittest.TestCase):
    def test_preprocessing_folders_and_shared_input(self):
        with TemporaryDirectory() as tmp:
            root = Path(tmp) / 'data'
            root.mkdir()
            files = [root / f'{i}.png' for i in range(3)]
            for i, file in enumerate(files):
                cv2.imwrite(str(file), np.full((20+i, 30-i, 3), 100, np.uint8))
            cache = {}
            steps = [Undistort(module='undistort', k1=.01), Denoise(module='denoise'), Mask(module='mask')]
            for count in (3, 2):
                pipeline = ImagePipeline(files, signature(files)[0])
                sampler = Sampler(files)
                sampler.select(steps[:count], pipeline, cache)
                self.assertEqual(len(pipeline.stages), count)
                self.assertEqual(pipeline.files[0].parent.name, 'data_'+'_'.join(s.module for s in steps[:count]))
                if count == 3:
                    self.assertTrue(all(cv2.imread(str(f)).shape == (22,30,3) for f in pipeline.files))

    def test_mask_and_inverse(self):
        image = np.full((10, 10, 3), 127, np.uint8)
        center = transform(image, Mask(module='mask'))
        outside = transform(image, Mask(module='mask', invert=1))
        self.assertEqual(np.count_nonzero(center), 8*8*3)
        np.testing.assert_array_equal(center + outside, image)
        with self.assertRaises(ValueError):
            transform(image, Mask(module='mask', left=95))

    def test_calibration_and_denoise(self):
        image = np.random.default_rng(42).integers(90, 130, (40, 60, 3), dtype=np.uint8)
        np.testing.assert_array_equal(transform(image, Undistort(module='undistort')), image)
        self.assertFalse(np.array_equal(transform(image, Undistort(module='undistort', k1=.2)), image))
        self.assertLess(transform(image, Denoise(module='denoise')).std(), image.std())

    def test_filters_keep_original_indices_and_pairs(self):
        sharp = np.eye(32, dtype=np.uint8)*125+50
        images = [sharp, sharp*0, sharp.copy(), sharp.T*0+255, cv2.blur(sharp,(13,13)), 255-sharp]
        sampler = Sampler(images)
        sampler.gray = lambda i: images[i-1]
        sampler.probe = lambda a, b: (1, 1)
        steps = [SamplingStep(module=name) for name in ('deal','clipping','duplicates','blur')]
        steps[0].budget = 15
        self.assertEqual(sampler.select(steps), ([1, 6], [(1, 6)]))

    def test_leaf_time_includes_shared_prefix_once(self):
        prefixes = {}
        pipeline = SimpleNamespace(stages=[], fingerprint='input')
        common = SamplingStep(module='uniform', stride=2)
        with patch('sampling.perf_counter', side_effect=[0, 3, 5, 6, 12, 14]):
            first = Sampler(range(10))
            first.select([common, SamplingStep(module='uniform', start=1)], pipeline, prefixes)
            second = Sampler(range(10))
            frames, _ = second.select([common, SamplingStep(module='uniform', start=2)], pipeline, prefixes)
        self.assertEqual(frames, [5, 7, 9])
        self.assertEqual((first.seconds, second.seconds), (4, 5))
        self.assertEqual(first.step_seconds, [3, 1])
        self.assertEqual(second.step_seconds, [3, 2])
