import unittest

from vega.forecast import chances


class Forecast(unittest.TestCase):
    def test_the_three_chances_add_up(self):
        self.assertAlmostEqual(sum(chances(1.6, 1.1)), 1)

    def test_equal_sides(self):
        win, _, loss = chances(1.3, 1.3)
        self.assertAlmostEqual(win, loss)
