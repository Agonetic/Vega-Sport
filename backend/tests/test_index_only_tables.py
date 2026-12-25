"""The tables the home page and the player directory read by their indexes alone: what VACUUM must leave behind.

An index answers alone for the pages of the table marked visible to all; for the others the table's page is read too, from the disk on a cold cache.
A row rewritten unmarks its page, VACUUM marks it again. Failure modes: docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md, C1 to C6. Written before
the code.
"""

import os
import unittest

from template_base import fresh, is_disposable_local_dsn


DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")
SEASON_STATS, LIST, GRADES, DATED = "agg.player_season_stats", "agg.player_list_editions", "agg.player_grade_editions", "agg.dated_player_facts"


@unittest.skipUnless(DSN, "requires a disposable PostgreSQL 18 database")
class IndexOnlyTables(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("local disposable database required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.x = cls.db.execute
        # 250 to 600 pages a table. No parent row: the triggers and the keys are not what is tested.
        cls.x("SET session_replication_role = replica")
        for table, keys in ((SEASON_STATS, {"player_id": "i", "team_id": "i % 20"}), (LIST, {"player_id": "i"}), (GRADES, {"player_id": "i"}), (DATED, {"match_id": "1 + i / 30", "player_id": "i % 30", "has_stats": "true"})):
            required = [name for (name,) in cls.x("""SELECT attname FROM pg_attribute WHERE attrelid = %s::regclass AND attnum > 0 AND attnotnull AND NOT atthasdef""", (table,))]
            values = {name: keys.get(name, "2025" if name == "season_id" else "1") for name in required}
            cls.x(f"INSERT INTO {table}({', '.join(values)}) SELECT {', '.join(values.values())} FROM generate_series(1, 30000) i")
        cls.x("RESET session_replication_role")
        for table in (SEASON_STATS, LIST, GRADES, DATED):
            cls.x(f"VACUUM (ANALYZE, INDEX_CLEANUP ON) {table}")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api, ops, agg, core CASCADE")

    def unmarked(self, table):
        pages, marked = self.x("SELECT relpages, relallvisible FROM pg_class WHERE oid = %s::regclass", (table,)).fetchone()
        self.assertGreater(pages, 150, "too small a table to tell: under 2 % is less than three pages")
        return pages - marked

    def options(self, table):
        return dict(option.split("=", 1) for option in self.x("SELECT coalesce(reloptions, '{}') FROM pg_class WHERE oid = %s::regclass", (table,)).fetchone()[0])

    def test_C1_a_few_rewritten_rows_leave_no_page_unmarked_after_the_next_vacuum(self):
        for table, correction, rows in (
            (SEASON_STATS, "minutes = minutes + 1", "player_id IN (5, 15000, 29000)"),
            (LIST, "total_minutes = total_minutes + 1", "player_id IN (5, 15000, 29000)"),
            (GRADES, "grade_minutes = grade_minutes + 1", "player_id IN (5, 15000, 29000)"),
            (DATED, "minutes = 45, grade_z = 1", "match_id IN (5, 900) AND player_id < 3"),
        ):
            with self.subTest(table=table):
                self.assertEqual(self.unmarked(table), 0)
                self.assertGreater(self.x(f"UPDATE {table} SET {correction} WHERE {rows}").rowcount, 2)
                # As the automatic one runs it: no option on the command.
                self.x(f"VACUUM {table}")
                self.assertEqual(self.unmarked(table), 0)

    def test_C2_C3_the_rows_that_wait_for_a_vacuum_are_bounded_whatever_the_size_of_the_table(self):
        for table, most in ((SEASON_STATS, 500), (LIST, 500), (GRADES, 500), (DATED, 10_000)):
            with self.subTest(table=table):
                options = self.options(table)
                self.assertEqual(int(options["autovacuum_vacuum_max_threshold"]), most)
                self.assertEqual(options["vacuum_index_cleanup"], "on")
        facts = self.options(DATED)
        self.assertEqual((int(facts["autovacuum_vacuum_insert_threshold"]), float(facts["autovacuum_vacuum_insert_scale_factor"])), (10_000, 0))

    def test_C6_no_index_is_out_of_reach_of_every_read(self):
        """Since PostgreSQL 17 a read loses the condition "x IS NOT NULL" on a column that is never null: it cannot match a partial index that has it.

        One is known (201). It costs its writes and 39 MB, and gives nothing back; its removal waits for every reader of the table.
        """
        rows = self.x("""SELECT i.indexrelid::regclass::text, pg_get_expr(i.indpred, i.indrelid) FROM pg_index i JOIN pg_class t ON t.oid = i.indrelid
            WHERE i.indpred IS NOT NULL AND t.relnamespace IN ('core'::regnamespace, 'agg'::regnamespace, 'ops'::regnamespace) AND EXISTS (
              SELECT FROM pg_attribute a WHERE a.attrelid = i.indrelid AND a.attnum > 0 AND a.attnotnull
                AND pg_get_expr(i.indpred, i.indrelid) ~ ('\\m' || a.attname || ' IS NOT NULL'))""").fetchall()
        self.assertEqual(rows, [("agg.player_match_grades_home_week", "(z IS NOT NULL)")])

    def test_C4_the_settings_of_before_stay(self):
        for table in (SEASON_STATS, LIST, GRADES):
            with self.subTest(table=table):
                options = self.options(table)
                self.assertEqual({key: options.get(key) for key in ("fillfactor", "autovacuum_vacuum_scale_factor", "autovacuum_vacuum_insert_scale_factor", "autovacuum_analyze_scale_factor")},
                                 {"fillfactor": "80", "autovacuum_vacuum_scale_factor": "0.02", "autovacuum_vacuum_insert_scale_factor": "0.02", "autovacuum_analyze_scale_factor": "0.01"})


if __name__ == "__main__":
    unittest.main()
