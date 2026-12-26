import unittest

from vega.standings import table


class Standings(unittest.TestCase):
    def test_goal_difference_separates_equal_points(self):
        rows = table([{"home": "A", "away": "B", "score": (3, 0)}, {"home": "C", "away": "D", "score": (1, 0)}])
        self.assertEqual([r["club"] for r in rows][:2], ["A", "C"])
