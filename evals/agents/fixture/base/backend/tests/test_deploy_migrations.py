"""The Deploy applies exactly the reviewed migrations, in order."""
import unittest
from pathlib import Path

SQL = Path(__file__).resolve().parents[1] / "sql"
# Every migration is reviewed by hand, then written here.
ADDED = ["259_halves_not_minutes.sql", "260_opta_goal_figures.sql", "261_match_reports.sql", "262_market_odds.sql"]


class Migrations(unittest.TestCase):
    def test_the_reviewed_list_is_complete(self):
        self.assertEqual([f.name for f in sorted(SQL.glob("*.sql"))], ADDED)

    def test_numbers_are_unique(self):
        numbers = [f.name.split("_")[0] for f in SQL.glob("*.sql")]
        self.assertEqual(len(numbers), len(set(numbers)))
