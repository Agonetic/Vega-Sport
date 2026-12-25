"""Roles of the snapshots. Needs a disposable PostgreSQL 18 base."""
import os
import unittest

DSN = os.environ.get("VEGA_V2_SNAPSHOTS_TEST_DSN")


@unittest.skipUnless(DSN, "requires VEGA_V2_SNAPSHOTS_TEST_DSN")
class Database(unittest.TestCase):
    def test_on_a_real_base(self):
        import psycopg

        with psycopg.connect(DSN) as conn:
            self.assertEqual(conn.execute("SELECT rolsuper FROM pg_roles WHERE rolname = 'vega_read'").fetchone(), (False,))
