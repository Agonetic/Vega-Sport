"""PostgreSQL failure cases of the stored Opta pass links (255), written before them.

Items K1 to K7 of docs/audits/2026-12-22/FAILURE_MODES_READ_API_10X.md, and the kept counts of 265 (K8 to K10:
WR-17 and WR-22 of docs/FAILURE_MODES_WORKER_REWRITES.md). The reference is what migrations 210 and 243
answered: their text, read from the files, under another name.
"""

import contextlib
import io
import os
from pathlib import Path
import random
import threading
import unittest

from template_base import fresh, is_disposable_local_dsn

DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")
SQL = Path(__file__).resolve().parents[1] / "sql"
LEAGUE, CUP, OLD = 1, 2, 3
MATCHES = range(1, 31)
EDGES = "SELECT * FROM {}.team_pass_edges ORDER BY 1,2,3,4,5"
PARTNERS = "SELECT * FROM {}.player_pass_partners ORDER BY 1,2,3"
SHARES = "SELECT p.id,s.* FROM core.players p CROSS JOIN LATERAL {}.player_pass_share(2025::smallint,p.id) s ORDER BY 1,3"


def former(name, file, start, end):
    text = (SQL / file).read_text(encoding="utf-8")
    text = text[text.index(start):]
    return text[:text.index(end)].replace("api." + name, "former." + name)


