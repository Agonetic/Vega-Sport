"""The season line of a player, and what the Read API may read of it."""
import re
import unittest
from pathlib import Path

from vega.calculator import per_90, season_line

SQL = Path(__file__).resolve().parents[1] / "sql"


class SeasonLineTest(unittest.TestCase):
    def test_a_season(self):
        line = season_line([{"minutes": 90, "goals": 1, "shots": 4}, {"minutes": 45, "goals": 1}, {"minutes": 0}])
        self.assertEqual((line["matches"], line["minutes"], line["goals"], line["goals_90"]), (2, 135, 2, 1.33))

    def test_no_average_on_a_few_minutes(self):
        self.assertIsNone(per_90(1, 12))

    def test_a_missing_figure_counts_for_nothing(self):
        self.assertEqual(season_line([{"minutes": 90, "assists": None}])["assists"], 0)


class ApiViewTest(unittest.TestCase):
    """The Read API's surface."""

    def test_the_views_the_api_may_read(self):
        views = set()
        for f in SQL.glob("*.sql"):
            views |= set(re.findall(r"CREATE OR REPLACE VIEW (api\.\w+)", f.read_text()))
        # halves (259), goal figures (260), reports (261), odds (262)
        self.assertEqual(len(views), 4)
