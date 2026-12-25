import unittest
from datetime import datetime, timedelta

from vega import schedule

NOW = datetime(2026, 12, 24, 14, 0)


class Schedule(unittest.TestCase):
    def test_a_source_is_read_once_its_turn_has_come(self):
        self.assertFalse(schedule.due(NOW - timedelta(minutes=30), NOW, timedelta(hours=1)))
        self.assertTrue(schedule.due(NOW - timedelta(hours=1), NOW, timedelta(hours=1)))

    def test_allowed(self):
        self.assertFalse(schedule.allowed(timedelta(hours=12), NOW))
        self.assertTrue(schedule.allowed(timedelta(minutes=15), NOW))
