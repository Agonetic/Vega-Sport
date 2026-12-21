"""Independent fixture evidence, exercised with synthetic HTTP responses and PostgreSQL 18.

An Opta takeover must never manufacture the original team spelling. A missing
name, malformed result, inconsistent duplicate, stale correction or a withdrawn
fixture must not validate a club. Re-reading unchanged observations must leave
xmin intact. Invalid matches must not discard other matches in the calendar.
The one-shot worker must accept only a bounded explicit set of active leagues,
reject crossed calendars before any write, and neither run jobs nor expose keys.
An inactive or malformed edition, a missing season and a response for a prior
year cannot stand in for the selected edition. A future calendar cannot seed
results. A moved match must not retain an old summary against different teams.
"""

from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
import io
import json
import os
import unittest
from unittest.mock import patch

from psycopg.types.json import Jsonb

from template_base import fresh, is_disposable_local_dsn
from test_worker import AWAY, HOME, LIGUE1, FakeApi, match
from vega import fixture_results, worker
from vega.jobs import claim, enqueue
from vega.normalize import normalize_family
from vega.pitchapi import PitchClient, PitchResult
from vega.store import Store


DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN") or os.getenv("VEGA_V2_WORKER_TEST_DSN")
TABLE = "ops.independent_fixture_results"
LEAGUE = LIGUE1["id"]
LABEL = "2025/2026"
KEY = "m_aaaaaa"
FLAG = "--capture-fixture-results"


