"""C/E/F failure cases, using service logins against a disposable migrated PG18.

* Missing calendar dates (including empty days), reordered records, contaminated
  stints, fake player IDs, withdrawals, stale sources and revised fixtures fail closed.
* Publication and mirroring have separate clocks. A retry must recover either arm
  before closing, never reissue, infer from late evidence or invent a T60 grid.
* The two native tails have different meanings. Score the paired common support
  only, keep fallback references separate and exclude superseded fixtures.
* Compare prices only on jointly scored fixtures. Later closing prices,
  unissued forecasts and a T60 fallback must never enter a matched comparison.
* No exclusions or misses may vanish from the registered replay inventory.
* Measure real client statements, including inserts, under the serving login's
  work_mem. VEGA_CEF_EVIDENCE retains plans and the archived report for inspection.
"""

from contextlib import contextmanager
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import unittest
from unittest.mock import patch
from uuid import uuid4

import psycopg

from prerequisites import required
from template_base import fresh, is_disposable_local_dsn
from test_ml_matchnet_v51 import CliFixture, FIXTURE, HASH, WIRE, completed, xi
from test_ml_shadow_registry import ReleaseFixture, _gate, _GATES
from vega import migrate, ml_archive, ml_grid, ml_ledger as ledger, ml_observations as observations
from vega import ml_feature_prep as prep, ml_matchnet_v51 as mn, ml_registry, ml_scheduler, ml_settlement

DSN = os.getenv("VEGA_V2_AGG_TEST_DSN")
EVIDENCE = os.getenv("VEGA_CEF_EVIDENCE")
DAY = timedelta(days=1)
UTC = timezone.utc
CH, INC = mn.MATCHNET_V51_SYSTEM_ID, ledger.INCUMBENT_SYSTEM_ID
UNIVERSE = {"61": {"competition": FIXTURE["competition"], "universe": "men"}}
MODEL = dict(home=[.28, .31], away=[.05, .29], rho=-.08, elo_per_unit=1.5)
ROLES = ("release_admin", "observation_collector", "inference", "writer", "receipt_verifier", "evaluator")


class MeasuredCursor(psycopg.Cursor):
    """Run each distinct statement on its actual parameters, rolling back the probe."""
    plans = None

    def measure(self, query, params):
        if self.plans is None or not isinstance(query, str):
            return
        sql = " ".join(query.split())
        if not sql.startswith(("SELECT", "WITH", "INSERT")) or "advisory" in sql:
            return
        key = self.connection.info.user + " " + sql
        if key in self.plans and self.plans[key]["Plan"]["Actual Rows"]:
            return
        with self.connection.transaction(force_rollback=True), psycopg.Cursor(self.connection) as cursor:
            plan = cursor.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]
        self.plans[key] = plan
        nodes = [plan["Plan"]]
        for node in nodes:
            if node["Temp Written Blocks"] or node["Actual Rows"] * node["Actual Loops"] > 2048:
                raise AssertionError((sql, node))
            nodes.extend(node.get("Plans", []))

    def execute(self, query, params=None, **options):
        self.measure(query, params)
        return super().execute(query, params, **options)

    def executemany(self, query, params_seq, **options):
        rows = list(params_seq)
        if rows:
            self.measure(query, rows[0])
        return super().executemany(query, rows, **options)