@unittest.skipUnless(DSN, "requires a disposable PostgreSQL calculator database")
class OptaPassLinks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from vega.store import Store

        if not is_disposable_local_dsn(DSN, exact=("vega_v2_agg_test",)):
            raise RuntimeError("local disposable database required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        for season in ("2024/2025", "2025/2026"):
            Store(cls.db).season(season)
        cls.db.execute("""INSERT INTO core.competitions(id,name) VALUES(1,'League'),(2,'Cup');
            INSERT INTO core.competition_seasons(id,competition_id,season_id,cup_key) VALUES(1,1,2025,NULL),(2,2,2025,'open-cups:cup:2025'),(3,1,2024,NULL);
            INSERT INTO agg.power_runs(id,kind,method_version) VALUES(1,'players','fixture');
            INSERT INTO agg.league_levels(competition_id,entry_level,level,teams,links,linked,run_id,universe) VALUES(1,1500,1500,4,1,true,1,'men');
            INSERT INTO core.teams(id,name) SELECT i,'Club '||i FROM generate_series(1,4) i;
            INSERT INTO core.players(id,name) SELECT i,'Player '||i FROM generate_series(1,40) i;
            CREATE SCHEMA former""")
        cls.db.execute(former("team_pass_edges", "210_audit_secondary_refinements.sql", "CREATE OR REPLACE VIEW api.team_pass_edges", "GRANT SELECT ON api.team_pass_edges"))
        cls.db.execute(former("player_pass_partners", "210_audit_secondary_refinements.sql", "CREATE OR REPLACE VIEW api.player_pass_partners", "GRANT SELECT ON api.player_pass_partners"))
        cls.db.execute(former("player_pass_share", "243_score_vega_role_readers.sql", "CREATE OR REPLACE FUNCTION api.player_pass_share", "-- 4. Reader grants"))

    class undo(Exception):
        pass

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS former,api,ops,agg,core CASCADE")

    def setUp(self):
        x, r = self.db.execute, random.Random(255)
        x("TRUNCATE core.match_actions")
        x("DELETE FROM core.pass_network_edges; DELETE FROM core.player_match_stats; DELETE FROM core.matches")
        actions = []
        for match in MATCHES:
            edition, season = (OLD, 2024) if match > 25 else (CUP, 2025) if match > 20 else (LEAGUE, 2025)
            home, away = r.sample(range(1, 5), 2)
            x("""INSERT INTO core.matches(id,season_id,competition_season_id,source,status,match_date,home_team_id,away_team_id,home_score,away_score)
                 VALUES(%s,%s,%s,'pitchapi',%s,date '2025-08-01'+%s,%s,%s,1,0)""",
              (match, season, edition, "not_started" if match == 19 else "finished", match, home, away))
            squads = {team: [(team - 1) * 10 + i for i in r.sample(range(1, 11), 6)] for team in (home, away)}
            for team, squad in squads.items():
                for player in squad:
                    x("INSERT INTO core.player_match_stats(season_id,match_id,player_id,team_id,minutes_played) VALUES(%s,%s,%s,%s,90)", (season, match, player, team))
            if match != 18:  # a match without actions
                for i in range(80):
                    team = r.choice((home, home, away, None) if i % 9 == 0 else (home, away))
                    actions.append((season, match, i * 2, team, r.choice([*squads[team or home], *squads[team or home], None]),
                                    r.choice((1, 1, 1, 1, 17, 43, 3, None)), 1 + i // 40, r.choice((1, 1, 1, 0, None))))
            # A network of PitchAPI for the whole match (3, 7), or for its home side only (5).
            for side in {3: (home, away), 7: (home, away), 5: (home,)}.get(match, ()):
                a, b, c = squads[side][:3]
                for pair in ((a, b, 4), (b, c, None), (c, c, 9)):
                    x("INSERT INTO core.pass_network_edges(season_id,match_id,team_id,from_player_id,to_player_id,passes) VALUES(%s,%s,%s,%s,%s,%s)", (season, match, side, *pair))
        self.write(actions)

    def write(self, rows, db=None):
        with (db or self.db).cursor() as cur, cur.copy("COPY core.match_actions(season_id,match_id,ordinal,team_id,player_id,type_code,period_code,outcome_code) FROM STDIN") as copy:
            for row in rows:
                copy.write_row(row)

    def same(self, message=""):
        for query in (EDGES, PARTNERS, SHARES):
            now, was = (self.db.execute(query.format(schema)).fetchall() for schema in ("api", "former"))
            self.assertGreater(len(was), 20)
            self.assertEqual(now, was, message)

    def fill(self, limit=1000, db=None):
        return (db or self.db).execute("SELECT agg.refresh_opta_pass_links(%s)", (limit,)).fetchone()[0]

    def stale(self):
        return [m for (m,) in self.db.execute("SELECT match_id FROM agg.opta_pass_links WHERE teams IS NULL ORDER BY 1")]

    def test_k1_the_same_answers_whatever_is_filled(self):
        self.assertEqual(self.stale(), [m for m in MATCHES if m != 18])
        self.same("nothing filled")
        self.assertEqual(self.fill(12), 12)
        self.same("some filled")
        self.assertEqual((self.fill(), self.fill()), (17, 0))
        self.same("all filled")
        self.assertGreater(self.db.execute("SELECT sum(cardinality(teams)) FROM agg.opta_pass_links").fetchone()[0], 200)

    def test_k2_a_match_is_stale_as_soon_as_its_actions_change(self):
        changes = {
            "added": ("""INSERT INTO core.match_actions(season_id,match_id,ordinal,team_id,player_id,type_code,period_code,outcome_code)
                         SELECT season_id,match_id,ordinal+1,team_id,player_id,1,period_code,1 FROM core.match_actions WHERE match_id IN(1,2)""", [1, 2]),
            "another player": ("UPDATE core.match_actions SET player_id=40 WHERE season_id=2025 AND match_id IN(4,8) AND player_id IS NOT NULL AND ordinal%3=0", [4, 8]),
            "another club": ("UPDATE core.match_actions SET team_id=NULL WHERE season_id=2025 AND match_id=9 AND ordinal%4=0", [9]),
            "another match": ("UPDATE core.match_actions SET match_id=11,ordinal=ordinal+1000 WHERE season_id=2025 AND match_id=10", [10, 11]),
            "removed": ("DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=12 AND ordinal<60", [12]),
            "emptied": ("DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=13", [13]),
        }
        for name, (statement, matches) in changes.items():
            with self.subTest(name):
                self.fill()
                self.db.execute(statement)
                self.assertEqual(self.stale(), matches)
                self.same("stale")
                self.assertEqual(self.fill(), len(matches))
                self.same("filled again")
        self.db.execute("TRUNCATE core.match_actions")
        self.assertEqual(self.db.execute("SELECT count(*) FROM agg.opta_pass_links WHERE teams IS NOT NULL").fetchone()[0], 0)

    def test_k3_k4_a_writer_and_the_worker_together(self):
        import psycopg

        extra = [(2025, 6, 900 + i, 1, 1 + i % 2, 1, 1, 1) for i in range(20)]
        with psycopg.connect(DSN, autocommit=True) as writer:
            self.fill()
            before = self.db.execute("SELECT * FROM agg.opta_pass_links WHERE match_id=6").fetchone()
            with contextlib.suppress(psycopg.Rollback), writer.transaction():
                self.write(extra, writer)
                raise psycopg.Rollback
            self.assertEqual(self.db.execute("SELECT * FROM agg.opta_pass_links WHERE match_id=6").fetchone(), before)

            # The worker leaves the match being written, and takes it after the commit.
            self.db.execute("UPDATE core.match_actions SET outcome_code=1 WHERE season_id=2025 AND match_id IN(1,6)")
            with writer.transaction():
                self.write(extra, writer)
                self.assertEqual(self.fill(), 1)
                self.assertEqual(self.stale(), [6])
            self.same("written, not filled")
            self.assertEqual(self.fill(), 1)
            self.same("filled")

            # A writer that arrives during a fill waits for it, then marks the match again.
            self.db.execute("DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=6 AND ordinal>=900")
            late = threading.Thread(target=self.write, args=(extra, writer))
            with self.db.transaction():
                self.assertEqual(self.fill(), 1)
                late.start()
                late.join(0.5)
                self.assertTrue(late.is_alive())
            late.join(10)
            self.assertFalse(late.is_alive())
            self.assertEqual(self.stale(), [6])
            self.same("written during the fill")

    def test_k5_a_match_removed_or_unknown(self):
        self.fill()
        self.write([(2025, 999, 0, 1, 1, 1, 1, 1)])
        self.assertEqual(self.stale(), [])
        self.db.execute("DELETE FROM core.player_match_stats WHERE match_id=14; DELETE FROM core.matches WHERE id=14")
        self.assertIsNone(self.db.execute("SELECT 1 FROM agg.opta_pass_links WHERE match_id=14").fetchone())
        self.db.execute("DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=14")
        self.assertEqual(self.stale(), [])

    def test_k6_the_worker_s_page_is_bounded_and_never_stops_it(self):
        from vega import opta_pass_links

        self.assertEqual(opta_pass_links.drain(self.db, limit=5), 5)
        self.assertEqual({s for (s,) in self.db.execute("SELECT season_id FROM agg.opta_pass_links WHERE teams IS NOT NULL")}, {2025})
        self.db.execute("ALTER FUNCTION agg.refresh_opta_pass_links(integer) RENAME TO hidden")
        try:
            with contextlib.redirect_stdout(io.StringIO()) as out:
                self.assertEqual(opta_pass_links.drain(self.db), 0)
            self.assertIn("opta_pass_links error=UndefinedFunction", out.getvalue())
        finally:
            self.db.execute("ALTER FUNCTION agg.hidden(integer) RENAME TO refresh_opta_pass_links")
        self.db.execute("SET ROLE vega_calc")
        try:
            while opta_pass_links.drain(self.db):
                pass
        finally:
            self.db.execute("RESET ROLE")
        self.assertEqual(self.stale(), [])
        self.same()

    def test_k7_a_filled_league_reads_no_action(self):
        read = """SELECT coalesce(sum(coalesce(idx_tup_fetch,0)+coalesce(seq_tup_read,0)),0)::int FROM pg_stat_xact_user_tables
                  WHERE relname LIKE 'match\\_actions\\_%'"""
        for filled in (False, True):
            if filled:
                self.fill()
            with self.db.transaction():
                before = self.db.execute(read).fetchone()[0]
                for statement in ("SELECT * FROM api.player_pass_share(2025::smallint,5)", "SELECT * FROM api.team_pass_edges WHERE season_id=2025 AND team_key=2",
                                  "SELECT * FROM api.player_pass_partners WHERE season_id=2025 AND player_key=5"):
                    self.assertTrue(self.db.execute(statement).fetchall())
                read_now = self.db.execute(read).fetchone()[0] - before
            (self.assertEqual if filled else self.assertGreater)(read_now, 0)

    def test_k8_the_kept_counts_are_those_of_the_actions(self):
        """265: the counts of the clubs' seasons, filled, stale or half filled, and the two statements that use them."""
        from vega import calculator, preview_insights

        x = self.db.execute
        x("UPDATE core.match_actions SET x=(ordinal*37+match_id*11)%101, y=CASE WHEN ordinal%23=0 THEN NULL ELSE (ordinal*53+match_id*7)%101 END, type_code=CASE WHEN ordinal%5=0 THEN 7 ELSE type_code END")
        args = {"cs": LEAGUE, "sid": 2025, "all": True, "teams": []}
        counts = "SELECT * FROM agg.match_action_sums_{} ORDER BY 1,2,3"
        actions = "SELECT coalesce(sum(coalesce(idx_tup_fetch,0)+coalesce(seq_tup_read,0)),0)::int FROM pg_stat_xact_user_tables WHERE relname LIKE 'match\\_actions\\_%'"

        def published():
            with contextlib.suppress(self.undo), self.db.transaction():
                x("SET LOCAL enable_seqscan=off")  # so few rows, once analysed, are read whole whatever is asked
                before = x(actions).fetchone()[0]
                x(calculator.TEAM_SQL, args)
                x(preview_insights.ATTACKING_ZONES_SQL, args)
                read = x(actions).fetchone()[0] - before
                rows = [x(f"SELECT to_jsonb(t)-'updated_at' FROM agg.{t} t ORDER BY competition_season_id,team_id").fetchall()
                        for t in ("team_season_stats", "team_attacking_zones")]
                raise self.undo
            self.assertTrue(all(rows))
            return rows, read

        self.assertEqual(x(counts.format("ready")).fetchall(), [])
        expected, read = published()
        self.assertGreater(read, 0)
        self.assertEqual(self.fill(7), 7)
        self.assertEqual(published()[0], expected)
        self.fill()
        self.assertEqual(x(counts.format("ready")).fetchall(), x(counts.format("live")).fetchall())
        self.assertEqual(published(), (expected, 0))
        for change in ("UPDATE core.match_actions SET x=90,y=90 WHERE season_id=2025 AND match_id IN(1,2) AND ordinal%3=0",
                       "DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=3"):
            with self.subTest(change):
                x(change)
                stale = self.stale()
                self.assertFalse(x("SELECT 1 FROM agg.match_action_sums_ready WHERE match_id=ANY(%s)", (stale,)).fetchall())
                now = published()[0]
                self.assertNotEqual(now, expected)
                self.fill()
                self.assertEqual(x(counts.format("ready")).fetchall(), x(counts.format("live")).fetchall())
                self.assertEqual(published(), (now, 0))
                expected = now

    def links_without_counts(self):
        """What 265 finds: every link filled by 255, no count."""
        self.fill()
        self.db.execute("DELETE FROM agg.match_action_sums; INSERT INTO agg.match_action_sums_due SELECT season_id,match_id FROM agg.opta_pass_links")

    def test_k9_the_first_counts_change_nothing_the_api_follows(self):
        """182 follows agg.opta_pass_links for the API's kept answers: counting its matches is no change of theirs."""
        x = self.db.execute
        self.links_without_counts()
        links = x("SELECT to_jsonb(k), xmin::text FROM agg.opta_pass_links k ORDER BY match_id").fetchall()
        x("SELECT ops.fold_data_changes()")
        self.assertEqual((self.fill(7), self.fill(), self.fill()), (7, len(MATCHES) - 8, 0))
        self.assertEqual(x("SELECT * FROM agg.match_action_sums_ready ORDER BY 1,2,3").fetchall(), x("SELECT * FROM agg.match_action_sums_live ORDER BY 1,2,3").fetchall())
        self.assertEqual(x("SELECT relation FROM ops.data_changes").fetchall(), [])
        self.assertEqual(x("SELECT to_jsonb(k), xmin::text FROM agg.opta_pass_links k ORDER BY match_id").fetchall(), links)

    def test_k10_the_first_counts_and_a_writer_together(self):
        """K3 and K4 for a match whose links are filled and whose counts are not: no count older than its actions is served."""
        import psycopg

        extra = [(2025, 6, 900 + i, 1, 1 + i % 2, 1, 1, 1) for i in range(20)]
        ready, live = ("SELECT * FROM agg.match_action_sums_" + name + " ORDER BY 1,2,3" for name in ("ready", "live"))
        served = "SELECT 1 FROM agg.match_action_sums_ready WHERE match_id=6"

        def counted_after_all():
            self.assertEqual(self.stale(), [6])
            self.assertEqual(self.db.execute(served).fetchall(), [])
            self.assertEqual(self.fill(), 1)
            self.assertEqual(self.db.execute(ready).fetchall(), self.db.execute(live).fetchall())
            self.assertEqual(self.db.execute("SELECT count(*) FROM agg.match_action_sums_due").fetchone()[0], 0)
            self.same()

        with psycopg.connect(DSN, autocommit=True) as writer:
            # The worker leaves the match being written.
            self.links_without_counts()
            with writer.transaction():
                self.write(extra, writer)
                self.assertEqual((self.fill(), self.fill()), (len(MATCHES) - 2, 0))
                self.assertEqual(self.db.execute(served).fetchall(), [])
            counted_after_all()

            # A writer that arrives during the count waits for it, then marks the match.
            self.db.execute("DELETE FROM core.match_actions WHERE season_id=2025 AND match_id=6 AND ordinal>=900")
            self.links_without_counts()
            late = threading.Thread(target=self.write, args=(extra, writer))
            with self.db.transaction():
                self.assertEqual(self.fill(), len(MATCHES) - 1)
                late.start()
                late.join(0.5)
                self.assertTrue(late.is_alive())
            late.join(10)
            self.assertFalse(late.is_alive())
            counted_after_all()

            # A match removed before it is counted.
            self.links_without_counts()
            self.db.execute("DELETE FROM core.player_match_stats WHERE match_id=14; DELETE FROM core.matches WHERE id=14")
            self.assertEqual((self.fill(), self.fill()), (len(MATCHES) - 2, 0))


if __name__ == "__main__":
    unittest.main()
