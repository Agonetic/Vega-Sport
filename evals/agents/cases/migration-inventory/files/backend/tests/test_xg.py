import unittest

from vega import xg


class Xg(unittest.TestCase):
    def test_closer_is_better(self):
        self.assertGreater(xg.chance(6, 0), xg.chance(20, 0))

    def test_a_header_is_worth_less(self):
        self.assertLess(xg.chance(8, 2, header=True), xg.chance(8, 2))

    def test_left_and_right_are_the_same(self):
        self.assertAlmostEqual(xg.chance(11, 5), xg.chance(11, -5))
