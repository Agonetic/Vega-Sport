"""The calculator's queue (25 Dec 2026): what a family queues, an edition taken whole, and no wait between its two writers.

DB tests need VEGA_V2_AGG_TEST_DSN (a disposable local base).
"""

import os
from pathlib import Path
import sys
import threading
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
CS, MATCH = 10, 100


@unittest.skipUnless(required(psycopg is not None and DSN, "psycopg, VEGA_V2_AGG_TEST_DSN"), "PG18 required")
class DirtyQueueTest(unittest.TestCase):
    def setUp(self):
        self.db = fresh(DSN, getattr(self, "db", None))
        self.addCleanup(self.db.close)
        x = self.db.execute
        x("INSERT INTO core.seasons(id,label) VALUES(2026,'2026/2027') ON CONFLICT DO NOTHING")
        x("SELECT core.ensure_season_partitions(2026)")
        x("INSERT INTO core.competitions(id,name) VALUES(1,'L')")
        x("INSERT INTO core.teams(id,name) VALUES(1,'A'),(2,'B')")
        x("INSERT INTO core.players(id,name) SELECT g,'P'||g FROM generate_series(1,6) g")
        x("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) VALUES(%s,1,2026,'2026')", (CS,))
        x("""INSERT INTO core.matches(id,competition_season_id,season_id,home_team_id,away_team_id,match_date,kickoff_at,status,home_score,away_score,source)
             VALUES(%s,%s,2026,1,2,'2026-12-24','2026-12-24 20:00+00','in_play',0,0,'pitchapi')""", (MATCH, CS))
        x("DELETE FROM ops.dirty_editions")

    def scopes(self):
        return self.db.execute("SELECT scope_kind::text, player_id, team_id FROM ops.dirty_scopes WHERE scope_kind <> 'cohort' ORDER BY 1,2,3").fetchall()

    def test_a_family_queues_what_the_aggregates_read_of_it(self):
        from vega.store import CALCULATED, FAMILY_TABLES, Store

        self.assertEqual(set(CALCULATED), set(FAMILY_TABLES))
        store = Store(self.db)
        for family, kinds in CALCULATED.items():
            with self.subTest(family=family), self.db.transaction(force_rollback=True):
                self.db.execute("DELETE FROM ops.resource_versions")
                store._dirty(MATCH, CS, {(3, 1), (None, 2)}, edition_wide=False, kinds=kinds)
                store._flush_dirty_scopes()
                store._flush_versions()
                want = [("player_season", 3, 1)] if "player_season" in kinds else []
                want += [("team_season", None, 1), ("team_season", None, 2)] if "team_season" in kinds else []
                self.assertEqual(self.scopes(), want)
                bumped = set(self.db.execute("SELECT resource_kind::text, resource_id FROM ops.resource_versions").fetchall())
                self.assertEqual(bumped, {("home", 1), ("match", MATCH), ("competition_season", CS), ("team", 1), ("team", 2), ("player", 3)})

    def reads(self, work, cells):
        """The core tables that `work` reads, views and SQL functions included: PostgreSQL locks each table a statement
        names. `cells` ({table: columns}) are renamed meanwhile, so a query that names one fails; a view that holds one is
        reported, because a view follows the new name."""
        with self.db.transaction(force_rollback=True):
            for table, columns in cells.items():
                for column in columns:
                    self.db.execute(f"ALTER TABLE core.{table} RENAME COLUMN {column} TO {column}_unread")
            with self.db.transaction(force_rollback=True):
                work()
                read = self.db.execute(
                    """SELECT DISTINCT c.oid, coalesce(r.relname, c.relname) FROM pg_locks l JOIN pg_class c ON c.oid = l.relation
                       JOIN pg_namespace n ON n.oid = c.relnamespace LEFT JOIN pg_class r ON r.oid = pg_partition_root(c.oid)
                       WHERE l.locktype = 'relation' AND l.pid = pg_backend_pid() AND n.nspname <> 'pg_catalog'"""
                ).fetchall()
                held = self.db.execute(
                    """SELECT DISTINCT v.relname, a.attname FROM pg_rewrite w JOIN pg_class v ON v.oid = w.ev_class JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = w.oid
                       JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
                       WHERE d.refclassid = 'pg_class'::regclass AND right(a.attname, 7) = '_unread' AND v.oid = ANY(%s)""",
                    ([oid for oid, _ in read],),
                ).fetchall()
            self.assertEqual(held, [], "a view read by an aggregate holds a cell said to be unread")
        return {name for _, name in read}

    def test_an_aggregate_reads_no_family_that_does_not_queue_it(self):
        """store.CALCULATED and UNCALCULATED_CELLS say what each write queues. An aggregate that starts to read one more
        table or cell without them would keep yesterday's figures until another family of the match moves: complete the
        list in store.py, then this test passes."""
        from vega import calculator, models
        from vega.store import CALCULATED, FAMILY_TABLES, UNCALCULATED_CELLS

        def queue_nothing(kind=None):
            return {family for family, kinds in CALCULATED.items() if (not kinds if kind is None else kind not in kinds)}

        def tables(families):
            return {table for family in families for table in FAMILY_TABLES[family]}

        def players():
            calculator.refresh_competition_season(self.db, CS, players={(3, 1)}, teams=set())

        def clubs():
            calculator.refresh_competition_season(self.db, CS, players=set(), teams={1})

        def everything():
            calculator.refresh_competition_season(self.db, CS)
            for cohort in models.ensure_cohorts(self.db, CS):
                models.refresh_cohort(self.db, cohort)

        for name, work, unread in (
            ("players", players, queue_nothing("player_season")),
            ("clubs", clubs, queue_nothing("team_season")),
            ("editions and cohorts", everything, queue_nothing()),
        ):
            with self.subTest(part=name):
                read = self.reads(work, {"match_coverage": sorted(unread), "matches": sorted(UNCALCULATED_CELLS)})
                self.assertEqual(read & tables(unread), set())
                self.assertIn("matches", read)
        # The other way round, so that the check above cannot pass by seeing nothing: what queues a row is read for it.
        for kind, work in (("player_season", players), ("team_season", clubs)):
            read = self.reads(work, {})
            for family in sorted(set(CALCULATED) - queue_nothing(kind) - {"lineups"}):
                with self.subTest(kind=kind, family=family):
                    self.assertTrue(read & set(FAMILY_TABLES[family]), f"{family} queues {kind}, which reads none of its tables")
        self.assertIn("lineup_players", self.reads(players, {}))

    def test_an_edition_is_taken_whole(self):
        from vega import calculator

        x = self.db.execute
        x("INSERT INTO ops.dirty_scopes(scope_kind,competition_season_id) VALUES('competition_season',%s)", (CS,))
        x("INSERT INTO ops.dirty_scopes(scope_kind,player_id,team_id,competition_season_id) SELECT 'player_season',g,1,%s FROM generate_series(1,6) g", (CS,))
        runs = []

        class Spy:
            def __getattr__(spy, name):
                return getattr(self.db, name)

            def execute(spy, query, params=None, **kwargs):
                if query is calculator.TEAM_SQL:
                    runs.append(params["cs"])
                return x(query, params, **kwargs)

        self.assertEqual(calculator.process_dirty(Spy(), limit=2), 7)
        self.assertEqual((runs, self.scopes()), ([CS], []))

    def test_the_collector_and_the_calculator_never_wait_on_each_other(self):
        """23 Dec 2026, 40P01: a saved match held its edition's key of ops.dirty_editions, then asked for the rows of
        ops.dirty_scopes the calculator had cleared, while the calculator's version asked for that key."""
        from vega import calculator
        from vega.store import Store

        self.db.execute("INSERT INTO ops.dirty_scopes(scope_kind,team_id,competition_season_id) VALUES('team_season',1,%s),('team_season',2,%s)", (CS, CS))
        self.db.execute("INSERT INTO ops.resource_versions(resource_kind,resource_id) VALUES('competition_season',%s)", (CS,))
        self.db.execute("DELETE FROM ops.dirty_editions")  # drained: the next mark is a new row
        saved, cleared, failed = threading.Event(), threading.Event(), []

        class Spy:
            def __init__(spy, conn):
                spy.conn = conn

            def __getattr__(spy, name):
                return getattr(spy.conn, name)

            def execute(spy, query, params=None, **kwargs):
                result = spy.conn.execute(query, params, **kwargs)
                if "DELETE FROM ops.dirty_scopes" in str(query):
                    cleared.set()
                return result

        def collect():
            with psycopg.connect(DSN, autocommit=True) as conn:
                store = Store(conn)
                with conn.transaction():
                    conn.execute("UPDATE core.matches SET status='finished', home_score=1, revision=revision+1 WHERE id=%s", (MATCH,))
                    saved.set()
                    cleared.wait(10)
                    store._dirty(MATCH, CS, {(None, 1), (None, 2)})
                    store._flush_dirty_scopes()
                    store._flush_versions()

        def calculate():
            with psycopg.connect(DSN, autocommit=True) as conn:
                saved.wait(10)
                calculator.process_dirty(Spy(conn))

        def run(work):
            try:
                work()
            except Exception as error:  # noqa: BLE001 - reported by the assertion below
                failed.append(f"{work.__name__}: {error}")

        threads = [threading.Thread(target=run, args=(work,)) for work in (collect, calculate)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(30)
        self.assertEqual(failed, [])
        # The match saved while the calculator worked is still queued, and its edition marked.
        self.assertEqual(self.scopes(), [("competition_season", None, None), ("team_season", None, 1), ("team_season", None, 2)])
        self.assertEqual(self.db.execute("SELECT DISTINCT competition_season_id FROM ops.dirty_editions").fetchall(), [(CS,)])
        self.assertEqual(self.db.execute("SELECT count(*) FROM api.dirty_editions").fetchone(), (1,))


if __name__ == "__main__":
    unittest.main()
