import unittest

from vega.standings import form, table

RESULTS = [("Lens", "Lille", 2, 0), ("Nice", "Lens", 1, 1), ("Lille", "Nice", 3, 0), ("Lens", "Nice", 0, 1), ("Lille", "Lens", 2, 2)]


class Standings(unittest.TestCase):
    def test_points_then_difference(self):
        self.assertEqual([r[0] for r in table(RESULTS)], ["Lens", "Lille", "Nice"])

    def test_a_row(self):
        self.assertEqual(table(RESULTS)[0], ("Lens", 5, 1, 5))

    def test_no_match_yet(self):
        self.assertEqual(table([]), [])

    def test_form(self):
        self.assertEqual(form(RESULTS, "Lens"), "WDLD")

    def test_form_keeps_the_last_ones(self):
        self.assertEqual(form(RESULTS, "Lens", last=2), "LD")
