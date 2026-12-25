import unittest
from datetime import datetime, timedelta

from vega.odds import due, valid

NOW = datetime(2026, 12, 20, 12)


class Odds(unittest.TestCase):
    def test_never_after_the_kick_off(self):
        self.assertFalse(due(None, NOW, NOW - timedelta(minutes=1)))

    def test_every_six_hours(self):
        self.assertTrue(due(NOW - timedelta(hours=7), NOW, NOW + timedelta(days=1)))
        self.assertFalse(due(NOW - timedelta(hours=2), NOW, NOW + timedelta(days=1)))

    def test_odds_without_margin_are_refused(self):
        self.assertTrue(valid(2.1, 3.4, 3.6))
        self.assertFalse(valid(3.0, 3.0, 3.0))
