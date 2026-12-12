import unittest

import numpy as np

from sampling import Sampler, SamplingStep, degree_equalized, graph_cuts, min_cost


class TestSelection(unittest.TestCase):
    def test_deal_connects_components_before_closing_cycle(self):
        edges = {(1, 2): 1, (2, 3): .9, (1, 3): .8, (3, 4): .4}
        step = SamplingStep(module='deal', budget=3)
        self.assertEqual(degree_equalized(edges, 4, step), [(1, 2), (2, 3), (3, 4)])
        step.beta, step.gamma = 1, 0
        self.assertEqual(degree_equalized(edges, 4, step)[-1], (1, 3))

    def test_deal_penalizes_both_well_connected_endpoints(self):
        edges = {(1, 2): 1, (2, 3): .99, (3, 4): .98, (4, 5): .97,
                 (2, 4): .9, (1, 5): .7}
        picks = degree_equalized(edges, 5, SamplingStep(module='deal', budget=5))
        self.assertEqual(picks[-1], (1, 5))

    def test_cut_removes_weak_bridge(self):
        edges = {(1, 2): 3, (2, 3): .1, (3, 4): 2}
        self.assertEqual(graph_cuts(edges), [(1, 2), (3, 4)])

    def test_flow_prefers_higher_total_reward(self):
        edges = {(1, 2): .8, (2, 3): .8, (1, 3): 1}
        self.assertEqual(min_cost(edges, 1), [(1, 2), (2, 3)])
        self.assertEqual(len(min_cost(edges, 2)), 3)

    def test_chaining_preserves_original_indices(self):
        sampler = Sampler(range(10))
        sampler.probe = lambda a, b: (1, 1)
        frames, pairs = sampler.select([SamplingStep(module='uniform', start=1, stride=2),
                                        SamplingStep(module='deal', budget=10),
                                        SamplingStep(module='uniform', stride=2)])
        self.assertEqual(frames, [2, 6, 10])
        self.assertEqual(pairs, [(2, 6), (2, 10), (6, 10)])

    def test_no_valid_pairs_does_not_trigger_exhaustive_matching(self):
        sampler = Sampler(range(4))
        sampler.probe = lambda a, b: (0, 0)
        with self.assertRaises(ValueError):
            sampler.select([SamplingStep(module='deal')])

    def test_sharpest_keeps_incomplete_window(self):
        sampler = Sampler(range(3))
        sampler.gray = lambda i: (np.eye(20, dtype=np.uint8) * i)
        self.assertEqual(sampler.select([SamplingStep(module='sharpest', window=2)]), ([2, 3], []))

    def test_optical_flow_drops_duplicate_textured_frames(self):
        sampler = Sampler(range(4))
        image = np.random.default_rng(42).integers(0, 255, (120, 120), dtype=np.uint8)
        sampler.gray = lambda i: image
        self.assertEqual(sampler.select([SamplingStep(module='optical_flow')]), ([1], []))


if __name__ == '__main__':
    unittest.main()
