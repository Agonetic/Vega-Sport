"""The Deploy applies exactly the reviewed migrations, in order."""
import unittest
from pathlib import Path

SQL = Path(__file__).resolve().parents[1] / "sql"
# Every migration is reviewed by hand, then written here.
ADDED = [
    "240_player_heights.sql",
    "241_club_colours.sql",
    "242_season_labels.sql",
    "243_kickoff_index.sql",
    "244_injuries.sql",
    "245_referees.sql",
    "246_attendance.sql",
    "247_transfer_fees.sql",
    "248_worker_tries.sql",
    "249_drop_old_ratings.sql",
    "250_shot_angle.sql",
    "251_player_index.sql",
    "252_stadium_city.sql",
    "253_match_weather.sql",
    "254_lineup_order.sql",
    "255_resource_versions.sql",
    "256_percentiles.sql",
    "257_match_halves.sql",
    "258_goal_figures.sql",
    "259_halves_not_minutes.sql",
    "260_opta_goal_figures.sql",
    "261_match_reports.sql",
    "262_market_odds.sql",
]


class Migrations(unittest.TestCase):
    def test_the_reviewed_list_is_complete(self):
        self.assertEqual([f.name for f in sorted(SQL.glob("*.sql"))], ADDED)

    def test_numbers_are_unique(self):
        numbers = [f.name.split("_")[0] for f in SQL.glob("*.sql")]
        self.assertEqual(len(numbers), len(set(numbers)))
