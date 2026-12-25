import unittest

from vega.percentiles import percentile


class Percentiles(unittest.TestCase):
    def test_the_middle(self):
        self.assertEqual(percentile(5, list(range(11))), 50)

    def test_too_few_peers(self):
        self.assertIsNone(percentile(5, [1, 2, 3]))
