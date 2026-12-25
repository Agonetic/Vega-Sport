"""PostgreSQL 18 failure cases for dated appearance projection.

An unbuilt match is different from a valid empty one. Stats-only players,
lineup-only substitutes, missing minutes, keeper zeros, missing support and
grade precision must match live appearances exactly. Corrections can move
rows between matches. A late commit, a rollback, a direct partition write
or a table replacement must never leave a stale match marked ready. Backfill
must stop at its bounds, retain untouched rows and be safe under vega_calc.
A failed page cannot block other aggregate work or starve later matches.
Temporarily missing partitions or functions must not republish stale facts.
Moving a preseason fixture must not be blocked by its cached lineup or a
freshly queued lineup deletion. A moved empty match must be reassessed too.

The matches nobody queued (D1 to D9): docs/audits/2026-12-25/FAILURE_MODES_COLD_READS.md.
"""

from contextlib import redirect_stdout
from datetime import date
from io import StringIO
import os
import unittest
from unittest import mock

from template_base import fresh, is_disposable_local_dsn


DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")
METRICS = """grade_z, goals, assists, xg, npxg, xgot, xa, shots, shots_on_target, touches_box,
    chances_created, big_chances_created, passes_final_third, dribbles, touches,
    passes_accurate, passes_attempted, duels_won, duels_lost, tackles, interceptions,
    recoveries, clearances, defensive_actions, blocks, saves, goals_prevented, fouls,
    was_fouled, dispossessed"""


