import unittest
from datetime import datetime

from vega.schedule import allowed, due, should_run


def at(hour, minute=0):
    return datetime(2026, 12, 24, hour, minute)


class Schedule(unittest.TestCase):
    def test_a_source_is_read_again_after_two_hours(self):
        self.assertTrue(due(at(1), at(3)))

    def test_not_before_two_hours(self):
        self.assertFalse(due(at(2), at(3)))

    def test_the_night_window_is_open_at_three(self):
        self.assertTrue(allowed(at(3)))

    def test_the_night_window_is_closed_at_five(self):
        self.assertFalse(allowed(at(5)))

    def test_never_in_the_day(self):
        self.assertFalse(should_run(at(8), at(14)))
