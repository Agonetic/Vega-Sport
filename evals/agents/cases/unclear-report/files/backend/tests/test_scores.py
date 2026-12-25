import unittest

from vega.scores import final_score


def event(kind, period, side="home"):
    return {"type": kind, "period": period, "minute": 0, "side": side}


class FinalScore(unittest.TestCase):
    def test_goals_of_both_halves(self):
        self.assertEqual(final_score([event("goal", 1), event("penalty_goal", 2, "away"), event("goal", 2)]), (2, 1))

    def test_an_own_goal_counts_for_the_other_side(self):
        self.assertEqual(final_score([event("own_goal", 1)]), (0, 1))

    def test_the_shoot_out_is_not_in_the_score(self):
        self.assertEqual(final_score([event("goal", 1), event("goal", 2, "away"), event("penalty_goal", 5)]), (1, 1))
