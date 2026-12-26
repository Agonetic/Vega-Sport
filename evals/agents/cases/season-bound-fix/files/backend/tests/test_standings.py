import unittest

from vega.standings import Refused, check


def answer(league, season, clubs):
    rows = [{"rank": i + 1, "club": f"club-{i}", "points": 3 * (clubs - i)} for i in range(clubs)]
    return {"league": league, "season": season, "rows": rows}


class Standings(unittest.TestCase):
    def test_a_whole_table_is_imported(self):
        for league, season, clubs in (("ENG1", "2026/2027", 20), ("FRA1", "2026/2027", 18), ("ARG1", "2026", 30)):
            with self.subTest(league=league):
                self.assertEqual(len(check(answer(league, season, clubs))), clubs)

    def test_an_old_season_keeps_its_own_size(self):
        self.assertEqual(len(check(answer("FRA1", "2022/2023", 20))), 20)
        with self.assertRaises(Refused):
            check(answer("FRA1", "2022/2023", 18))

    def test_half_a_table_is_refused(self):
        with self.assertRaisesRegex(Refused, "15 clubs instead of 30"):
            check(answer("ARG1", "2026", 15))

    def test_a_club_never_appears_twice(self):
        twice = answer("GER1", "2026/2027", 18)
        twice["rows"][1]["club"] = "club-0"
        with self.assertRaisesRegex(Refused, "twice"):
            check(twice)

    def test_the_rows_come_back_in_order(self):
        mixed = answer("BRA1", "2026", 20)
        mixed["rows"].reverse()
        self.assertEqual([row["rank"] for row in check(mixed)], list(range(1, 21)))
