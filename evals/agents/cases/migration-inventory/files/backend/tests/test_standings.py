import unittest

from vega.standings import table


class Standings(unittest.TestCase):
    def test_points_then_goal_difference(self):
        rows = table([("Lyon", "Metz", 3, 0), ("Nice", "Brest", 1, 0), ("Metz", "Brest", 1, 1)])
        self.assertEqual([r["club"] for r in rows], ["Lyon", "Nice", "Brest", "Metz"])
        self.assertEqual(rows[0]["points"], 3)
