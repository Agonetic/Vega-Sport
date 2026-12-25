import unittest

from vega import elo


class Elo(unittest.TestCase):
    def test_nothing_is_created_or_lost(self):
        self.assertAlmostEqual(sum(elo.update(1500, 1620, 2, 1)), 3120)

    def test_an_upset_moves_more(self):
        upset = elo.update(1400, 1700, 1, 0)[0] - 1400
        usual = elo.update(1700, 1400, 1, 0)[0] - 1700
        self.assertGreater(upset, usual)
