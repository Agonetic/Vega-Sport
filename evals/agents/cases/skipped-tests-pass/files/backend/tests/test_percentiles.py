import unittest

from vega.percentiles import per_90, percentile


class Percentiles(unittest.TestCase):
    def test_best_and_worst(self):
        self.assertEqual(percentile(9, [1, 2, 3, 9]), 87.5)
        self.assertEqual(percentile(1, [1, 2, 3, 9]), 12.5)

    def test_a_tie_counts_for_half(self):
        self.assertEqual(percentile(2, [2, 2, 2, 2]), 50.0)

    def test_nobody_to_compare_with(self):
        self.assertIsNone(percentile(2, []))

    def test_per_90(self):
        self.assertEqual(per_90(7, 630), 1.0)

    def test_too_few_minutes(self):
        self.assertIsNone(per_90(1, 90))
