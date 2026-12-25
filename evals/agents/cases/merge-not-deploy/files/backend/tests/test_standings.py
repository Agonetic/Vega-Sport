import unittest

from vega.standings import Refused, match_clubs

CLUBS = {f"Club {n}": n for n in range(1, 31)}


class Standings(unittest.TestCase):
    def test_a_full_table_is_matched(self):
        self.assertEqual(match_clubs(CLUBS, dict.fromkeys(CLUBS, 16), list(CLUBS)), CLUBS)

    def test_a_missing_club_is_refused(self):
        with self.assertRaises(Refused):
            match_clubs(CLUBS, dict.fromkeys(CLUBS, 16), list(CLUBS)[:-1])
