from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

import cv2
import numpy as np

from preprocessing import Exposure, ImagePipeline, Rotate, Scale, image_files, signature, transform
from sampling import Sampler, SamplingStep


class TestPreprocessing(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.dataset = Path(temp.name) / 'dino'
        self.dataset.mkdir()
        image = np.arange(60 * 40 * 3, dtype=np.uint8).reshape((40, 60, 3))
        for i in range(4):
            cv2.imwrite(str(self.dataset / f'f{i}.jpg'), np.roll(image, i, 0))
        self.files = image_files(self.dataset)
        self.original = signature(self.files)
        self.scale = Scale(module='scale', percent=50)
        self.rotate = Rotate(module='rotate', angle=90)

    def pipeline(self):
        return ImagePipeline(self.files, self.original[0])

    def test_chain_preserves_order_and_originals(self):
        pipeline = self.pipeline()
        sampler = Sampler(self.files)
        sampler.gray(1)
        result = sampler.select([self.scale, self.rotate, SamplingStep(module='uniform', stride=2)], pipeline)
        self.assertEqual(result, ([1, 3], []))
        self.assertEqual(sampler.gray(1).shape, (30, 20))
        self.assertEqual([s['folder'] for s in pipeline.stages], ['dino_scale','dino_scale_rotate'])
        self.assertEqual(signature(image_files(self.dataset)), self.original)
        for src, dst in zip(self.files, pipeline.files, strict=True):
            reduced = cv2.resize(cv2.imread(str(src)), (30,20), interpolation=cv2.INTER_AREA)
            np.testing.assert_array_equal(cv2.imread(str(dst)), cv2.rotate(reduced, cv2.ROTATE_90_CLOCKWISE))

    def test_cache_and_versioning(self):
        first = self.pipeline().apply(self.scale)
        before = signature(first)
        self.assertEqual(self.pipeline().apply(self.scale), first)
        other = self.pipeline().apply(Scale(module='scale', percent=75))
        self.assertNotEqual(first[0].parent, other[0].parent)
        self.assertEqual(signature(first), before)
        first[0].write_bytes(b'changed')
        self.assertNotEqual(self.pipeline().apply(self.scale)[0].parent, first[0].parent)
        self.assertEqual(first[0].read_bytes(), b'changed')

    def test_collision_and_failure(self):
        existing = self.dataset/'dino_scale'
        existing.mkdir()
        (existing/'notes').write_text('keep')
        self.files[-1].write_bytes(b'broken')
        with self.assertRaises(ValueError):
            self.pipeline().apply(self.scale)
        self.assertEqual([f for f in self.dataset.iterdir() if f.is_dir()], [existing])
        self.assertEqual((existing/'notes').read_text(), 'keep')

    def test_exposure_and_rotation(self):
        image = np.full((20, 40, 3), 100, np.uint8)
        brighter = transform(image, Exposure(module='exposure', ev=1))
        self.assertTrue(np.all(brighter > image))
        np.testing.assert_array_equal(transform(image, Exposure(module='exposure', ev=0)), image)
        self.assertEqual(transform(image, Rotate(module='rotate', angle=45)).shape, (43,43,3))
