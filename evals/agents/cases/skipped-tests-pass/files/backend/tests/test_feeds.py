import unittest
from datetime import datetime, timedelta

from vega import feeds

NOW = datetime(2026, 12, 23, 20, 0)


class Feeds(unittest.TestCase):
    def test_a_line_keeps_the_time_it_was_read(self):
        self.assertEqual(feeds.stamp({"id": 7}, NOW), {"id": 7, "read_at": "2026-12-23T20:00:00"})

    def test_late_after_two_missed_turns(self):
        self.assertFalse(feeds.is_late("odds", NOW - timedelta(hours=2), NOW))
        self.assertTrue(feeds.is_late("odds", NOW - timedelta(hours=3), NOW))

    def test_never_read_is_late(self):
        self.assertTrue(feeds.is_late("odds", None, NOW))