@required(DSN, "requires VEGA_V2_AGG_TEST_DSN")
class RuntimeFixture(CliFixture, ReleaseFixture):
    @classmethod
    def setUpClass(cls):
        if not is_disposable_local_dsn(DSN, exact=("vega_v2_agg_test",)):
            raise RuntimeError("local disposable agg DB required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.addClassCleanup(cls.db.execute, "DROP SCHEMA IF EXISTS ml_shadow,api,ops,agg,core CASCADE")
        names = ["vega_v2_ml_" + r for r in ROLES]
        if cls.db.execute("SELECT 1 FROM pg_roles WHERE rolname=ANY(%s)", (names,)).fetchone():
            raise RuntimeError("Use an isolated cluster with no existing ML logins")
        cls.passwords = {f"V2_ML_{r.upper()}_PASSWORD": uuid4().hex for r in ROLES}
        for name in names:
            cls.addClassCleanup(cls.db.execute, f"DROP ROLE IF EXISTS {name}")
        migrate.ensure_logins(cls.db, cls.passwords)
        cls.secret = os.urandom(32)
        cls.db.execute("INSERT INTO ml_shadow.receipt_keys(key_id,secret) VALUES ('cef',%s)", (cls.secret,))
        cls.db.execute("""
            INSERT INTO core.seasons(id,label) VALUES (2026,'2026/2027');
            INSERT INTO core.competitions(id,name) VALUES (61,'CEF');
            INSERT INTO core.competition_seasons(id,competition_id,season_id) VALUES (91,61,2026);
            INSERT INTO core.teams(id,name) VALUES (101,'Home'), (102,'Away');
            INSERT INTO core.players(id,name) SELECT p,'player'||p FROM generate_series(10100,10210) p;
            INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at)
            SELECT 'player','opta',side||lpad(i::text,23,'0'),base+i,now()-interval '30 days'
            FROM (VALUES ('h',10100),('a',10200)) sides(side,base) CROSS JOIN generate_series(0,10) i
        """)

    def setUp(self):
        super().setUp()
        self.assertEqual(self.db.info.server_version // 10000, 18)
        # Each experiment discovers fixtures independently from the whole calendar.
        self.db.execute("""TRUNCATE ml_shadow.fixture_schedule_revisions, ml_shadow.lineup_observations,
            ml_shadow.model_releases, ml_shadow.input_snapshots, ml_shadow.match_outcomes,
            ml_shadow.forecast_benchmark_odds, ml_shadow.forecast_benchmark_predictions CASCADE""")
        for role in ROLES:
            name = "vega_v2_ml_" + role
            c = self.enterContext(self.connect(role))
            self.assertEqual(c.execute("SELECT current_user,session_user").fetchone(), (name, name))
            setattr(self, role, c)
        self.directory = self.directory.resolve()
        self.archive = ml_archive.LocalReceiptArchive(self.directory / "objects", key_id="cef", secret=self.secret)
        self.native = self.directory / "native"
        self.root = self.directory / "sources"
        self.start = self.now()
        self.exp, self.rid = uuid4(), uuid4()
        self.adapter = self.make_adapter()
        # The fast protocol double runs at the PG host's date, even outside H1.
        self.enterContext(patch("vega.ml_matchnet_inputs.SHADOW_START", self.start.date() - 3*DAY))
        self.enterContext(patch("vega.ml_matchnet_inputs.SHADOW_END", self.start.date() + 100*DAY))
        manifest = mn.build_matchnet_v51_release_manifest(self.verified, release_id=self.rid)
        self.enterContext(patch("vega.ml_matchnet_bundle.MATCHNET_V51_REGISTRY_SHA256", manifest.manifest_sha256.hex()))
        gates = [_gate(g, scope="prospective_shadow", evaluated_at=self.now()) for g in _GATES]
        mn.admit_matchnet_v51_release(self.release_admin, self.verified, release_id=self.rid, gate_results=gates)
        self.put("universe", UNIVERSE)
        self.put("forecast-v4", MODEL)
        fields = dict(program=INC, artifact_sha256=HASH(MODEL).hex())
        payload = dict(self.manifest.manifest_payload, **fields)
        inc = replace(self.manifest, **fields, manifest_payload=payload, manifest_sha256=HASH(payload),
                      scientific_status="prospective_active", permitted_uses=("prospective_shadow",))
        self.inc = inc.release_id
        ml_registry.admit_release(self.release_admin, inc, expected_manifest_sha256=inc.manifest_sha256,
                                  bundle_path=self.root / "forecast-v4.json", artifact_paths=self.paths, gate_results=gates)
        ledger.register_experiment(
            self.release_admin, experiment_id=self.exp, eligible_universe_sha256=HASH(UNIVERSE),
            protocol_sha256=HASH(["H1"]), eligibility_rule_sha256=HASH(["rule"]),
            challenger_release_id=self.rid, incumbent_release_id=self.inc,
            first_eligible_kickoff=self.start - 40*DAY, last_eligible_kickoff_exclusive=self.start + 100*DAY,
            issuance_tolerance=timedelta(minutes=5))
        self.sources = prep.Sources(self.root)
        self.kw = dict(experiment_id=self.exp, sources=self.sources, archive=self.archive,
                       adapter=self.adapter, ledger=self.native, batch_size=2, connect=self.connect)

    def connect(self, role):
        return psycopg.connect(DSN, user="vega_v2_ml_" + role, autocommit=True, cursor_factory=MeasuredCursor,
                               password=self.passwords[f"V2_ML_{role.upper()}_PASSWORD"])

    def now(self):
        return self.db.execute("SELECT clock_timestamp()").fetchone()[0].astimezone(UTC)

    def put(self, key, data):
        path = self.root / (key + ".json")
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(WIRE(data))

    def calendar(self, through, *, snapshot=None, rows=None, omit=None):
        rows = [completed("game-z"), completed("game-a")] if rows is None else rows
        first = date(2026, 12, 8)
        days = {(first + i*DAY).isoformat(): [] for i in range((through-first).days + 1)}
        days["2026-12-09"] = ["game-z", "game-a"]
        if omit:
            del days[omit]
        if snapshot is not None:
            self.put(f"public/{through}", snapshot)
        manifest = dict(days=days, available_at=self.start.isoformat(), history_content_sha256=HASH(rows).hex(),
                        public_snapshot_sha256=HASH(snapshot).hex() if snapshot else None)
        self.put(f"calendar/{through}", manifest)
        self.put(f"pins/{through}", HASH(manifest).hex())
        self.put(f"history/{through}", rows)

    def schedule(self, mid, ko, status="not_started"):
        rev = observations.record_schedule_revision(
            self.observation_collector, season_id=2026, match_id=mid, competition_season_id=91,
            source="opta", status=status, match_date=(ko or self.start).date(), scheduled_kickoff_at=ko,
            home_team_id=101, away_team_id=102, observed_at=self.now())
        if ko:
            name = f"2026-{mid}-{rev['schedule_revision']}"
            meta = dict(available_at=self.start.isoformat(), schedule_sha256=rev["schedule_hash"].hex())
            self.put("fixtures/" + name, dict(meta, opta_match_id=f"m{mid:023d}", is_neutral=False,
                                             teams={"101": FIXTURE["home_team_id"], "102": FIXTURE["away_team_id"]}))
            for h, lag in (("J2", 3), ("T60", 1)):
                state = dict(meta, home_elo=1560., away_elo=1510., home_scale=1.24, away_scale=.87)
                if h == "T60":
                    state.update(player_rates={str(p): 2. for p in range(10100, 10211)},
                                 home_usual_sum=20., away_usual_sum=18.)
                self.put(f"v4/{name}-{h}", state)
                if ko.date() - lag*DAY <= self.start.date():
                    self.calendar(ko.date() - lag*DAY)
        return rev

    def observe(self, mid, status="confirmed", **change):
        for team, side in ((101, "home"), (102, "away")):
            ids = list(range(team*100, team*100+11))
            at = self.now()
            args = dict(season_id=2026, match_id=mid, team_id=team, source="opta", side=side,
                        confirmation_status=status, starter_ids=ids, bench_ids=[], provider_published_at=at,
                        collector_received_at=at, source_player_ids={p: xi(side[0])[i][0] for i, p in enumerate(ids)},
                        positions={p: dict(team_id=team, side=side, position_id=11 if i == 0 else 34, is_goalkeeper=i == 0)
                                   for i, p in enumerate(ids)})
            observations.record_lineup_observation(self.observation_collector, **(args | change))

    def tick(self):
        return ml_scheduler.run_once(self.inference, self.writer, self.receipt_verifier, **self.kw)

    def opportunity(self, mid, horizon):
        return self.writer.execute("""SELECT opportunity_id FROM ml_shadow.forecast_opportunities
            WHERE experiment_id=%s AND match_id=%s AND horizon=%s ORDER BY schedule_revision DESC LIMIT 1""",
            (self.exp, mid, horizon)).fetchone()[0]

    def rows(self, table, columns):
        return self.db.execute(f"""SELECT {columns} FROM ml_shadow.{table}
            JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
            WHERE o.experiment_id=%s ORDER BY 1,2""", (self.exp,)).fetchall()

    @contextmanager
    def measured(self):
        plans = {}
        with patch.object(MeasuredCursor, "plans", plans):
            yield
        for token in ("fixture_schedule_revisions", "input_players", "forecast_attempts", "admit_forecast_issue",
                      "forecast_receipt_mirrors", "forecast_benchmark_odds", "forecast_benchmark_predictions",
                      "forecast_evaluations", "match_outcomes"):
            self.assertTrue(any(token in sql for sql in plans), token)
        if EVIDENCE:
            dest = Path(EVIDENCE)
            dest.mkdir(exist_ok=True, parents=True)
            (dest / "plans.json").write_text(json.dumps(plans, indent=2))


class Runtime(RuntimeFixture):
    def test_feature_evidence_and_login_boundaries(self):
        mid = 8111
        ko = self.start + timedelta(hours=49)
        self.schedule(mid, ko)
        self.observe(mid)
        self.assertEqual(self.tick()["registered"], 2)
        oid = self.opportunity(mid, "J2")

        def prepare():
            return prep.prepare(self.inference, oid, sources=self.sources)

        got = prepare()
        self.assertEqual(got.payload["fixture"], FIXTURE)
        self.assertFalse({"h_starters", "a_starters", "xi_published", "incumbent"} & got.payload.keys())
        self.assertEqual(got.provenance["injury_feed_through"], "2026-09-15")
        self.assertEqual([r["match"]["match_id"] for r in got.payload["completed"]], ["game-z", "game-a"])
        for bad in (self.writer, self.evaluator, self.db):
            with self.assertRaises(PermissionError):
                prep.prepare(bad, oid, sources=self.sources)
        with self.assertRaises(PermissionError):
            ml_settlement.run(self.writer, experiment_id=self.exp, archive=self.archive)
        for conn in (self.writer, self.inference):
            for name in ("core.match_odds", "ml_shadow.match_outcomes", "ml_shadow.forecast_evaluations",
                         "ml_shadow.forecast_benchmark_odds", "ml_shadow.forecast_benchmark_predictions"):
                with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                    conn.execute(f"SELECT * FROM {name} LIMIT 0")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.evaluator.execute("INSERT INTO ml_shadow.forecast_issues DEFAULT VALUES")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.writer.execute("SELECT key_id FROM ml_shadow.forecast_receipt_mirrors")
        through = ko.date() - 3*DAY
        # Edit the export alone. The calendar and its independent pin stay unchanged.
        self.assertEqual(got.provenance["history_content_sha256"], HASH(got.payload["completed"]).hex())
        got.payload["completed"][0]["stint_xg_clean"][0][0] += 0.5
        self.put(f"history/{through}", got.payload["completed"])
        with self.assertRaisesRegex(prep.Unavailable, "INCOMPLETE_HISTORY.*history content"):
            prepare()
        self.calendar(through, omit="2026-12-08")
        with self.assertRaisesRegex(prep.Unavailable, "INCOMPLETE_HISTORY"):
            prepare()
        self.calendar(through)
        self.put(f"pins/{through}", "0"*64)
        with self.assertRaises(prep.Unavailable):
            prepare()
        for key in ("market_average_home", "handicap", "odds", "pannadata", "target_goals"):
            bad = completed("game-z")
            bad["match"]["stints"][0][key] = 1
            self.calendar(through, rows=[bad, completed("game-a")])
            with self.assertRaises(prep.Unavailable):
                prepare()
        for rows in ([completed("game-a"), completed("game-z")], [completed("game-z")],
                     [dict(completed("game-z"), stint_xg_clean=[]), completed("game-a")],
                     [dict(completed("game-z"), available_at=ko.isoformat()), completed("game-a")]):
            self.calendar(through, rows=rows)
            with self.assertRaises(prep.Unavailable):
                prepare()
        snap = dict(available_at=self.start.isoformat(), bundle=dict(
            injury_feed_through=through.isoformat(), tm_payload_by_id={"42": dict(valuations=[], injuries=[], transfers=[])},
            links_by_cutoff={through.isoformat(): {xi("h")[0][0]: 42}},
            club_tokens_by_tid={FIXTURE["home_team_id"]: ["home"], FIXTURE["away_team_id"]: ["away"]}))
        self.calendar(through, snapshot=snap)
        self.assertEqual(prepare().provenance["public_snapshot"], "refreshed")
        snap["bundle"]["injury_feed_through"] = (through-DAY).isoformat()
        self.calendar(through, snapshot=snap)
        with self.assertRaises(prep.Unavailable):
            prepare()
        self.schedule(mid, None)
        with self.assertRaisesRegex(prep.Unavailable, "SCHEDULE"):
            prepare()
        self.tick()
        self.assertIn(("non_exact_kickoff_excluded", "J2"), self.rows("forecast_opportunity_events", "event_type,horizon"))
        self.put("universe", {"61": {"competition": "changed", "universe": "men"}})
        with self.assertRaises(ValueError):
            self.tick()

    def test_schedule_changes_and_invalid_latest_xi(self):
        ko = self.start + timedelta(hours=4)
        self.schedule(8112, ko)
        self.schedule(8113, ko)
        self.schedule(8114, None)
        first = self.tick()
        self.assertEqual(first["registered"], 4)
        self.schedule(8112, ko+DAY, "postponed")
        self.schedule(8113, ko, "canceled")
        self.tick()
        self.schedule(8112, ko+2*DAY)
        self.tick()
        self.tick()
        ev = self.rows("forecast_opportunity_events", "event_type,o.match_id")
        self.assertEqual(ev.count(("cancelled", 8113)), 2)
        self.assertEqual(ev.count(("postponed", 8112)), 2)
        self.assertEqual(ev.count(("registered", 8112)), 4)
        mid = 8115
        self.schedule(mid, ko)
        self.tick()
        oid = self.opportunity(mid, "T60")
        self.observe(mid)
        for kwargs in (dict(status="withdrawn"), dict(provider_published_at=None),
                       dict(provider_published_at=ko), dict(source="pitchapi"),
                       dict(source_player_ids={p: str(p) for p in range(10100,10111)}),
                       dict(positions={p: dict(team_id=101, side="home", position_id=34, is_goalkeeper=False)
                                       for p in range(10100, 10111)})):
            self.observe(mid, **kwargs)
            with self.assertRaisesRegex(prep.Unavailable, "MISSING_CONFIRMED_XI"):
                prep.prepare(self.inference, oid, sources=self.sources)

    def test_late_publication_and_incomplete_history_are_misses(self):
        ko = self.start + timedelta(hours=48, minutes=2)
        self.schedule(8116, ko)
        self.late = True
        self.tick()
        self.assertEqual(self.calls.count("issue"), 1)
        self.assertEqual(self.rows("forecast_issues", "system_id,grid_rows"), [(INC, 11)])
        self.schedule(8117, ko)
        self.calendar(ko.date()-3*DAY, rows=[])
        self.tick()
        with patch.object(ml_scheduler, "_now", return_value=ko-2*DAY+timedelta(seconds=1)):
            self.tick()
            self.tick()
        misses = self.rows("forecast_opportunity_events", "reason_code,system_id")
        self.assertEqual(misses.count(("DEADLINE_EXCEEDED", CH)), 1)
        for s in (INC, CH):
            self.assertEqual(misses.count(("INCOMPLETE_HISTORY", s)), 1)
        self.assertEqual(self.calls.count("issue"), 1)

    def test_mirror_outage_both_horizons_settlement_and_daily_proof(self):
        # A large out-of-scope archive must not turn a single fixture probe
        # into a full scan, or a full-history sort with temporary writes.
        self.db.execute("""INSERT INTO ml_shadow.fixture_schedule_revisions
            (season_id,match_id,schedule_revision,source,status,scheduled_kickoff_at,kickoff_precision,
             schedule_hash,observed_at) SELECT 2024,2000000+i,1,'opta','finished',
             '2024-01-01'::timestamptz+i*interval '8 minutes','exact',sha256(int4send(i)),now()
             FROM generate_series(1,30000) i""")
        self.db.execute("ANALYZE ml_shadow.fixture_schedule_revisions")
        with self.measured():
            self.cycle()

    def test_interrupted_native_publication_replays_before_miss_or_seal(self):
        # The runner has already published, but upload of the Sport receipt
        # fails. Recover using the precommitted snapshot and the original
        # native ledger, even after the window and a later source refresh.
        ko = self.start + timedelta(hours=48, minutes=2)
        self.schedule(8130, ko)
        put = self.archive.put

        def disconnected(key, data):
            if key.endswith("/matchnet_v51.json"):
                raise ConnectionError
            return put(key, data)

        with patch.object(self.archive, "put", side_effect=disconnected):
            first = self.tick()
        self.assertTrue(first["errors"])
        self.assertEqual(self.calls.count("issue"), 1)
        record = json.loads(next((self.native/"records").glob("*.json")).read_bytes())["record"]
        with patch.object(ml_scheduler, "_now", return_value=ko):
            with self.assertRaisesRegex(ValueError, "unresolved"):
                ml_scheduler.export_daily_digest(self.evaluator, self.archive, self.start.date())
        self.calendar(ko.date()-3*DAY, rows=[])
        plans = {}
        with (patch.object(ml_scheduler, "_now", return_value=ko-timedelta(hours=46)),
              patch.object(MeasuredCursor, "plans", plans)):
            result = self.tick()
            self.tick()
        self.assertTrue(any("s.created_at<=" in sql for sql in plans))
        if EVIDENCE:
            dest = Path(EVIDENCE)
            dest.mkdir(exist_ok=True, parents=True)
            (dest / "recovery-plans.json").write_text(json.dumps(plans, indent=2))
        self.assertEqual(result["reconciled"], 1)
        self.assertEqual(self.calls.count("issue"), 1)
        self.assertIn((CH, datetime.fromisoformat(record["issued"])), self.rows("forecast_issues","system_id,issued_at"))
        with patch.object(ml_scheduler, "_now", return_value=ko):
            sealed = ml_scheduler.export_daily_digest(self.evaluator, self.archive, self.start.date())
        self.assertEqual(sealed["issue_count"], 2)

    def test_incumbent_drift_and_reschedule_after_challenger_publication(self):
        # A corrupt incumbent artifact cannot claim the registered release
        # or suppress independent challenger issuance. A replacement must
        # never create another canonical J2 after either arm was published.
        ko = self.start + timedelta(hours=48, minutes=2)
        self.schedule(8131, ko)
        self.put("forecast-v4", dict(MODEL, rho=.5))
        first = self.tick()
        self.assertEqual(first["published"], 1)
        self.assertEqual(first["errors"][0]["reason"], "INVALID_INCUMBENT_INPUT")
        self.assertEqual(self.rows("forecast_issues", "system_id,grid_rows"), [(CH, 17)])
        self.put("forecast-v4", MODEL)
        self.schedule(8131, ko + timedelta(minutes=1))
        self.tick()
        self.tick()
        self.assertEqual(self.rows("forecast_issues", "system_id,grid_rows"), [(CH, 17)])
        self.assertEqual(self.calls.count("issue"), 1)
        self.assertEqual(self.rows("forecast_opportunity_events", "event_type,o.horizon")
                         .count(("superseded_schedule", "J2")), 1)

    def cycle(self):
        mid = 8120
        ko = self.start + timedelta(hours=48, minutes=2)
        ko2 = self.start + timedelta(minutes=62)
        self.schedule(mid, ko)
        self.schedule(mid+1, ko2)
        self.observe(mid+1)
        self.schedule(mid+2, ko+2*DAY)
        # One fixture is registered well ahead of both windows. The others
        # exercise real DB admission now, with the two live windows 47h apart.
        with patch.object(ledger, "reconcile_archived_receipt_to_ledger", side_effect=ConnectionError):
            health = self.tick()
        self.assertEqual(health["registered"], 6)
        self.assertEqual(health["mirror_pending"], 4)
        self.assertFalse(self.rows("forecast_issues", "issue_id,grid_rows"))
        self.assertEqual(self.calls.count("issue"), 2)
        self.schedule(mid+2, ko+2*DAY, "postponed")
        original = {}
        for path in (self.archive.root / "receipts").rglob("*.json"):
            rec = json.loads(path.read_bytes())["record"]
            original[(rec["fixture"], rec["candidate"]["system_id"])] = datetime.fromisoformat(rec["issued_at"])
        self.assertEqual(len(original), 4)
        self.assertFalse(any("incumbent" in json.loads(p.read_bytes()) for p in (self.native/"inputs").glob("*.json")))
        # Advance only polling, never publication or the database timestamps.
        with patch.object(ml_scheduler, "_now", return_value=self.start+timedelta(minutes=6)):
            health = self.tick()
        self.assertEqual((health["reconciled"], health["mirror_pending"]), (4, 0))
        self.assertGreaterEqual(health["max_mirror_lag_seconds"], 0)
        self.assertEqual(self.calls.count("issue"), 2)
        issues = self.rows("forecast_issues", """o.match_id,system_id,issue_id,grid_rows,grid_payload,issued_at,
                           latest_available_at,forecast_issues.xmin""")
        self.assertEqual(len(issues), 4)
        self.assertEqual(len(set((r[0],r[6]) for r in issues)), 2)
        replays = {"J2": [], "T60": []}
        for match, system, iid, size, grid, stamp, *_ in issues:
            self.assertEqual(size, 17 if system == CH else 11)
            self.assertEqual(len(grid), size*size*8)
            self.assertEqual(stamp, original[(f"2026-{match}", system)])
            if system == INC:
                native = ml_grid.decode_score_grid(grid, rows=11, cols=11)
                with self.assertRaises(ml_grid.GridValidationError):
                    ml_grid.collapse_grid_to_support(native, max_goals=16)
                recomputed = ledger.compute_frozen_forecast_v4_grid(
                    model=MODEL, home_elo=1560, away_elo=1510, home_scale=1.24, away_scale=.87,
                    lineup_home_delta_elo=0 if match == mid else 3, lineup_away_delta_elo=0 if match == mid else 6)
                self.assertEqual(native, recomputed)
                replay = ledger.verify_deterministic_replay(self.evaluator, issue_id=iid,
                                                           replayed_grid=recomputed, archive=self.archive, tol=0.)
            else:
                replay = mn.replay_and_verify_matchnet_issue(self.evaluator, adapter=self.adapter,
                                                            archive=self.archive, issue_id=iid)
                self.assertEqual((replay["cells"], replay["max_abs_diff"]), (289, 0.))
            replays["J2" if match == mid else "T60"].append(dict(replay, issue_id=str(iid)))
        with patch.object(ml_scheduler, "_now", return_value=ko-timedelta(minutes=59)):
            with patch.object(self.archive, "read", side_effect=ConnectionError):
                self.assertTrue(self.tick()["errors"])
            self.assertNotIn(("MISSING_CONFIRMED_XI", CH), self.rows("forecast_opportunity_events", "reason_code,system_id"))
            result = self.tick()
            self.tick()
        self.assertEqual(result["systems"][CH]["operational_fallback"], 1)
        self.assertEqual(result["systems"][CH]["confirmed_xi_t60"], 1)
        self.assertEqual(result["systems"][CH]["issued"], 2)
        self.assertEqual(result["systems"][CH]["missed_by_reason"]["MISSING_CONFIRMED_XI"], 1)
        self.assertEqual(result["systems"][CH]["miss_rates"]["MISSING_CONFIRMED_XI"], .25)
        self.assertEqual({row["issue_id"] for row in result["fallbacks"]}, {str(r[2]) for r in issues if r[0] == mid})
        self.assertEqual(self.calls.count("issue"), 2)
        self.assertEqual(self.rows("forecast_issues", """o.match_id,system_id,issue_id,grid_rows,grid_payload,issued_at,
                         latest_available_at,forecast_issues.xmin"""), issues)
        self.assertEqual(len([r for r in self.rows("forecast_opportunity_events","event_type,o.match_id")
                              if r[0] == "closed"]), 4)
        self.seed_second_block(mid)
        later = ko + 5*DAY
        fixtures = [(mid, ko), (mid+1, ko2), (mid+10, ko-21*DAY)]
        evidence = {"outcomes": [dict(season_id=2026, match_id=m, status="finished", regulation_complete=True,
                                      home_goals_90=12, away_goals_90=1, source="regulation",
                                      observed_at=(k+timedelta(hours=2)).isoformat()) for m,k in fixtures],
                    "odds": [dict(season_id=2026, match_id=mid, bookmaker="independent", horizon="J2",
                                  captured_at=(ko-3*DAY).isoformat(), odds_home=2., odds_draw=3., odds_away=4.)],
                    "predictions": [dict(season_id=2026, match_id=mid, provider="external", horizon="J2",
                                         captured_at=(ko-3*DAY).isoformat(), p_home=.35, p_draw=.25, p_away=.4)]}
        for m, k, horizon, offset in ((mid, ko, "J2", 1), (mid, ko, "T60", 3), (mid+1, ko2, "T60", 3)):
            evidence["odds"].append(dict(season_id=2026, match_id=m, bookmaker="independent", horizon=horizon,
                                         captured_at=(k-offset*DAY).isoformat(), odds_home=4., odds_draw=3., odds_away=2.))
        # A later closing reference is never an issue-time feature. A snapshot
        # at kickoff is already too late even when tagged as a closing price.
        for m, k in fixtures[:2]:
            for offset, home in ((-5, 2.), (-1, 4.), (0, 9.)):
                evidence["odds"].append(dict(season_id=2026, match_id=m, bookmaker="independent", horizon="closing",
                                             captured_at=(k+timedelta(minutes=offset)).isoformat(),
                                             odds_home=home, odds_draw=3., odds_away=2.))
        # Settle the mature control with the real evaluator clock before advancing
        # to the synthetic post-match prefix for the two live fixtures.
        current = ml_settlement.run(self.evaluator, experiment_id=self.exp, archive=self.archive,
                                    evidence={"outcomes": evidence["outcomes"][-1:]}, batch_size=1)
        paired = json.loads(self.archive.read(current["archive_key"]))["horizons"]["J2"]["paired"]
        self.assertEqual(paired["systems"], [CH, INC])
        self.assertEqual(paired["jointly_evaluated"], 1)
        with patch.object(ml_settlement, "_now", return_value=later):
            def settle():
                return ml_settlement.run(self.evaluator, experiment_id=self.exp, archive=self.archive,
                                         evidence=evidence, batch_size=1, digest_date=self.start.date())
            report = settle()
            versions = self.db.execute("SELECT evaluation_id,xmin FROM ml_shadow.forecast_evaluations ORDER BY 1").fetchall()
            self.assertEqual(report, settle())
            self.assertEqual(versions, self.db.execute(
                "SELECT evaluation_id,xmin FROM ml_shadow.forecast_evaluations ORDER BY 1").fetchall())
        self.assertEqual(len(versions), 6)
        proof = ml_archive.verify_daily_digest(self.archive, self.start.date())
        self.assertEqual(proof["issue_count"], 4)
        self.assertEqual(report["daily_digest"]["digest_sha256"], proof["digest_sha256"])
        self.assertTrue(report["archive_key"].startswith("replay-results/"))
        data = json.loads(self.archive.read(report["archive_key"]))
        self.assertEqual(HASH(data).hex(), report["sha256"])
        self.assertEqual(data["common_support_version"], "common_0_10_plus_v1")
        j2, t60 = (data["horizons"][h] for h in ("J2", "T60"))
        for horizon in (j2,t60):
            entries=horizon["inventory"]
            self.assertEqual(len(entries),len({e["opportunity_id"] for e in entries}))
            for system in (CH,INC):
                counts=horizon["denominators"][system]
                self.assertEqual(len(entries),counts["eligible"]+counts["postponed"]+counts["cancelled"])
                self.assertEqual(sum(row["arms"][system]["eligible"] for row in entries),counts["eligible"])
                self.assertEqual(sum(row["paired"] for row in entries),counts["paired_common_cases"])
                for row in entries:
                    # Re-issued UUIDs must still identify the real fixture across trials.
                    self.assertEqual(row["season_id"], 2026)
                    self.assertIs(type(row["match_id"]), int)
                    self.assertTrue(row["competition"])
                    arm=row["arms"][system]
                    if arm["issue_id"]:
                        self.assertLessEqual(arm["available_at"],arm["issued_at"])
                        self.assertLessEqual(arm["issued_at"],row["deadline"])
                        self.assertEqual(len(arm["record_sha256"]),64)
                    else:
                        self.assertTrue(arm["reason"])
        for system in (CH, INC):
            self.assertEqual(t60["cohorts"][system]["confirmed_xi_t60"]["n"], 1)
            self.assertEqual(t60["cohorts"][system]["operational_fallback"]["n"], 1)
            self.assertEqual(t60["cohorts"][system]["missed"], 1)
            self.assertEqual(t60["cohorts"][system]["paired_common"]["n"], 1)
            self.assertEqual(j2["cohorts"][system]["postponed_superseded"], 1)
            self.assertEqual(j2["cohorts"][system]["all_issued"]["n"], 2)
        self.assertAlmostEqual(j2["benchmarks"]["odds"]["independent"]["ll_1x2"], -math.log(6/13))
        self.assertAlmostEqual(j2["benchmarks"]["predictions"]["external"]["ll_1x2"], -math.log(.35))
        for system in (CH, INC):
            for horizon in (j2,t60):
                close = horizon["benchmarks"]["closing"]["independent"]["paired"][system]
                self.assertEqual(close["n"], 1)
                self.assertAlmostEqual(close["market"]["ll_1x2"], -math.log(3/13))
            matched = j2["benchmarks"]["odds"]["independent"]["paired"][system]
            self.assertEqual(matched["n"], 1)
            self.assertAlmostEqual(matched["market"]["ll_1x2"], -math.log(6/13))
            self.assertAlmostEqual(matched["model"]["ll_1x2"] - matched["market"]["ll_1x2"],
                                   matched["delta_ll_1x2"]["b14d"]["mean_delta"], places=5)
            self.assertIsNone(matched["delta_ll_1x2"]["b7d"]["ci_high"])
            self.assertEqual(t60["benchmarks"]["odds"]["independent"]["n"], 2)
            self.assertEqual(t60["benchmarks"]["odds"]["independent"]["paired"][system]["n"], 1)
        for metric in ("ll_score_common_11", "ll_1x2", "ll_ou25", "ll_btts", "brier_1x2"):
            for name in ("b14d","b7d"):
                interval = j2["paired"][metric][name]
                self.assertEqual((interval["n"], interval["n_blocks"], interval["boot_available"]), (2,2,True))
                self.assertIsNotNone(interval["ci_low"])
        self.assertNotIn("ll_score_native", j2["paired"])
        native = j2["cohorts"][CH]["all_issued"]
        self.assertGreater(native["ll_score_native"], native["ll_score_common_11"])
        self.assertIsNotNone(native["top_label_ece_10"])
        if EVIDENCE:
            (Path(EVIDENCE) / "replays.json").write_bytes(WIRE(dict(experiment_id=str(self.exp), replays=replays)))
            (Path(EVIDENCE) / "settlement.json").write_bytes(WIRE(data))
            (Path(EVIDENCE) / "health.json").write_bytes(WIRE(result))

    def seed_second_block(self, mid):
        # Owner-only retrospective control with explicit, nonzero 10+ tail.
        # Neither service writes issues directly. The original two live pairs
        # and their archive receipts are never edited.
        seed = self.opportunity(mid, "J2")
        other = self.db.execute("""INSERT INTO ml_shadow.forecast_opportunities
            (opportunity_id,experiment_id,season_id,match_id,competition_id,universe,schedule_revision,
             scheduled_kickoff_at,horizon,target_issue_at,window_open_at,eligibility_rule_sha256,schedule_snapshot_sha256)
            SELECT gen_random_uuid(),experiment_id,season_id,match_id+10,competition_id,universe,1,
                scheduled_kickoff_at-interval '21 days',horizon,target_issue_at-interval '21 days',
                window_open_at-interval '21 days',eligibility_rule_sha256,schedule_snapshot_sha256
            FROM ml_shadow.forecast_opportunities WHERE opportunity_id=%s RETURNING opportunity_id""",(seed,)).fetchone()[0]
        grid = [[0.]*17 for _ in range(17)]
        grid[12][1], grid[10][1] = .25, .75
        raw, digest, _ = ml_grid.encode_score_grid(grid)
        self.db.execute("""INSERT INTO ml_shadow.forecast_issues
            SELECT f.* FROM ml_shadow.forecast_issues i CROSS JOIN LATERAL jsonb_populate_record(i,
               jsonb_build_object('issue_id',gen_random_uuid(),'opportunity_id',%s::uuid,
                    'idempotency_key',gen_random_uuid(),'issued_at',i.issued_at-interval '21 days',
                    'recorded_at',i.recorded_at-interval '21 days','computed_at',i.computed_at-interval '21 days',
                    'latest_observation_at',i.latest_observation_at-interval '21 days',
                    'latest_available_at',i.latest_available_at-interval '21 days') ||
               CASE WHEN i.system_id=%s THEN jsonb_build_object('grid_payload',%s::bytea,'grid_sha256',%s::bytea,
                    'p_home',1,'p_draw',0,'p_away',0,'p_over_25',1,'p_btts',1,'expected_home_goals',10.5,
                    'expected_away_goals',1) ELSE '{}'::jsonb END) f WHERE i.opportunity_id=%s""",
            (other, CH, raw, digest, seed))
