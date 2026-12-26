import unittest

from vega import open_matchday


class OpenMatchday(unittest.TestCase):
    def test_a_league_is_found_by_its_name(self):
        self.assertEqual(open_matchday.competition("Hungary - NB I"), "l_hun1")

    def test_a_friendly_stays_a_friendly(self):
        self.assertEqual(open_matchday.competition("Club Friendlies"), "l_friendly")

    def test_a_row(self):
        line = {"id": 1, "competition": "Hungary - NB II", "date": "2026-08-09T17:00:00+02:00", "home": "Vasas", "away": "Honvéd"}
        self.assertEqual(open_matchday.rows([line])[0]["match_id"], "om_1")
