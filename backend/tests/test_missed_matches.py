"""A finished match nobody collected is collected (docs/FAILURE_MODES_MISSED_MATCHES.md, written before these tests; the
user, 23 Dec 2026: « Rattraper les matchs terminés jamais collectés »).

The worker and its planner on a disposable base, the source played by test_worker.FakeApi. Each match enters as it did in
production: the season calendar of its league, where it is already finished.
"""

from datetime import timedelta
import time
import unittest

import test_worker as base
from test_worker import DSN, LIGUE1, details, match, planner

OLD = timedelta(days=130)


@unittest.skipUnless(DSN, "requires dedicated local vega_v2_worker_test DB")
class MissedMatchesTest(unittest.TestCase):
    setUpClass = classmethod(base.WorkerTest.setUpClass.__func__)
    tearDownClass = classmethod(base.WorkerTest.tearDownClass.__func__)
    drain, jobs, watch, mid, at = base.WorkerTest.drain, base.WorkerTest.jobs, base.WorkerTest.watch, base.WorkerTest.mid, base.WorkerTest.at

    def setUp(self):
        base.WorkerTest.setUp(self)
        # The catalogue, then the league's season calendar, as every week.
        self.at(self.now)
        self.drain()

    def season_calendar(self, *items, answers=True):
        """The league's calendar as the source gives it now, written by the worker."""
        self.api.routes["/leagues/l_aaaaaa/matches"] = {"league": {"id": "l_aaaaaa", "name": LIGUE1["name"]}, "matches": list(items)}
        for item in items if answers else ():
            self.api.routes["/matches/" + item["id"]] = item
            self.api.routes.update(details(item["id"]))
        edition = self.db.execute("SELECT id FROM core.competition_seasons LIMIT 1").fetchone()[0]
        self.db.execute("DELETE FROM ops.fetch_jobs WHERE family='league_matches'")
        base.planner.enqueue(self.db, "reference", "league_matches", competition_season_id=edition, run_after=self.now)
        self.drain()

    def finished(self, key, ago=OLD, **more):
        return match(key, self.now - ago, "finished", (3, 1), **more)

    def asked(self, key):
        return [path for path in self.api.calls if path == "/matches/" + key]

    def families(self, key):
        return {f for (f,) in self.db.execute(
            "SELECT family::text FROM ops.family_state WHERE match_id=%s AND status IN ('ok','unavailable')", (self.mid(key),)).fetchall()}

    def test_m1_a_match_that_enters_finished_is_collected_whole(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        self.assertEqual(self.families("m_aaaaaa"), set())
        self.assertEqual(self.at(self.now).get("missed"), 1)
        self.drain()
        self.assertEqual(self.families("m_aaaaaa"), set(planner.BACKFILL_FAMILIES))
        state, next_at, _ = self.watch("m_aaaaaa")
        self.assertEqual((state, next_at), ("final", self.now + timedelta(hours=24)))

    def test_m2_m12_once_asked_never_again(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        self.assertEqual([self.at(self.now).get("missed", 0) for _ in range(3)], [1, 0, 0])
        self.drain()
        for days in (0, 2, 8, 40):
            self.assertEqual(self.at(self.now + timedelta(days=days)).get("missed", 0), 0, days)
        # Read by the backfill: a summary, no watch.
        self.db.execute("DELETE FROM ops.match_watch")
        self.db.execute("DELETE FROM ops.fetch_jobs")
        self.assertEqual(self.at(self.now).get("missed", 0), 0)

    def test_m3_a_watch_keeps_its_match_a_stopped_one_does_not(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        mid = self.mid("m_aaaaaa")
        self.db.execute("INSERT INTO ops.match_watch(match_id,next_check_at,state,kickoff_at) VALUES(%s,%s,'final',%s)", (mid, self.now + timedelta(days=30), self.now - OLD))
        for state, expected in (("final", 0), ("corrected", 0), ("waiting_final", 0), ("scheduled", 0), ("stopped", 1)):
            self.db.execute("UPDATE ops.match_watch SET state=%s WHERE match_id=%s", (state, mid))
            self.assertEqual(self.at(self.now).get("missed", 0), expected, state)

    def test_m4_a_refused_match_is_asked_again_a_week_later_for_a_year(self):
        self.season_calendar(self.finished("m_aaaaaa"), answers=False)
        start = self.now
        self.assertEqual(self.at(start).get("missed"), 1)
        self.drain()
        self.assertEqual([row[1] for row in self.jobs("m_aaaaaa", "summary")], ["failed"])
        self.assertEqual(self.at(start + timedelta(days=6)).get("missed", 0), 0)
        self.assertEqual(self.at(start + timedelta(days=8)).get("missed"), 1)
        self.drain()
        self.assertEqual(len(self.asked("m_aaaaaa")), 2)
        self.assertEqual(self.at(start + timedelta(days=366) - OLD).get("missed", 0), 0)

    def test_m5_a_few_a_round_a_hundred_a_day_the_most_recent_first(self):
        items = [self.finished(f"m_{n:06d}", timedelta(days=100 + n)) for n in range(planner.MISSED_A_DAY + 20)]
        self.season_calendar(*items, answers=False)
        self.assertEqual(self.at(self.now).get("missed"), planner.MISSED_A_ROUND)
        queued = {key for (key,) in self.db.execute(
            """SELECT p.provider_key FROM ops.fetch_jobs j JOIN core.provider_ids p ON p.entity_type='match' AND p.entity_id=j.entity_id
               WHERE j.family='summary' AND j.state='pending'""").fetchall()}
        self.assertEqual(queued, {f"m_{n:06d}" for n in range(planner.MISSED_A_ROUND)})
        total = planner.MISSED_A_ROUND
        for _ in range(40):
            total += self.at(self.now).get("missed", 0)
        self.assertEqual(total, planner.MISSED_A_DAY)
        self.drain()  # all refused: they still count for the day
        self.assertEqual(self.at(self.now + timedelta(hours=1)).get("missed", 0), 0)
        self.assertEqual(self.at(self.now + timedelta(hours=25)).get("missed"), planner.MISSED_A_ROUND)

    def test_m6_nothing_is_added_while_the_details_wait(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        self.db.execute("""INSERT INTO ops.fetch_jobs(lane,family,entity_type,entity_id,run_after)
                           SELECT 'details','events','match',900000+n,%s FROM generate_series(1,%s) n""", (self.now - timedelta(minutes=1), planner.MISSED_YIELDS))
        self.assertEqual(self.at(self.now).get("missed", 0), 0)
        self.db.execute("UPDATE ops.fetch_jobs SET run_after=%s WHERE family='events'", (self.now + timedelta(days=1),))  # due later: free now
        self.assertEqual(self.at(self.now).get("missed"), 1)

    def test_m7_the_last_two_days_belong_to_their_calendar(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        for ago, expected in ((timedelta(hours=30), 0), (timedelta(days=3), 1)):
            self.db.execute("DELETE FROM ops.fetch_jobs")
            self.db.execute("UPDATE core.matches SET kickoff_at=%s", (self.now - ago,))
            self.assertEqual(self.at(self.now).get("missed", 0), expected, ago)

    def test_m8_a_match_the_source_cannot_name_is_not_asked(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        with self.db.transaction(force_rollback=True):
            self.db.execute("UPDATE core.competition_seasons SET archive_key='test:1'")
            self.assertEqual(planner._missed(self.db, self.now), 0)
        with self.db.transaction(force_rollback=True):
            self.db.execute("UPDATE core.competition_seasons SET cup_key='open-cups:test:2025/2026', cup_name='A cup'")
            self.assertEqual(planner._missed(self.db, self.now), 0)
        with self.db.transaction(force_rollback=True):
            self.db.execute("DELETE FROM core.provider_ids WHERE entity_type='match'")
            self.assertEqual(planner._missed(self.db, self.now), 0)
        self.assertEqual(planner._missed(self.db, self.now), 1)

    def test_m9_the_backfill_s_job_is_enough(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        planner.enqueue(self.db, "backfill", "summary", entity_type="match", entity_id=self.mid("m_aaaaaa"), run_after=self.now)
        self.assertEqual(self.at(self.now).get("missed", 0), 0)

    def test_m10_an_answer_with_a_new_date_starts_its_watch(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        again = self.now + timedelta(days=3)
        self.api.routes["/matches/m_aaaaaa"] = match("m_aaaaaa", again, "not_started")
        self.assertEqual(self.at(self.now).get("missed"), 1)
        self.drain()
        self.assertEqual(self.at(self.now + timedelta(hours=1)).get("missed", 0), 0)
        self.assertNotEqual(self.watch("m_aaaaaa")[0], "final")

    def test_m11_a_year_of_matches_is_read_quickly(self):
        self.season_calendar(self.finished("m_aaaaaa"))
        x = self.db.execute
        x("""INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
             SELECT 100000+n, m.competition_season_id, m.season_id, 'pitchapi', 'finished', m.home_team_id, m.away_team_id, 1, 0,
                    (%s - n * interval '20 minutes')::date, %s - n * interval '20 minutes'
             FROM core.matches m, generate_series(1,25000) n WHERE m.id=%s""", (self.now - timedelta(days=3), self.now - timedelta(days=3), self.mid("m_aaaaaa")))
        x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) SELECT 'match','pitchapi','m_x'||id,id FROM core.matches WHERE id>100000")
        x("INSERT INTO ops.match_watch(match_id,state) SELECT id,'corrected' FROM core.matches WHERE id>100000 AND id % 2 = 0")
        x("INSERT INTO ops.family_state(match_id,family,status) SELECT id,'summary','ok' FROM core.matches WHERE id>100000")
        for table in ("core.matches", "core.provider_ids", "ops.match_watch", "ops.family_state", "ops.fetch_jobs"):
            x("ANALYZE " + table)
        taken = []
        for _ in range(5):
            with self.db.transaction(force_rollback=True):
                start = time.perf_counter()
                self.assertEqual(planner._missed(self.db, self.now), 1)
                taken.append((time.perf_counter() - start) * 1000)
        print(f"M11: {min(taken):.0f} ms at best, {max(taken):.0f} ms at worst")
        self.assertLess(min(taken), 100)


if __name__ == "__main__":
    unittest.main()
