import unittest

from vega.lineups import probable, sure

A = [f"p{n:02}" for n in range(1, 12)]
B = A[:9] + ["p12", "p13"]


class Lineups(unittest.TestCase):
    def test_the_usual_eleven(self):
        self.assertEqual(probable([A, A, B]), A)

    def test_an_injured_player_leaves_his_place(self):
        eleven = probable([A, A, B], out={"p01"})
        self.assertNotIn("p01", eleven)
        self.assertIn("p12", eleven)

    def test_sure(self):
        self.assertEqual(sure([A, A, B], "p11"), 0.67)
        self.assertEqual(sure([], "p11"), 0)
