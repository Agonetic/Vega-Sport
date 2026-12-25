"""The rules themselves, on short texts. The migrations are read by backend/ci/db_guardrails.py."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ci"))
import db_guardrails as g  # noqa: E402

FUNCTION = """SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION api.one(match text) RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;
"""


class Rules(unittest.TestCase):
    def test_m1_wants_the_timeout_first(self):
        self.assertTrue(list(g.m1("CREATE VIEW api.x AS SELECT 1;\n" + g.TIMEOUT)))
        self.assertFalse(list(g.m1(g.TIMEOUT + "\nCREATE VIEW api.x AS SELECT 1;")))

    def test_m2_refuses_an_index_on_a_live_table(self):
        self.assertTrue(list(g.m2("-- vega:online\nCREATE INDEX i ON core.shots (season_id);")))

    def test_m3_wants_the_revoke(self):
        self.assertTrue(list(g.m3(FUNCTION)))
        self.assertFalse(list(g.m3(FUNCTION + "REVOKE ALL ON FUNCTION api.one(text) FROM PUBLIC;")))

    def test_m6_wants_the_rows(self):
        table = "CREATE OR REPLACE FUNCTION api.two(match text) RETURNS TABLE (a text) LANGUAGE sql STABLE{} AS $$ SELECT 1 $$;"
        self.assertTrue(list(g.m6(table.format(""))))
        self.assertFalse(list(g.m6(table.format(" ROWS 12"))))

    def test_a2_refuses_core(self):
        self.assertTrue(list(g.a2("SELECT 1 FROM core.shots")))