@unittest.skipUnless(DSN, "requires a disposable PostgreSQL 18 calculator database")
class DatedPlayers(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from vega.store import Store

        if not is_disposable_local_dsn(DSN, exact=("vega_v2_agg_test", "vega_v2_dated_projection_test")):
            raise RuntimeError("local disposable database required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        x = cls.db.execute
        for season in ("2024/2025", "2025/2026"):
            Store(cls.db).season(season)
        x("""INSERT INTO core.competitions(id,name) VALUES(1,'League');
             INSERT INTO core.competition_seasons(id,competition_id,season_id) VALUES(1,1,2025),(2,1,2024);
             INSERT INTO core.teams(id,name) VALUES(1,'East'),(2,'West');
             INSERT INTO core.players(id,name) SELECT i,'Player '||i FROM generate_series(1,30)i;
             INSERT INTO core.matches(id,season_id,competition_season_id,source,status,
                                      match_date,home_team_id,away_team_id,home_score,away_score)
               SELECT i,2025,1,'pitchapi','finished',date '2025-08-01'+(i-1),1,2,2,0
               FROM generate_series(1,320)i;
             INSERT INTO core.match_coverage(match_id,season_id,player_stats) VALUES(1,2025,'ok'),(2,2025,'pending');
             INSERT INTO core.lineup_players(season_id,match_id,player_id,team_id,position_id,is_starter)
               VALUES(2025,1,1,1,11,true),(2025,1,2,2,7,false),(2025,2,2,2,7,true);
             INSERT INTO core.player_match_stats(season_id,match_id,player_id,team_id,minutes_played,
                         position_id,touches,goals,assists,xg,npxg,xgot,xa,accurate_passes,accurate_passes_total,goals_prevented)
               VALUES(2025,1,1,NULL,NULL,7,32,NULL,1,0.123456789,NULL,0.3,NULL,11,15,NULL),
                     (2025,1,3,2,74,11,NULL,2,NULL,0.44,0.4,NULL,0.3,1,7,0.23456789),
                     (2025,2,3,2,83,NULL,5,0,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL);
             SELECT agg.refresh_match_zeros(1);
             UPDATE agg.match_zeros SET goals_prevented=true,goals=true WHERE season_id=2025 AND match_id=1;
             INSERT INTO agg.power_runs(id,kind,method_version) VALUES(1,'players','fixture');
             INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,role,minutes,z,first_z,run_id)
               VALUES(2025,1,1,2025,'GK',40,0.765432198,1,1);
             INSERT INTO core.player_match_stats(season_id,match_id,player_id,team_id,minutes_played)
               SELECT 2025,m,p,1,45 FROM generate_series(4,320)m CROSS JOIN generate_series(1,30)p;
             INSERT INTO core.lineup_players(season_id,match_id,player_id,team_id,is_starter)
               SELECT 2025,m,p,1,true FROM generate_series(4,320)m CROSS JOIN generate_series(1,30)p;
             ANALYZE core.player_match_stats;
             ANALYZE core.lineup_players""")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")

    def setUp(self):
        self.x = self.db.execute
        self.enterContext(self.db.transaction(force_rollback=True))
        self.assertGreaterEqual(self.db.info.server_version, 180000)

    def refresh(self, *mids):
        self.x("SET LOCAL ROLE vega_calc")
        self.x("SELECT agg.refresh_dated_player_facts(2025::smallint,%s::integer[])", (list(mids),))
        self.x("RESET ROLE")

    def ready(self):
        return [r[0] for r in self.x("SELECT match_id FROM api.dated_player_ready WHERE season_id=2025 ORDER BY 1")]

    def parity(self):
        self.x("SET LOCAL ROLE vega_read")
        source = f"""SELECT season_id,match_id,player_id,team_id,position_number,starter,minutes,{METRICS}
                     FROM api.player_appearances WHERE season_id=2025 AND match_id=ANY(ARRAY[1,2,3])"""
        actual = f"""SELECT a.season_id,a.match_id,player_id,team_id,position_number,starter,
                            CASE WHEN has_stats THEN minutes WHEN m.player_stats_coverage='ok' THEN 0 END,{METRICS}
                     FROM api.dated_player_facts a JOIN api.match_list m USING(season_id,match_id)
                     WHERE a.season_id=2025 AND a.match_id=ANY(ARRAY[1,2,3])"""
        self.assertEqual(self.x(f"({source} EXCEPT ALL {actual}) UNION ALL ({actual} EXCEPT ALL {source})").fetchall(), [])
        self.x("RESET ROLE")

    def test_partial_refresh_typed_parity_and_no_op(self):
        self.assertEqual(self.ready(), [])
        self.refresh(1, 2, 3)
        self.assertEqual(self.ready(), [1, 2, 3])
        self.assertEqual(self.x("SELECT count(*) FROM agg.dated_player_facts").fetchone()[0], 5)
        self.assertEqual(self.x("""SELECT goals_prevented,goals,minutes,has_stats FROM api.dated_player_facts
                                    WHERE match_id=1 AND player_id=1""").fetchone(), (0, 0, None, True))
        self.parity()
        def versions():
            return [self.x(f"SELECT xmin::text,ctid,* FROM agg.{table} ORDER BY 3,4,5").fetchall()
                    for table in ("dated_player_facts", "dated_player_state")]
        before = versions()
        self.refresh(1, 2, 3)
        self.assertEqual(before, versions())
        self.x("UPDATE core.match_coverage SET player_stats='ok' WHERE match_id=2")
        self.parity()

    def test_corrections_deletes_and_moved_sides(self):
        self.refresh(1, 2, 3)
        for stmt in (
            "UPDATE core.player_match_stats SET touches=NULL WHERE match_id=1 AND player_id=1",
            "UPDATE core.lineup_players_s2025 SET position_id=6 WHERE match_id=1 AND player_id=1",
            "UPDATE agg.player_match_grades SET z=0.1 WHERE match_id=1",
            "UPDATE agg.match_zeros SET goals=false WHERE match_id=1",
            "DELETE FROM agg.player_match_grades WHERE match_id=1",
            "DELETE FROM agg.match_zeros WHERE match_id=1",
            "DELETE FROM core.lineup_players WHERE match_id=1",
            "DELETE FROM core.player_match_stats WHERE match_id=1",
        ):
            self.x(stmt)
            self.assertEqual(self.ready(), [2, 3], stmt)
            self.refresh(1)
            self.parity()
        self.x("UPDATE core.player_match_stats SET match_id=3 WHERE match_id=2")
        self.assertEqual(self.ready(), [1])
        self.refresh(2, 3)
        self.parity()

    def test_storage_changes_and_rollback(self):
        self.refresh(1, 2, 3)
        for stmt in ("TRUNCATE core.lineup_players_s2025", "TRUNCATE agg.player_match_grades",
                     "ALTER TABLE core.player_match_stats DETACH PARTITION core.player_match_stats_s2025"):
            with self.db.transaction(force_rollback=True):
                self.x(stmt)
                self.assertEqual(self.ready(), [], stmt)
            self.assertEqual(self.ready(), [1, 2, 3])
        self.x("DELETE FROM core.matches WHERE id=1")
        self.assertNotIn(1, self.ready())
        self.assertFalse(self.x("SELECT 1 FROM agg.dated_player_facts WHERE match_id=1").fetchone())

    def test_late_commit_survives_refresh_and_idle_calculator_drain(self):
        from vega import calculator
        from vega.store import connect_local

        late = connect_local(DSN)
        self.addCleanup(late.close)
        late.execute("SET ROLE vega_collect")
        late.execute("SET statement_timeout='2s'")
        self.x("DELETE FROM ops.dated_player_pending")
        self.refresh(1, 2, 3)
        with late.transaction():
            late.execute("UPDATE core.lineup_players SET is_starter=false WHERE match_id=2")
            self.refresh(2)
        self.assertEqual(self.ready(), [1, 3])
        self.x("SET LOCAL ROLE vega_calc")
        calculator.process_dirty(self.db, limit=1)
        self.assertEqual(self.ready_as_calc(), [1, 2, 3])
        self.x("RESET ROLE")
        self.parity()

    def test_temporarily_unrecognized_storage_never_republishes_old_rows(self):
        self.refresh(1)
        self.x("ALTER TABLE core.lineup_players_s2025 RENAME TO lineups_rotating")
        self.x("UPDATE core.lineup_players SET is_starter=false WHERE match_id=1")
        self.refresh(1)
        self.x("ALTER TABLE core.lineups_rotating RENAME TO lineup_players_s2025")
        self.assertEqual(self.ready(), [])
        self.refresh(1)
        self.assertFalse(self.x("SELECT starter FROM api.dated_player_facts WHERE match_id=1 AND player_id=1").fetchone()[0])

    def test_move_to_another_season_with_a_cached_pre_match_lineup(self):
        from vega.store import Store

        self.x("INSERT INTO core.lineup_players(season_id, match_id, player_id, team_id) VALUES(2025,3,1,1)")
        self.refresh(3)
        self.x("SET LOCAL ROLE vega_collect")
        Store(self.db)._move(3, 1, 2025, 2, 2024)
        self.x("RESET ROLE")
        self.assertEqual(self.x("SELECT season_id FROM core.matches WHERE id=3").fetchone(), (2024,))
        self.assertFalse(self.x("SELECT 1 FROM api.dated_player_ready WHERE match_id=3").fetchone())
        self.assertEqual(self.x("SELECT season_id FROM ops.dated_player_pending WHERE match_id=3").fetchall(), [(2024,)])
        self.x("SET LOCAL ROLE vega_calc")
        self.x("SELECT agg.refresh_dated_player_facts(2024::smallint,ARRAY[3])")
        self.x("RESET ROLE")
        self.assertFalse(self.x("SELECT 1 FROM api.dated_player_facts WHERE match_id=3").fetchone())
        self.assertEqual(self.x("SELECT season_id FROM api.dated_player_ready WHERE match_id=3").fetchall(), [(2024,)])
        Store(self.db)._move(3, 2, 2024, 1, 2025)
        self.assertFalse(self.x("SELECT 1 FROM api.dated_player_ready WHERE match_id=3").fetchone())

    def test_worker_handles_missing_migration_and_retries_failed_page_without_starvation(self):
        from vega import calculator

        self.x("DELETE FROM ops.dated_player_pending")
        self.refresh(1, 2, 3)
        self.x("SET LOCAL ROLE vega_calc")
        self.x("UPDATE agg.player_match_grades SET z=0.25 WHERE match_id=1")
        self.x("RESET ROLE")
        with self.db.transaction(force_rollback=True):
            self.x("DROP FUNCTION agg.refresh_dated_player_facts(smallint,integer[])")
            self.x("SET LOCAL ROLE vega_calc")
            self.assertEqual(calculator.process_dirty(self.db, limit=1), 0)
        self.x("REVOKE INSERT ON agg.dated_player_facts FROM vega_calc")
        self.x("SET LOCAL ROLE vega_calc")
        self.assertEqual(calculator.process_dirty(self.db, limit=1), 0)
        self.assertEqual(self.ready_as_calc(), [2, 3])
        self.x("GRANT INSERT ON agg.dated_player_facts TO vega_calc")
        self.x("UPDATE core.lineup_players SET is_starter=false WHERE match_id=2")
        self.x("SET LOCAL ROLE vega_calc")
        calculator.process_dirty(self.db, limit=1)
        self.assertEqual(self.ready_as_calc(), [2, 3])
        self.refresh(1)
        self.parity()

    def ready_as_calc(self):
        self.x("RESET ROLE")
        return self.ready()

    def test_bounded_date_backfill_and_replay(self):
        from vega.dated_players import backfill
        self.x("SET LOCAL ROLE vega_calc")
        def run():
            return backfill(self.db, season=2025, since=date(2025, 8, 1), through=date(2025, 8, 3),
                            batch_size=2, max_batches=1)
        self.assertEqual(run()["remaining"], 1)
        self.assertEqual(run()["remaining"], 0)
        self.assertEqual(run()["refreshed"], 0)
        self.assertEqual(self.ready_as_calc(), [1, 2, 3])
        self.parity()
        with self.assertRaises(ValueError):
            backfill(self.db, season=2025, since=date(2025, 8, 2), through=date(2025, 8, 1))

    def test_refresh_plan_is_match_scoped_and_roles_stay_separate(self):
        self.x("SET LOCAL ROLE vega_calc")
        self.x("SET LOCAL work_mem='4MB'")
        plan = self.x("""EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)
            SELECT * FROM agg.dated_player_input(2025::smallint,ARRAY[1,2,3])""").fetchone()[0][0]["Plan"]
        self.assertEqual(plan["Temp Written Blocks"], 0)
        def walk(node):
            yield node
            for child in node.get("Plans", []):
                yield from walk(child)
        seen = set()
        for node in walk(plan):
            relation = node.get("Relation Name", "")
            if relation.startswith(("player_match_stats_", "lineup_players_")):
                self.assertTrue(relation.endswith("_s2025"), relation)
                self.assertLess(node["Actual Rows"] + node.get("Rows Removed by Filter", 0), 100)
                seen.add(relation)
        self.assertEqual(len(seen), 2)
        self.x("RESET ROLE")
        self.x("SET LOCAL ROLE vega_read")
        self.assertFalse(self.x("SELECT has_schema_privilege('agg','USAGE')").fetchone()[0])
        self.assertTrue(self.x("SELECT has_table_privilege('api.dated_player_ready','SELECT')").fetchone()[0])

    # The matches nobody queued: 320 finished ones of before the preparation.

    def unqueued(self):
        from vega import dated_players

        self.x("DELETE FROM ops.dated_player_pending")
        self.now = 1000.0
        dated_players.start_round()
        self.addCleanup(dated_players.start_round)

    def drain(self, limit=64):
        """A pass of the calculator, under its role: what it prepared and what it said."""
        from vega import dated_players

        self.x("SET LOCAL ROLE vega_calc")
        said = StringIO()
        with redirect_stdout(said):
            done = dated_players.drain(self.db, limit=limit, clock=lambda: self.now)
        self.x("RESET ROLE")
        return done, said.getvalue()

    def written(self):
        return [self.x(f"SELECT count(*), max(xmin::text::bigint) FROM agg.{table}").fetchone() for table in ("dated_player_facts", "dated_player_state")]

    def test_D1_the_newest_first_a_page_a_pass_until_none_is_left(self):
        self.unqueued()
        self.assertEqual(self.drain(), (64, ""))
        self.assertEqual(self.ready(), list(range(257, 321)))
        self.assertEqual([self.drain() for _ in range(6)], [(64, "")] * 4 + [(0, "dated_player_round prepared=320\n"), (0, "")])
        self.assertEqual(self.ready(), list(range(1, 321)))
        self.parity()

    def test_D2_a_pass_with_a_correction_does_nothing_else(self):
        self.unqueued()
        self.x("UPDATE core.lineup_players SET is_starter=false WHERE match_id=7 AND player_id=1")
        self.assertEqual(self.drain(), (1, ""))
        self.assertEqual(self.ready(), [7])
        self.drain(limit=2)
        self.assertEqual(self.ready(), [7, 319, 320])

    def test_D3_nothing_left_nothing_written_and_a_new_round_after_six_hours(self):
        self.unqueued()
        while self.drain()[0]:
            pass
        before = self.written()
        self.x("INSERT INTO core.matches(id,season_id,competition_season_id,source,status,match_date) VALUES(900,2025,1,'pitchapi','finished','2025-12-01')")
        self.now += 6 * 3600 - 1
        self.assertEqual(self.drain(), (0, ""))
        self.assertNotIn(900, self.ready())
        self.now += 1
        self.assertEqual(self.drain(), (1, ""))
        self.assertIn(900, self.ready())
        self.assertEqual(self.drain(), (0, "dated_player_round prepared=1\n"))
        self.assertEqual((self.written()[0], self.written()[1][0]), (before[0], before[1][0] + 1))

    def refuse(self, body, *matches):
        """The preparation of these matches ends in this error."""
        self.x(f"""CREATE FUNCTION agg.refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN {body}; END $$;
                   CREATE TRIGGER refuse BEFORE INSERT ON agg.dated_player_facts FOR EACH ROW
                     WHEN (NEW.match_id=ANY(ARRAY{list(matches)})) EXECUTE FUNCTION agg.refuse()""")

    def test_D4_a_refused_match_does_not_keep_its_neighbours_and_waits_for_the_next_round(self):
        self.unqueued()
        self.refuse("RAISE EXCEPTION 'refused'", 300)
        others = [match for match in range(1, 321) if match != 300]
        self.assertEqual(self.drain(), (63, "dated_player_refresh error=RaiseException matches=64\ndated_player_refresh refused=1 first=[300]\n"))
        self.assertEqual(self.ready(), [match for match in others if match > 256])
        while self.drain()[0]:
            pass
        self.assertEqual(self.ready(), others)
        self.assertEqual(self.drain()[0], 0)
        # Still refused: alone in its page.
        self.now += 6 * 3600
        self.assertEqual(self.drain(), (0, "dated_player_refresh error=RaiseException matches=1\n"))
        self.x("DROP TRIGGER refuse ON agg.dated_player_facts")
        self.drain()
        self.now += 6 * 3600
        self.assertEqual(self.drain(), (1, ""))
        self.assertEqual(self.ready(), list(range(1, 321)))

    def test_D4_a_refused_correction_does_not_keep_the_queue(self):
        self.x("UPDATE core.lineup_players SET is_starter=false WHERE match_id BETWEEN 10 AND 90 AND player_id=1")
        self.unqueued()
        self.x("INSERT INTO ops.dated_player_pending(season_id,match_id) SELECT 2025,m FROM generate_series(10,90) m")
        self.refuse("RAISE EXCEPTION 'refused'", 12, 40)
        self.assertEqual(self.drain(), (62, "dated_player_refresh error=RaiseException matches=64\ndated_player_refresh refused=2 first=[12, 40]\n"))
        self.assertEqual(self.x("SELECT match_id FROM ops.dated_player_pending WHERE due_at>statement_timestamp() ORDER BY 1").fetchall(), [(12,), (40,)])
        self.assertEqual(self.drain(), (17, ""))
        self.assertEqual(self.ready(), [match for match in range(10, 91) if match not in (12, 40)])

    def test_D4_a_time_limit_is_no_match_s_fault_the_page_waits_whole(self):
        self.unqueued()
        self.refuse("RAISE EXCEPTION USING ERRCODE='query_canceled'", 300)
        self.assertEqual(self.drain(), (0, "dated_player_refresh error=QueryCanceled matches=64\n"))
        self.assertEqual(self.ready(), [])
        self.assertEqual(self.drain(), (64, ""))
        self.assertEqual(self.ready(), list(range(193, 257)))

    def test_D4_a_lock_met_on_the_way_leaves_the_rest_of_the_page(self):
        self.unqueued()
        # Match 260 is refused; 270 is locked once the matches are tried one by one, the first of them prepared.
        self.refuse("""IF NEW.match_id=260 THEN RAISE EXCEPTION 'refused'; END IF;
                       IF EXISTS(SELECT FROM agg.dated_player_state WHERE match_id=257) THEN RAISE EXCEPTION USING ERRCODE='lock_not_available'; END IF;
                       RETURN NEW""", 260, 270)
        self.assertEqual(self.drain(), (12, "dated_player_refresh error=RaiseException matches=64\n"
                                            "dated_player_refresh refused=1 first=[260] stopped=LockNotAvailable at=270 left=51\n"))
        self.assertEqual(self.ready(), [257, 258, 259, *range(261, 270)])
        self.x("DROP TRIGGER refuse ON agg.dated_player_facts")
        while self.drain()[0]:
            pass
        self.now += 6 * 3600
        self.assertEqual(self.drain(), (52, ""))
        self.assertEqual(self.ready(), list(range(1, 321)))

    def test_D4_a_connection_lost_on_the_way_is_no_match_s_refusal(self):
        import psycopg
        from vega import dated_players

        for answers in (["refused", 1, "lost"], ["lost"]):
            conn, still = mock.Mock(closed=False), iter(answers)

            def refresh(*_):
                answer = next(still)
                conn.closed = answer == "lost"
                if answer != 1:
                    raise (psycopg.OperationalError if conn.closed else psycopg.errors.RaiseException)(answer)
                return answer

            with mock.patch.object(dated_players, "_refresh", refresh), redirect_stdout(StringIO()) as said:
                # Nothing of the pass is kept: the page stays, and the calculator says the connection was lost.
                self.assertRaises(psycopg.OperationalError, dated_players._refresh_page, conn, 2025, [1, 2, 3])
            self.assertNotIn("refused=", said.getvalue())

    def test_D5_source_tables_stored_anew(self):
        self.unqueued()
        while self.drain()[0]:
            pass
        self.x("TRUNCATE agg.player_match_grades")
        self.assertEqual(self.ready(), [])
        self.now += 6 * 3600
        while self.drain()[0]:
            pass
        self.assertEqual(self.ready(), list(range(1, 321)))
        self.parity()

    def test_D6_a_match_that_waits_for_its_new_attempt_is_left_to_the_queue(self):
        self.unqueued()
        self.x("INSERT INTO ops.dated_player_pending(season_id,match_id,due_at) VALUES(2025,320,now()+interval '1 minute')")
        self.drain(limit=2)
        self.assertEqual(self.ready(), [318, 319])

    def test_D7_only_the_finished_matches_of_the_seasons_kept_apart(self):
        from vega.store import Store

        self.unqueued()
        Store(self.db).season("2020/2021")
        self.x("""INSERT INTO core.competition_seasons(id,competition_id,season_id) VALUES(3,1,2020);
                  INSERT INTO core.matches(id,season_id,competition_season_id,source,status,match_date)
                    VALUES(901,2020,3,'pitchapi','finished','2020-12-01'),(902,2024,2,'pitchapi','finished','2024-12-01');
                  UPDATE core.matches SET status='not_started' WHERE id=319""")
        while self.drain()[0]:
            pass
        self.assertEqual(self.x("SELECT season_id,match_id FROM api.dated_player_ready WHERE season_id<2025").fetchall(), [(2024, 902)])
        self.assertEqual(self.ready(), [*range(1, 319), 320])

    def test_D1_a_page_holds_one_season(self):
        self.unqueued()
        while self.drain()[0]:
            pass
        # Left: the last match of 2025/2026 and, below matches that are ready, the first one of 2024/2025.
        self.x("""INSERT INTO core.matches(id,season_id,competition_season_id,source,status,match_date)
                    SELECT i,2024,2,'pitchapi','finished','2024-12-01' FROM generate_series(901,903) i;
                  DELETE FROM agg.dated_player_state WHERE match_id=320""")
        self.x("SELECT agg.refresh_dated_player_facts(2024::smallint,ARRAY[902,903])")
        self.now += 6 * 3600
        self.assertEqual(self.drain(), (1, ""))
        self.assertEqual(self.ready()[-1], 320)
        self.assertEqual(self.drain(), (1, ""))
        self.assertEqual(self.x("SELECT match_id FROM api.dated_player_ready WHERE season_id=2024 ORDER BY 1").fetchall(), [(901,), (902,), (903,)])

    def test_D1_the_round_looks_at_a_bounded_number_of_matches_a_pass(self):
        from unittest.mock import patch
        from vega import dated_players

        self.unqueued()
        while self.drain()[0]:
            pass
        self.x("DELETE FROM agg.dated_player_state WHERE match_id IN (5, 6)")
        self.now += 6 * 3600
        with patch.object(dated_players, "LOOK", 100):
            self.assertEqual([self.drain()[0] for _ in range(5)], [0, 0, 0, 2, 0])
        self.assertEqual(self.ready(), list(range(1, 321)))

    def test_D8_without_the_function_or_the_right_nothing(self):
        self.unqueued()
        with self.db.transaction(force_rollback=True):
            self.x("DROP FUNCTION agg.refresh_dated_player_facts(smallint,integer[])")
            self.assertEqual(self.drain(), (0, ""))
        with self.db.transaction(force_rollback=True):
            self.x("REVOKE SELECT ON core.matches FROM vega_calc")
            self.assertEqual(self.drain(), (0, "dated_player_round error=InsufficientPrivilege\n"))
        self.assertEqual(self.ready(), [])

    def test_D9_the_calculator_counts_the_same_work(self):
        from vega import calculator

        self.unqueued()
        self.x("SET LOCAL ROLE vega_calc")
        self.assertEqual(calculator.process_dirty(self.db, limit=1), 0)
        self.x("RESET ROLE")
        self.assertEqual(self.ready(), [320])

    def test_a_season_whose_partition_has_another_name_is_passed_over(self):
        self.unqueued()
        self.x("ALTER TABLE core.lineup_players_s2025 RENAME TO lineups_rotating")
        self.assertEqual(self.drain(), (0, ""))
        self.x("ALTER TABLE core.lineups_rotating RENAME TO lineup_players_s2025")
        self.now += 6 * 3600
        self.assertEqual(self.drain()[0], 64)

    def test_another_calculator_on_the_season_the_page_waits(self):
        from vega.store import connect_local

        self.unqueued()
        other = connect_local(DSN)
        self.addCleanup(other.close)
        with other.transaction():
            other.execute("SELECT pg_advisory_xact_lock(92249, 2025)")
            self.assertEqual(self.drain(limit=2), (0, ""))
        self.assertEqual(self.drain(limit=2), (2, ""))
        self.assertEqual(self.ready(), [319, 320])