@unittest.skipUnless(DSN, "needs a disposable local PostgreSQL 18 database")
class FixtureResults(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        self.sql = self.db.execute
        self.sql("SET ROLE vega_collect")
        self.store = Store(self.db)
        self.store.save_references(normalize_family("league", dict(LIGUE1, season=LABEL)))
        self.edition = self.sql("SELECT id FROM core.competition_seasons WHERE is_current").fetchone()[0]
        self.now = datetime.now(timezone.utc) - timedelta(minutes=5)
        self.row = match(KEY, datetime(2025, 11, 25, 18, tzinfo=timezone.utc), "finished", (2, 0))

    def ledger(self):
        return self.sql(f"SELECT xmin::text,* FROM {TABLE} ORDER BY match_key").fetchall()

    def save(self, *rows, family="calendar", delta=0):
        received = self.now + timedelta(seconds=delta)
        data = rows[0] if family == "summary" else {"matches": list(rows)}
        batch = normalize_family("date" if family == "calendar" else family, data, collector_received_at=received)
        return fixture_results.capture(self.db, batch, family=family)

    def test_collector_calendar_summary_and_league_use_payload_before_overwrite(self):
        api = FakeApi()
        client = PitchClient("pk_test_synthetic", interval=0, retries=0, transport=api)
        collector = worker.Worker(self.store, client)
        day = self.now.date()
        api.routes["/date/" + day.isoformat()] = {"matches": [self.row]}
        enqueue(self.db, "score", "calendar", target_date=day)
        collector.calendar(claim(self.db, "score"))
        mid = self.sql("SELECT id FROM core.matches").fetchone()[0]
        self.sql("UPDATE core.teams SET name='Canonical spelling' WHERE name=%s", (HOME["name"],))
        self.sql("UPDATE core.matches SET source='opta',home_score=9")
        self.assertEqual(self.sql(f"SELECT home_name,home_score,family FROM {TABLE}").fetchall(),
                         [(HOME["name"], 2, "calendar")])
        api.routes["/matches/" + KEY] = dict(self.row, score_home=3)
        enqueue(self.db, "score", "summary", entity_type="match", entity_id=mid)
        collector.summary(claim(self.db, "score", family="summary"))
        api.routes["/leagues/" + LEAGUE + "/matches"] = {
            "league": dict(LIGUE1, season=LABEL),
            "matches": [self.row, dict(self.row, id="m_bbbbbb", date="2025-11-26", time_utc="2025-11-26T17:00:00Z")],
        }
        enqueue(self.db, "reference", "league_matches", competition_season_id=self.edition)
        collector.league_matches(claim(self.db, "reference", family="league_matches"))
        self.assertEqual(self.sql(f"SELECT home_name,home_score,family FROM {TABLE} ORDER BY match_key").fetchall(),
                         [(HOME["name"], 3, "summary"), (HOME["name"], 2, "league_matches")])

    def test_only_complete_unambiguous_names_and_results_from_same_match(self):
        row = dict(self.row, time_utc="2025-11-26T00:15:00+02:00")
        rows = [row, row, dict(row, id="m_bbbbbb", score_home=1), dict(row, id="m_bbbbbb", score_home=2),
                dict(row, id="m_cccccc", home_team=HOME["id"]), dict(row, id="m_dddddd", score_home=None),
                dict(row, id="m_eeeeee", away_team=HOME), dict(row, id="m_ffffff", score_home=-1),
                dict(row, id="m_gggggg", date="2025-11-24"), dict(row, id="m_hhhhhh", home_team=dict(HOME, name=" ")),
                dict(row, id="m_iiiiii", league="l_2ApGa4"), dict(row, id="m_jjjjjj", date=None, time_utc=None)]
        self.save(*rows)
        self.assertEqual(self.sql(f"""SELECT match_key,home_key,away_key,home_name,away_name,match_date::text,
                          home_score,away_score,competition_key,season_label,observed_at FROM {TABLE}
                          WHERE status='finished'""").fetchall(), [
            (KEY, HOME["id"], AWAY["id"], HOME["name"], AWAY["name"], "2025-11-25", 2, 0, LEAGUE, LABEL, self.now)])
        self.assertFalse(self.sql(f"SELECT has_table_privilege('vega_read','{TABLE}','SELECT')").fetchone()[0])

    def test_correction_expiry_withdrawal_and_noop_version(self):
        self.save(self.row, delta=-86400)
        self.save(self.row, delta=3600)
        self.assertFalse(self.ledger())
        self.save(self.row)
        before = self.ledger()
        self.save(self.row, delta=1)
        self.save(dict(self.row, score_home=4), delta=-1)
        self.save(dict(self.row, score_home=4), delta=0)
        self.assertEqual(self.ledger(), before)
        self.save(dict(self.row, score_home=4), delta=2, family="summary")
        corrected = self.ledger()
        self.assertEqual(self.sql(f"SELECT home_score FROM {TABLE}").fetchall(), [(4,)])
        self.save(self.row, delta=3, family="league_matches")
        self.assertEqual(self.ledger(), corrected)
        self.save(dict(self.row, status="postponed", score_home=None, score_away=None), delta=4)
        withdrawn = self.ledger()
        self.assertEqual(self.sql(f"SELECT status FROM {TABLE}").fetchall(), [("withdrawn",)])
        self.save(self.row, delta=3, family="summary")
        self.assertEqual(self.ledger(), withdrawn)
        self.save(dict(self.row, date="2025-11-27", time_utc=None), delta=5, family="summary")
        self.assertEqual(self.sql(f"SELECT status,match_date::text FROM {TABLE}").fetchall(),
                         [("finished", "2025-11-27")])

    def test_calendar_batch_plan_and_exact_mapping(self):
        games = [dict(self.row, id=f"m_{i:06d}", score_home=i % 5) for i in range(380)]
        batch = normalize_family("league_matches", {"matches": games}, collector_received_at=self.now)
        params = (Jsonb(fixture_results.observations(batch, family="league_matches")),)
        explain = "EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + fixture_results.UPSERT
        for expected in (380, 0):
            plan = self.sql(explain, params).fetchone()[0][0]["Plan"]
            self.assertEqual(plan["Tuples Inserted"], expected)
            self.assertEqual(plan["Temp Written Blocks"], 0)
            self.assertLessEqual(plan["Plans"][0]["Actual Rows"], 380)
        self.assertEqual(self.sql(f"""
            WITH expected AS (SELECT 'm_'||lpad(i::text,6,'0') match_key,(i%5)::smallint home_score
                              FROM generate_series(0,379) i),
                 actual AS (SELECT match_key,home_score FROM {TABLE} WHERE status='finished')
            (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)
        """).fetchall(), [])

    def test_schedule_only_updates_a_prior_result_and_moved_key_replaces_old_sides(self):
        future = dict(self.row, status="not_started", score_home=None, score_away=None)
        self.save(future)
        self.assertFalse(self.ledger())
        self.save(self.row, family="summary", delta=1)
        self.save(dict(self.row, away_team=dict(id="t_cccccc", name="Different FC")), delta=2)
        self.assertEqual(self.sql(f"SELECT away_key,away_name FROM {TABLE} WHERE status='finished'").fetchall(),
                         [("t_cccccc", "Different FC")])
        self.save(future, delta=3)
        self.assertEqual(self.sql(f"SELECT status FROM {TABLE}").fetchall(), [("withdrawn",)])

    def cli(self, selection, *responses, extra=()):
        log = io.StringIO()
        with patch.dict(os.environ, {"V2_DATABASE_URL": DSN, "PITCHAPI_API_KEY": "pk_test_private"}), \
                patch.object(worker.PitchClient, "fetch", side_effect=responses) as fetch, \
                patch.object(worker, "Worker", side_effect=AssertionError("normal worker ran")), \
                redirect_stdout(log), redirect_stderr(log):
            rc = worker.main([FLAG, selection, *extra])
        report = json.loads(log.getvalue())
        self.assertEqual(rc == 0, report["status"] == "ok")
        self.assertNotRegex(log.getvalue(), "pk_test|l_aaaaaa|l_bbbbbb|m_aaaaaa|t_aaaaaa|private|Home FC|postgresql")
        return rc, report, fetch

    def response(self, key=LEAGUE, label=LABEL, row=None):
        return PitchResult({"league": {"id": key, "season": label}, "matches": [self.row if row is None else row]},
                           collector_received_at=self.now)

    def test_one_shot_scoped_idempotent_and_private(self):
        for expected in (1, 0):
            rc, report, fetch = self.cli(LEAGUE, self.response())
            self.assertEqual(rc, 0, report)
            self.assertEqual((report["leagues"], report["finished"], report["written"]), (1, 1, expected))
            fetch.assert_called_once_with("/leagues/" + LEAGUE + "/matches", {"season": LABEL, "status": "all"})
        for table in ("core.matches", "core.teams", "ops.fetch_jobs", "ops.fetch_log", "ops.collection_progress"):
            self.assertEqual(self.sql(f"SELECT count(*) FROM {table}").fetchone()[0], 0)
        self.assertEqual(len(self.ledger()), 1)

    def test_one_shot_does_not_invent_response_season_or_trust_bad_native_label(self):
        wrong_year = dict(self.row, date="2022-10-10", time_utc=None)
        no_label = dict(self.row)
        del no_label["season"]
        missing = PitchResult({"league": LIGUE1, "matches": [no_label]}, collector_received_at=self.now)
        for result in (missing, self.response(row=wrong_year)):
            self.assertNotEqual(self.cli(LEAGUE, result)[0], 0)
            self.assertFalse(self.ledger())
        self.sql("UPDATE core.competition_seasons SET native_label='2025/2028'")
        rc, _, fetch = self.cli(LEAGUE)
        self.assertNotEqual(rc, 0)
        fetch.assert_not_called()

    def test_one_shot_refuses_unapproved_or_mismatched_selection_without_partial_write(self):
        for selection in ("", "all", "l_aaaaaa,l_aaaaaa", "l_2ApGa4", "l_bbbbbb",
                          ",".join(f"l_{i:06d}" for i in range(9))):
            rc, _, fetch = self.cli(selection)
            self.assertNotEqual(rc, 0)
            fetch.assert_not_called()
        rc, _, fetch = self.cli(LEAGUE, extra=("--migrate",))
        self.assertNotEqual(rc, 0)
        fetch.assert_not_called()
        self.store.save_references(normalize_family("league", dict(LIGUE1, id="l_bbbbbb", name="Other", season=LABEL)))
        for later in (self.response(), self.response("l_bbbbbb", "2024/2025"), self.response("l_bbbbbb"),
                      RuntimeError("private")):
            rc, _, fetch = self.cli("l_aaaaaa,l_bbbbbb", self.response(), later)
            self.assertNotEqual(rc, 0)
            self.assertEqual(fetch.call_count, 2)
            self.assertFalse(self.ledger())
        self.sql("UPDATE core.provider_ids SET is_current=false WHERE provider_key=%s", (LEAGUE,))
        rc, _, fetch = self.cli(LEAGUE)
        self.assertNotEqual(rc, 0)
        fetch.assert_not_called()
