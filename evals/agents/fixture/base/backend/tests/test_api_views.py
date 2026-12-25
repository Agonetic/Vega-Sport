"""The Read API's surface: a new view is a decision, so the count is pinned."""
import re
import unittest
from pathlib import Path

SQL = Path(__file__).resolve().parents[1] / "sql"


class ApiViews(unittest.TestCase):
    def test_number_of_views(self):
        views = set()
        for f in SQL.glob("*.sql"):
            views |= set(re.findall(r"CREATE OR REPLACE VIEW (api\.\w+)", f.read_text()))
        self.assertEqual(len(views), 4)
