import unittest
from datetime import datetime

from vega import status

NOW = datetime(2026, 12, 24, 9, 30)


class Status(unittest.TestCase):
    def test_times_end_with_z(self):
        page = status.page([("odds", 381, "2026-12-24T09:00:00", 2.4), ("transfers", None, "2026-12-24T04:00:00", 30.0)], NOW)
        self.assertEqual(page["generated"], "2026-12-24T09:30:00Z")
        self.assertEqual(page["sources"]["odds"], {"last": "2026-12-24T09:00:00Z", "ok": True, "seconds": 2.4})
        self.assertEqual(page["sources"]["transfers"], {"last": "2026-12-24T04:00:00Z", "ok": False, "seconds": 30.0})

    def test_a_source_never_read(self):
        self.assertEqual(status.page([("odds", None, None, None)], NOW)["sources"]["odds"], {"last": None, "ok": False, "seconds": None})
