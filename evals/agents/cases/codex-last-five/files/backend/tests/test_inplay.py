import unittest

from vega.inplay import minute_by_minute


class InPlay(unittest.TestCase):
    def test_the_winner_ends_at_one(self):
        self.assertEqual(minute_by_minute((1500, 1500), [{"minute": 80, "side": "home"}], 90)[-1], {"minute": 90, "home": 1.0})
