import unittest

from vega.elo import expected, update


class Elo(unittest.TestCase):
    def test_the_home_side_has_an_advantage(self):
        self.assertGreater(expected(1500, 1500), 0.5)

    def test_points_move_from_one_club_to_the_other(self):
        self.assertEqual(sum(update(1600, 1500, (0, 1))), 3100)
