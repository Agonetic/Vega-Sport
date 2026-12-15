"""PG 18 admission and settlement failures for the prospective forecast ledger.

* A writer could forge the experiment, issue clock, schedule, system, grid or source.
  Exercise the real registry, frozen half-open window, inclusive deadlines and stale evidence.
* A miss, withdrawal or schedule revision can race an issuer. Retries must never change
  an accepted record or allow a second primary under another opportunity or system alias.
* A client cannot know the authoritative issue time when preparing its prediction.
  Reproduce the final record digest under a different session and reject forged clocks.
* A settlement could cross fixtures, include a supplemental forecast or expose odds.
  Exercise the group roles, immutable tables and the archive/digest plans at 4 MB work_mem.
* Valid grid bytes can still have another system's support. Exercise the table and
  composite entry point independently. Identical XI timestamps can hide a new revision.
* A signed receipt can be authentic yet contradict the other arm by a microsecond
  or a single lineup digest. An uncommitted partner or a grandparent decision must
  be visible after waiting. Check both admissions with real concurrent sessions.
* Eleven entries can include unmapped players, shared bench slots or PitchAPI data.
  Supply the correct observation IDs and digest even for these invalid squads.
* Unique, well-formed keys can be swapped, unknown, expired, or only become
  valid after the sheet was published. Use independent dated evidence and
  sign each bad first admission. Neither an issue nor a mirror may survive.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from dataclasses import replace
from datetime import timedelta, timezone
import hashlib
import hmac
from itertools import count
import json
import os
from pathlib import Path
import struct
import sys
import time
import unittest
from urllib.parse import urlparse
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from test_ml_shadow_registry import ReleaseFixture, _gate, _GATES  # noqa: E402
from vega import ml_ledger, ml_registry  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
ADMIN = "vega_ml_release_admin"
WRITER = "vega_ml_writer"
COLLECTOR = "vega_ml_observation_collector"
INFERENCE = "vega_ml_inference"
EVALUATOR = "vega_ml_evaluator"
VERIFIER = "vega_ml_receipt_verifier"
CHALLENGER = "matchnet_v51"
INCUMBENT = "incumbent_forecast_v4"
OPERATIONS = ("forecast_opportunities", "forecast_attempts", "forecast_opportunity_events")
LEDGER = (*OPERATIONS, "forecast_experiments", "forecast_issues")
SETTLEMENT = ("match_outcomes", "forecast_benchmark_odds", "forecast_benchmark_predictions", "forecast_evaluations")
MATCH_TABLES = ("forecast_opportunities", "forecast_issues", *SETTLEMENT[:3])
OFFSETS = {"J2": timedelta(hours=48), "T60": timedelta(minutes=60)}
TOLERANCE = timedelta(minutes=2)
RULE = b"r" * 32
EVIDENCE = b"e" * 32
ONE_SECOND = timedelta(seconds=1)
MATCH_IDS = count(800000)
ADMIT = """SELECT issue_id, issued_at, recorded_at, is_canonical_primary
           FROM ml_shadow.admit_forecast_issue(jsonb_populate_record(NULL::ml_shadow.forecast_issues,%s::jsonb))"""


def encode(row):
    return json.dumps(row, default=lambda v: "\\x" + v.hex() if isinstance(v, bytes) else str(v))


def grid(n, *, home=0.5, draw=0.3, away=0.2):
    # Asymmetric so swapped axes, OU2.5, BTTS and both expected-goal totals are observable.
    cells = [0.] * n**2
    cells[2*n + 1], cells[0], cells[1] = home, draw, away
    payload = struct.pack(f"<{n*n}d", *cells)
    return dict(grid_rows=n, grid_cols=n, grid_payload=payload, grid_sha256=hashlib.sha256(payload).digest())


class LedgerMigrationContractTest(unittest.TestCase):
    def test_234_omits_online_marker_and_declares_lock_timeout(self):
        from vega import open_matchday_restore
        from vega.migrate import ONLINE

        sql = (ROOT / "sql" / "234_ml_shadow_forecast_ledger.sql").read_text()
        self.assertIsNone(ONLINE.search(sql))
        self.assertIn("SET LOCAL lock_timeout = '3s';", sql)
        self.assertIn("UNIQUE (opportunity_id, system_id)", sql)
        self.assertIn("octet_length(grid_payload) = grid_rows * grid_cols * 8", sql)
        self.assertLessEqual({"ml_shadow." + t for t in MATCH_TABLES}, open_matchday_restore.ADDED_DEPENDENCIES)


@required(DSN and psycopg, "requires disposable local agg DB (VEGA_V2_AGG_TEST_DSN) and psycopg")
class MlForecastLedgerSchemaPgTest(ReleaseFixture):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        from template_base import fresh

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.addClassCleanup(cls.db.execute, "DROP SCHEMA IF EXISTS ml_shadow,api,ops,agg,core CASCADE")
        cls.secret = os.urandom(32)
        cls.db.execute("INSERT INTO ml_shadow.receipt_keys(key_id,secret) VALUES ('schema',%s)", (cls.secret,))
        cls.db.execute("INSERT INTO core.players(id,name) SELECT p,'player'||p FROM generate_series(100,212) p")
        cls.players = [*range(100, 112), *range(200, 212)]
        cls.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at)
            SELECT 'player','opta','p'||lpad(id::text,23,'0'),id,now()-interval '30 days'
            FROM unnest(%s::integer[]) id""", (cls.players,))
        cls.db.execute("SELECT ml_shadow.bind_opta_players(%s,%s)", (EVIDENCE, cls.players))

    def setUp(self):
        super().setUp()
        self.x = self.db.execute
        self.assertEqual(self.db.info.server_version // 10000, 18)
        self.now = self.x("SELECT clock_timestamp()").fetchone()[0].astimezone(timezone.utc)
        self.first = self.now - timedelta(days=180)
        self.last = self.now + timedelta(days=4)
        self.challenger = self.release()
        self.incumbent = self.release()
        self.experiment = self.register()

    def run_as(self, role, sql, args=()):
        with self.db.transaction():
            self.x(f"SET LOCAL ROLE {role}")
            cur = self.x(sql, args)
            row = cur.fetchone() if cur.description else None
            self.x("RESET ROLE")
            return row

    def release(self, active=True, *, parents=()):
        manifest = self.make_manifest(parents=parents)
        if active:
            manifest = replace(manifest, scientific_status="prospective_active", permitted_uses=("prospective_shadow",))
        with self.db.transaction():
            self.x("SET LOCAL ROLE vega_ml_release_admin")
            self.admit(manifest, expected_manifest_sha256=manifest.manifest_sha256,
                       gate_results=[_gate(name) for name in (_GATES if active else _GATES[:-1])])
        return manifest.release_id

    def register(self, **overrides):
        args = dict(experiment=uuid4(), universe=EVIDENCE, protocol=EVIDENCE, challenger=self.challenger,
                    incumbent=self.incumbent, first=self.first, last=self.last,
                    offsets='{"J2_hours":48,"T60_minutes":60}', tolerance=TOLERANCE, rule=RULE,
                    challenger_system=CHALLENGER, incumbent_system=INCUMBENT)
        args.update(overrides)
        return self.run_as(ADMIN, """SELECT ml_shadow.register_forecast_experiment(
            %(experiment)s,%(universe)s,%(protocol)s,%(challenger)s,%(incumbent)s,%(first)s,%(last)s,
            %(offsets)s::jsonb,%(tolerance)s::interval,%(rule)s,%(challenger_system)s,%(incumbent_system)s)""", args)[0]

    def schedule(self, mid, rev, kickoff, status="not_started"):
        self.run_as(COLLECTOR, """INSERT INTO ml_shadow.fixture_schedule_revisions
            (season_id,match_id,schedule_revision,source,status,scheduled_kickoff_at,kickoff_precision,
             home_team_id,away_team_id,schedule_hash,observed_at,received_at)
            VALUES (2026,%s,%s,'opta',%s,%s,'exact',100,200,%s,%s,%s)""",
            (mid, rev, status, kickoff, EVIDENCE, self.now, self.now))

    def opportunity(self, horizon="T60", *, mid=None, rev=1, kickoff=None, delta=timedelta(seconds=45),
                    skew=timedelta(0), tolerance=TOLERANCE, rule=RULE, experiment=None, parent=None,
                    supplemental=False, capture=True, schedule_hash=EVIDENCE):
        mid = mid or next(MATCH_IDS)
        ko = kickoff or self.now + OFFSETS[horizon] + delta
        target = self.now + delta if supplemental else ko - OFFSETS[horizon] + skew
        if capture:
            self.schedule(mid, rev, ko)
        opp = uuid4()
        self.run_as(WRITER, """INSERT INTO ml_shadow.forecast_opportunities
            (opportunity_id,experiment_id,season_id,match_id,competition_id,universe,schedule_revision,
             scheduled_kickoff_at,horizon,opportunity_kind,target_issue_at,window_open_at,
             eligibility_rule_sha256,schedule_snapshot_sha256,parent_opportunity_id)
            VALUES (%s,%s,2026,%s,23,'men',%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
            (opp, experiment or self.experiment, mid, rev, ko, horizon,
             "supplemental_confirmed_xi" if supplemental else "primary", target, target-tolerance,
             rule, schedule_hash, parent))
        return opp

    def snapshot(self, opp, rid, *, as_of=None, cutoff=None, source_time=None, identity=EVIDENCE):
        sid = uuid4()
        self.run_as(WRITER, """INSERT INTO ml_shadow.input_snapshots
            (snapshot_id,as_of,observation_cutoff,identity_map_sha256,source_manifest_sha256,source_manifest_uri)
            VALUES (%s,%s,%s,%s,%s,'s3://inputs/sources')""",
            (sid, as_of or self.now, cutoff or self.now, identity, RULE))
        self.run_as(WRITER, """INSERT INTO ml_shadow.snapshot_sources
            (snapshot_id,source_kind,source_revision,latest_received_at,content_sha256)
            VALUES (%s,'forecast_input',%s,%s,%s)""", (sid, f"{opp}/{rid}", source_time or self.now, EVIDENCE))
        return sid

    def submission(self, opp, system=CHALLENGER, rid=None, **changes):
        rid = rid or (self.challenger if system == CHALLENGER else self.incumbent)
        horizon = self.x("SELECT horizon FROM ml_shadow.forecast_opportunities WHERE opportunity_id=%s", (opp,)).fetchone()[0]
        xi = "excluded_j2" if horizon == "J2" else "unavailable"
        issue_id = uuid4()
        return dict(issue_id=issue_id, opportunity_id=opp, system_id=system,
                    release_id=rid, input_snapshot_id=self.snapshot(opp, rid), computed_at=self.now,
                    latest_observation_at=self.now, latest_available_at=self.now,
                    filter_state_sha256=EVIDENCE, filter_state_uri="s3://inputs/filter",
                    calibration_sha256=EVIDENCE, feature_vector_sha256=EVIDENCE, input_manifest_sha256=EVIDENCE,
                    home_xi_status=xi, away_xi_status=xi, lineup_snapshot_sha256=EVIDENCE,
                    grid_format="float64_le", axis_order="row_major_home_away",
                    tail_policy="truncate_and_renormalize" if system == CHALLENGER else "tail_bin_lumped",
                    p_home=0.5, p_draw=0.3, p_away=0.2, p_over_25=0.5, p_btts=0.5,
                    expected_home_goals=1., expected_away_goals=0.7,
                    idempotency_key=str(issue_id), writer_version="test",
                    **grid(17 if system == CHALLENGER else 11)) | changes

    def admission(self, data, recovery=False):
        if not recovery:
            return WRITER, ADMIT, (encode(data),)
        # Sign the exact candidate (including adversarial changes) after the
        # input snapshot exists. The verifier must reach the insertion trigger.
        exp, mid, horizon, kind, stamp = self.x("""SELECT experiment_id,match_id,horizon,opportunity_kind,
            clock_timestamp() FROM ml_shadow.forecast_opportunities WHERE opportunity_id=%s""",
            (data["opportunity_id"],)).fetchone()
        candidate = dict(coverage_flags=0, missing_sources=[]) | data
        identity = self.x("SELECT identity_map_sha256 FROM ml_shadow.input_snapshots WHERE snapshot_id=%s",
                          (data["input_snapshot_id"],)).fetchone()[0]
        doc = dict(candidate=json.loads(encode(candidate)), issued_at=stamp.isoformat(), experiment_id=str(exp),
                   fixture=f"2026-{mid}", horizon=horizon, opportunity_kind=kind, record_sha256=None,
                   identity_map_sha256=identity.hex(), source_manifest_sha256=RULE.hex(),
                   source_manifest_uri="s3://inputs/sources")
        wire = ml_registry.canonical_manifest_bytes
        signature = hmac.digest(self.secret, wire(doc), "sha256").hex()
        raw = wire(dict(key_id="schema", signature=signature, record=doc))
        return VERIFIER, "SELECT * FROM ml_shadow.admit_forecast_issue(%s::bytea)", (raw,)

    def issue(self, data, recovery=False):
        return self.run_as(*self.admission(data, recovery))

    def reject(self, data, pattern=None):
        with self.assertRaisesRegex(psycopg.errors.CheckViolation, pattern or ".*"):
            self.issue(data)

    def event(self, opp, event, system=None, reason="DEADLINE_EXCEEDED"):
        self.run_as(WRITER, """INSERT INTO ml_shadow.forecast_opportunity_events
            (opportunity_id,event_type,system_id,reason_code,evidence_sha256) VALUES (%s,%s,%s,%s,%s)""",
            (opp, event, system, reason, EVIDENCE))

    def lineup(self, mid, team, revision=1, status="confirmed", *, source="opta", starters=None,
               bench=None, mappings=None):
        side = "home" if team == 100 else "away"
        starters = list(range(team, team+11)) if starters is None else starters
        bench = [team+11] if bench is None else bench
        players = [p for p in starters + bench if p is not None]
        raw = {str(p): f"p{p:023d}" for p in players} if mappings is None else mappings
        positions = {str(p): dict(team_id=team, side=side, position_id=11 if i == 0 else 34, is_goalkeeper=i == 0)
                     for i, p in enumerate(players)}
        digest = ml_registry.compute_manifest_sha256([source, starters, bench, raw, positions])
        self.run_as(COLLECTOR, """INSERT INTO ml_shadow.lineup_observations
            (season_id,match_id,team_id,side,source_revision,provider_published_at,collector_received_at,
             confirmation_status,source,starter_ids,bench_ids,source_player_ids,positions,payload_sha256)
            VALUES (2026,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s::jsonb,%s::jsonb,%s)""",
            (mid, team, side, revision, self.now-ONE_SECOND, self.now, status, source,
             starters, bench, encode(raw), encode(positions), digest))

    def confirmed(self, opp, system=CHALLENGER, cutoff=None):
        data = self.submission(opp, system)
        cutoff = cutoff or self.x("SELECT clock_timestamp()").fetchone()[0]
        data.update(latest_available_at=cutoff, computed_at=cutoff)
        observations = {}
        for side in ("home", "away"):
            oid, digest = self.x("""SELECT l.observation_id,l.payload_sha256
                FROM ml_shadow.lineup_observations l JOIN ml_shadow.forecast_opportunities o USING(season_id,match_id)
                WHERE o.opportunity_id=%s AND l.side=%s ORDER BY l.source_revision DESC LIMIT 1""",
                (opp, side)).fetchone()
            observations[side] = dict(observation_id=oid, payload_sha256=digest, admissible=True)
            data[side + "_xi_observation_id"] = oid
            data[side + "_xi_status"] = "confirmed"
            data[side + "_xi_published_at"] = self.now - ONE_SECOND
            data[side + "_xi_received_at"] = self.now
        data["lineup_snapshot_sha256"] = ml_ledger.confirmed_lineup_digest(
            cutoff, observations["home"], observations["away"])
        return data

    def test_paired_primary_evidence_exact_in_live_and_authenticated_admission(self):
        for recovery in (False, True):
            opp = self.opportunity("J2")
            first, second = (CHALLENGER, INCUMBENT) if recovery else (INCUMBENT, CHALLENGER)
            self.issue(self.submission(opp, first), not recovery)
            partner = self.submission(opp, second)
            for field, value in (("latest_observation_at", self.now - timedelta(microseconds=1)),
                                 ("latest_available_at", self.now - timedelta(microseconds=1)),
                                 ("lineup_snapshot_sha256", RULE)):
                with (self.subTest(recovery=recovery, field=field), self.db.transaction(force_rollback=True),
                      self.assertRaisesRegex(psycopg.errors.CheckViolation, "Unequal evidence")):
                    self.issue(partner | {field: value}, recovery)
            self.assertEqual(self.issue(partner, recovery)[0], partner["issue_id"])

            # Reusing a real digest while suppressing both immutable XI references
            # must not turn a confirmed pair into a one-sided fallback.
            mid = next(MATCH_IDS)
            opp = self.opportunity(mid=mid)
            self.lineup(mid, 100)
            self.lineup(mid, 200, source="opta_f9")
            confirmed = self.confirmed(opp)
            self.issue(confirmed, not recovery)
            hidden = self.submission(opp, INCUMBENT, latest_available_at=confirmed["latest_available_at"],
                                     lineup_snapshot_sha256=confirmed["lineup_snapshot_sha256"])
            with (self.subTest(recovery=recovery, horizon="T60"), self.db.transaction(force_rollback=True),
                  self.assertRaisesRegex(psycopg.errors.CheckViolation, "Unequal evidence")):
                self.issue(hidden, recovery)
            self.issue(self.confirmed(opp, INCUMBENT, confirmed["latest_available_at"]), recovery)

    def test_experiment_and_admission_refuse_noncanonical_systems(self):
        for change in (dict(incumbent_system="forecast_v4"), dict(challenger_system="m2_matchnet"),
                       dict(challenger_system=INCUMBENT, incumbent_system=CHALLENGER)):
            with self.subTest(change=change), self.assertRaises(psycopg.errors.CheckViolation):
                self.register(**change)
        data = self.submission(self.opportunity("J2"), INCUMBENT)
        for recovery in (False, True):
            with self.subTest(recovery=recovery), self.assertRaises(psycopg.errors.CheckViolation):
                self.issue(dict(data, system_id="forecast_v4"), recovery)

    def test_matchnet_xi_must_be_opta_mapped_and_disjoint_in_both_admissions(self):
        ten = list(range(200, 210))
        away = {str(p): f"p{p:023d}" for p in range(200, 212)}
        cases = {
            "pitchapi": dict(source="pitchapi"), "ten starters": dict(starters=ten),
            "cross XI": dict(starters=ten + [100]), "cross bench": dict(bench=[111]),
            "bench vs XI": dict(bench=[100]), "own bench": dict(bench=[202]),
            "duplicate XI": dict(starters=ten + [200]), "duplicate bench": dict(bench=[211, 211]),
            "null": dict(starters=ten + [None]), "zero": dict(starters=ten + [0]),
            "negative": dict(bench=[-1]), "unmapped XI": dict(starters=ten + [999999]),
            "unmapped bench": dict(bench=[999999]), "missing provider": dict(mappings={}),
            "null provider": dict(mappings=away | {"200": None}),
            "blank provider": dict(mappings=away | {"211": " "}),
            "extra provider": dict(mappings=away | {"212": "extra"}),
            "shared provider": dict(mappings=away | {"211": f"p{100:023d}"}),
        }
        for case, change in cases.items():
            mid = next(MATCH_IDS)
            opp = self.opportunity(mid=mid)
            self.lineup(mid, 100)
            self.lineup(mid, 200, **change)
            # Both fixture manifests declare m2_matchnet. Binding one to the
            # incumbent slot must not let that release bypass the source check.
            for system in ((CHALLENGER, INCUMBENT) if case == "pitchapi" else (CHALLENGER,)):
                data = self.confirmed(opp, system)
                for recovery in (False, True):
                    with (self.subTest(case=case, system=system, recovery=recovery), self.db.transaction(force_rollback=True),
                          self.assertRaisesRegex(psycopg.errors.CheckViolation, "XI")):
                        self.issue(data, recovery)
            self.assertFalse(self.x("SELECT FROM ml_shadow.forecast_issues WHERE opportunity_id=%s", (opp,)).fetchall())

        mid = next(MATCH_IDS)
        opp = self.opportunity(mid=mid)
        self.lineup(mid, 100)
        self.lineup(mid, 200)
        data = self.confirmed(opp)
        home = dict(admissible=True, observation_id=data["home_xi_observation_id"],
                    payload_sha256=self.x("SELECT payload_sha256 FROM ml_shadow.lineup_observations "
                                          "WHERE observation_id=%s", (data["home_xi_observation_id"],)).fetchone()[0])
        partial = dict(data, away_xi_status="unavailable", away_xi_observation_id=None, away_xi_received_at=None,
                       away_xi_published_at=None, lineup_snapshot_sha256=ml_ledger.confirmed_lineup_digest(
                           data["latest_available_at"], home, {"admissible": False}))
        for recovery in (False, True):
            with (self.subTest(case="one-sided XI", recovery=recovery), self.db.transaction(force_rollback=True),
                  self.assertRaisesRegex(psycopg.errors.CheckViolation, "XI")):
                self.issue(partial, recovery)

    def test_exact_opta_pairs_required_in_234_and_signed_238(self):
        home = {str(p): f"p{p:023d}" for p in range(100, 112)}
        away = {str(p): f"p{p:023d}" for p in range(200, 212)}
        for case, h, a in (
            ("swapped", home | {"100": home["101"], "101": home["100"]}, away),
            ("unknown", home, away | {"205": "z"*24}),
            ("bench", home, away | {"211": "b"*24}),
        ):
            mid = next(MATCH_IDS)
            opp = self.opportunity(mid=mid)
            self.lineup(mid, 100, mappings=h)
            self.lineup(mid, 200, mappings=a)
            data = self.confirmed(opp)
            for recovery in (False, True):
                with (self.subTest(case=case, recovery=recovery), self.db.transaction(force_rollback=True),
                      self.assertRaisesRegex(psycopg.errors.CheckViolation, "MatchNet XI identity")):
                    self.issue(data, recovery)
            self.assertFalse(self.x("SELECT FROM ml_shadow.forecast_issues WHERE opportunity_id=%s", (opp,)).fetchall())
            self.assertFalse(self.x("SELECT FROM ml_shadow.forecast_receipt_mirrors WHERE issue_id=%s",
                                    (data["issue_id"],)).fetchall())

    def test_only_the_snapshot_map_effective_at_publication_and_cutoff_is_admissible(self):
        mid = next(MATCH_IDS)
        opp = self.opportunity(mid=mid)
        self.lineup(mid, 100)
        self.lineup(mid, 200)
        candidate = self.confirmed(opp)
        for case in ("unbound", "future", "post-publication", "expired", "valid"):
            digest = hashlib.sha256(uuid4().bytes).digest()
            if case != "unbound":
                # Only one away substitute differs. Every canonical ID, key and
                # confirmation remains valid in the other, unrelated snapshot.
                self.x("""INSERT INTO ml_shadow.opta_identity_mappings
                           (identity_map_sha256,canonical_id,provider_key,valid_from,valid_until)
                           SELECT %s,canonical_id,provider_key,
                             CASE WHEN canonical_id=211 THEN coalesce(%s,valid_from) ELSE valid_from END,
                             CASE WHEN canonical_id=211 THEN %s::timestamptz END
                           FROM ml_shadow.opta_identity_mappings WHERE identity_map_sha256=%s""",
                       (digest, {"future": self.now+timedelta(days=1),
                                 "post-publication": self.now-ONE_SECOND+timedelta(microseconds=1),
                                 "valid": self.now-ONE_SECOND}.get(case),
                        self.now if case == "expired" else None, EVIDENCE))
            sid = self.snapshot(opp, self.challenger, identity=digest)
            data = dict(candidate, input_snapshot_id=sid)
            for recovery in (False, True):
                with self.subTest(case=case, recovery=recovery), self.db.transaction(force_rollback=True):
                    if case == "valid":
                        self.assertEqual(self.issue(data, recovery)[0], data["issue_id"])
                    else:
                        with self.assertRaisesRegex(psycopg.errors.CheckViolation, "MatchNet XI identity"):
                            self.issue(data, recovery)
            if case == "unbound":
                signed = self.admission(data, True)
                self.run_as(WRITER, "SELECT ml_shadow.bind_opta_players(%s,%s)", (digest, self.players))
                with self.assertRaisesRegex(psycopg.errors.CheckViolation, "MatchNet XI identity"):
                    self.run_as(*signed)

    def test_first_mirror_after_opta_history_changed(self):
        # No rejection was persisted before the outage. Subsequent deletion,
        # reactivation or reassignment must not erase a gap at publication.
        # Conversely a retirement after publication preserves the original.
        mid = next(MATCH_IDS)
        opp = self.opportunity(mid=mid)
        self.lineup(mid, 100)
        self.lineup(mid, 200)
        data = self.confirmed(opp)
        where = " WHERE entity_type='player' AND provider='opta' AND entity_id=100"
        for case in ("delete", "reactivate", "reassign", "late"):
            with self.subTest(case=case), self.db.transaction(force_rollback=True):
                if case == "late":
                    signed = self.admission(data, True)
                if case == "delete":
                    self.x("DELETE FROM core.provider_ids" + where)
                else:
                    self.x("UPDATE core.provider_ids SET is_current=false, updated_at=clock_timestamp()" + where)
                if case != "late":
                    signed = self.admission(data, True)
                if case in ("reactivate", "reassign"):
                    self.x("UPDATE core.provider_ids SET is_current=true, updated_at=clock_timestamp(), entity_id=%s"
                           + where, (100 if case == "reactivate" else 212,))
                if case == "late":
                    self.assertEqual(self.run_as(*signed)[0], data["issue_id"])
                else:
                    with self.assertRaisesRegex(psycopg.errors.CheckViolation, "MatchNet XI identity"):
                        self.run_as(*signed)
                    self.assertFalse(self.x("SELECT FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                            (opp,)).fetchall())

    def test_opta_evidence_immutable_bijective_and_indexed(self):
        query = """SELECT canonical_id,provider_key,valid_from,xmin::text FROM ml_shadow.opta_identity_mappings
                   WHERE identity_map_sha256=%s AND entity_type='player' AND canonical_id=ANY(%s::integer[])
                   ORDER BY canonical_id"""
        args = (EVIDENCE, self.players)
        rows = self.x(query, args).fetchall()
        self.assertEqual([(i, k) for i, k, *_ in rows], [(i, f"p{i:023d}") for i in self.players])
        self.run_as(WRITER, "SELECT ml_shadow.bind_opta_players(%s,%s)", args)
        self.assertEqual(rows, self.x(query, args).fetchall())
        for statement in ("DELETE FROM", "UPDATE"):
            suffix = " SET provider_key='z'" if statement == "UPDATE" else ""
            with self.assertRaises(psycopg.errors.RestrictViolation), self.db.transaction():
                self.x(f"{statement} ml_shadow.opta_identity_mappings{suffix} WHERE canonical_id=100")
        insert = """INSERT INTO ml_shadow.opta_identity_mappings
                    (identity_map_sha256,canonical_id,provider_key,valid_from) VALUES (%s,%s,%s,now())"""
        for pid, key in ((100, "z"*24), (212, rows[0][1])):
            with self.assertRaises(psycopg.errors.UniqueViolation), self.db.transaction():
                self.x(insert, (EVIDENCE, pid, key))
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.run_as(WRITER, insert, (EVIDENCE, 212, "z"*24))
        with self.db.transaction(force_rollback=True):
            self.x("SET LOCAL work_mem='4MB'")
            self.x("""INSERT INTO ml_shadow.opta_identity_mappings
                       (identity_map_sha256,canonical_id,provider_key,valid_from)
                       SELECT sha256(int4send(i/24)), i, 'p'||lpad(i::text,23,'0'), now()
                       FROM generate_series(1000,30999) i""")
            self.x("ANALYZE ml_shadow.opta_identity_mappings")
            plans = {}
            for name, sql, params in (
                ("mapping", query, args),
                ("ordinary", ADMIT, (encode(self._confirmed_candidate()),)),
                ("recovery", *self.admission(self._confirmed_candidate(), True)[1:]),
            ):
                with self.db.transaction(force_rollback=True):
                    self.x("SET LOCAL ROLE " + (VERIFIER if name == "recovery" else WRITER))
                    plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params).fetchone()[0][0]["Plan"]
                plans[name] = plan
                nodes = [plan]
                for node in nodes:
                    self.assertEqual(node["Temp Written Blocks"], 0, name)
                    self.assertLessEqual((node["Actual Rows"] + node.get("Rows Removed by Filter", 0))
                                         * node["Actual Loops"], len(self.players))
                    nodes.extend(node.get("Plans", []))
                if name == "mapping":
                    self.assertEqual(plan["Actual Rows"], 24)
                    self.assertTrue(any("Index Cond" in n for n in nodes))
                else:
                    self.assertEqual(plan["Actual Rows"], 1)
            if path := os.environ.get("VEGA_LEDGER_PLAN_PATH"):
                Path(path).with_name("opta-identity-plans.json").write_text(json.dumps(plans, indent=2))

    def test_reassignment_only_invalidates_new_publications(self):
        # A link retired between preparation and publication is stale. A
        # later retirement cannot rewrite an already signed publication.
        data = self._confirmed_candidate()
        original = self.admission(data, True)
        with self.db.transaction(force_rollback=True):
            self.x("""UPDATE core.provider_ids SET is_current=false,updated_at=clock_timestamp()
                       WHERE provider='opta' AND entity_type='player' AND entity_id=211""")
            for recovery in (False, True):
                with (self.subTest(recovery=recovery), self.db.transaction(force_rollback=True),
                      self.assertRaisesRegex(psycopg.errors.CheckViolation, "MatchNet XI identity")):
                    self.issue(data, recovery)
            self.assertEqual(self.run_as(*original)[0], data["issue_id"])

    def _confirmed_candidate(self):
        mid = next(MATCH_IDS)
        opp = self.opportunity(mid=mid)
        self.lineup(mid, 100)
        self.lineup(mid, 200)
        return self.confirmed(opp)

    def assert_admission_waits_then_rejects(self, admission, mutate, reason):
        role, sql, args = admission
        with psycopg.connect(DSN, autocommit=True) as other, ThreadPoolExecutor(max_workers=1) as pool:
            other.execute(f"SET ROLE {role}")
            other.execute("SET statement_timeout='10s'")
            with self.db.transaction():
                mutate()
                pending = pool.submit(other.execute, sql, args)
                end = time.monotonic() + 5
                while not self.x("SELECT pg_backend_pid()=ANY(pg_blocking_pids(%s))",
                                 (other.info.backend_pid,)).fetchone()[0]:
                    if pending.done():
                        pending.result()
                        self.fail("Forecast admission bypassed the uncommitted decision")
                    self.assertLess(time.monotonic(), end, "Admission did not wait for this transaction")
                    time.sleep(.01)
            with self.assertRaisesRegex(psycopg.errors.CheckViolation, reason):
                pending.result(timeout=10)

    def test_uncommitted_partner_is_rechecked_after_wait(self):
        for recovery in (False, True):
            with self.subTest(recovery=recovery):
                opp = self.opportunity("J2")
                first = self.submission(opp)
                second = self.submission(opp, INCUMBENT, latest_observation_at=self.now - timedelta(microseconds=1))
                self.assert_admission_waits_then_rejects(self.admission(second, recovery),
                                                         lambda: self.issue(first, not recovery), "Unequal evidence")
                self.assertEqual(self.x("SELECT system_id FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                        (opp,)).fetchall(), [(CHALLENGER,)])

    def test_grandparent_decision_blocks_then_invalidates_forecast_admission(self):
        for recovery in (False, True):
            for decision in ("revoked", "failed gate"):
                with self.subTest(recovery=recovery, decision=decision):
                    root = self.release()
                    parent = self.release(parents=(root,))
                    leaf = self.release(parents=(parent,))
                    opp = self.opportunity("J2", experiment=self.register(challenger=leaf))
                    data = self.submission(opp, rid=leaf)

                    def disqualify():
                        self.x("SET LOCAL ROLE vega_ml_release_admin")
                        if decision == "revoked":
                            ml_registry.transition_release(self.db, release_id=root, scientific_status="revoked",
                                permitted_uses=(), reason="revoked", evidence_sha256=EVIDENCE)
                        else:
                            ml_registry.record_gate_result(self.db, release_id=root,
                                **_gate("gate_a", result="fail", scope="late_cohort"))

                    self.assert_admission_waits_then_rejects(self.admission(data, recovery), disqualify,
                                                             "Inadmissible prospective release")
                    self.assertFalse(self.x("SELECT FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                            (opp,)).fetchall())

    def test_native_support_enforced_on_composite_and_direct_insert(self):
        for system, native, other in ((CHALLENGER, 17, 11), (INCUMBENT, 11, 17)):
            data = self.submission(self.opportunity(), system)
            self.assertEqual(data["grid_rows"], native)
            wrong_tail = "tail_bin_lumped" if system == CHALLENGER else "truncate_and_renormalize"
            for change in (dict(tail_policy=wrong_tail), grid(other), dict(grid(other), tail_policy=wrong_tail)):
                broken = data | change
                with self.subTest(system=system, keys=list(change)), self.db.transaction(force_rollback=True):
                    self.reject(broken, "native support")
                owner = dict(broken, issued_at=self.now, recorded_at=self.now, coverage_flags=0, missing_sources=[])
                with self.subTest(system=system, direct=True), self.assertRaises(psycopg.errors.CheckViolation) as err:
                    self.x("""INSERT INTO ml_shadow.forecast_issues
                              SELECT * FROM jsonb_populate_record(NULL::ml_shadow.forecast_issues,%s::jsonb)""",
                           (encode(owner),))
                self.assertEqual(err.exception.diag.constraint_name, "forecast_issues_native_support")
            self.issue(data)

    def test_experiment_bounds_release_pair_and_immutability(self):
        self.assertEqual(self.x("""SELECT challenger_release_id, incumbent_release_id, horizon_offsets,
            issuance_tolerance FROM ml_shadow.forecast_experiments WHERE experiment_id=%s""",
            (self.experiment,)).fetchone(), (self.challenger, self.incumbent, {"J2_hours": 48, "T60_minutes": 60}, TOLERANCE))
        for bad in (dict(incumbent=self.challenger), dict(challenger=self.release(active=False)),
                    dict(last=self.first), dict(universe=b"x"), dict(rule=b"x"), dict(protocol=b"x"),
                    dict(offsets='{"J2_hours":47,"T60_minutes":60}'), dict(offsets='{"T60_minutes":60}'),
                    dict(offsets='{"J2_hours":"48","T60_minutes":60}'), dict(tolerance="-1 second"),
                    dict(tolerance="10 minutes 1 second"), dict(tolerance="1 month -30 days")):
            with self.subTest(bad=bad), self.assertRaises(psycopg.errors.CheckViolation):
                self.register(**bad)
        for tolerance in ("0 seconds", "10 minutes"):
            self.register(tolerance=tolerance)
        for stmt in ("UPDATE ml_shadow.forecast_experiments SET protocol_sha256=eligible_universe_sha256",
                     "DELETE FROM ml_shadow.forecast_experiments"):
            with self.assertRaises(psycopg.errors.RestrictViolation):
                self.x(stmt + " WHERE experiment_id=%s", (self.experiment,))
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.run_as(ADMIN, "INSERT INTO ml_shadow.forecast_experiments DEFAULT VALUES")

    def test_offsets_half_open_window_and_frozen_eligibility(self):
        with self.assertRaises(psycopg.errors.ForeignKeyViolation):
            self.opportunity(experiment=uuid4())
        for horizon in OFFSETS:
            for bad in (dict(skew=ONE_SECOND), dict(skew=-ONE_SECOND), dict(kickoff=self.first-ONE_SECOND),
                        dict(kickoff=self.last), dict(rule=EVIDENCE), dict(tolerance=TOLERANCE+ONE_SECOND)):
                with self.subTest(horizon=horizon, bad=bad), self.assertRaises(psycopg.errors.CheckViolation):
                    self.opportunity(horizon, **bad)
            self.opportunity(horizon, kickoff=self.first)
            self.opportunity(horizon, kickoff=self.last-ONE_SECOND)
            opp = self.opportunity(horizon)
            self.assertTrue(self.issue(self.submission(opp))[3])

    def test_only_database_can_stamp_immutable_issues_and_retry_cannot_rewrite(self):
        data = self.submission(self.opportunity())
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.run_as(WRITER, "INSERT INTO ml_shadow.forecast_issues DEFAULT VALUES")
        for field in ("issued_at", "recorded_at"):
            self.reject(data | {field: self.now})
        self.reject(data | {"record_sha256": EVIDENCE})
        start = self.x("SELECT clock_timestamp()").fetchone()[0]
        with self.db.transaction():
            self.x("SET LOCAL TimeZone='Pacific/Auckland'")
            self.x("SET LOCAL bytea_output='escape'")
            self.x("SET LOCAL extra_float_digits=0")
            uid, issued, recorded, primary = self.issue(data)
        self.assertEqual((uid, recorded, primary), (data["issue_id"], issued, True))
        self.assertLessEqual(start, issued)
        self.assertLessEqual(issued, self.x("SELECT clock_timestamp()").fetchone()[0])
        probe = "SELECT xmin::text,record_sha256,issued_at FROM ml_shadow.forecast_issues WHERE issue_id=%s"
        before = self.x(probe, (uid,)).fetchone()
        # A separate evaluator reproduces the exact bytes with PostgreSQL 18's
        # UTC jsonb rendering, then verifies them independently with hashlib.
        with psycopg.connect(DSN) as evaluator:
            evaluator.execute("SET LOCAL ROLE vega_ml_evaluator")
            evaluator.execute("SET LOCAL TimeZone='UTC'")
            evaluator.execute("SET LOCAL bytea_output='hex'")
            evaluator.execute("SET LOCAL extra_float_digits=3")
            wire, digest = evaluator.execute("""SELECT (to_jsonb(i)-'record_sha256')::text,record_sha256
                FROM ml_shadow.forecast_issues i WHERE issue_id=%s""", (uid,)).fetchone()
        self.assertEqual(hashlib.sha256(wire.encode()).digest(), digest)
        self.assertEqual(json.loads(wire)["issue_id"], str(uid))
        for retry in (data, data | {"feature_vector_sha256": RULE}):
            with self.assertRaises(psycopg.errors.UniqueViolation):
                self.issue(retry)
        for stmt in ("UPDATE ml_shadow.forecast_issues SET computed_at=issued_at", "DELETE FROM ml_shadow.forecast_issues"):
            with self.assertRaises(psycopg.errors.RestrictViolation):
                self.x(stmt + " WHERE issue_id=%s", (uid,))
        self.assertEqual(self.x(probe, (uid,)).fetchone(), before)

    def test_clock_advances_past_deadline_even_in_an_open_transaction(self):
        # Both computation and transaction start inside the window. Wait until one
        # second after target on the server so now() or transaction_timestamp() would pass.
        with self.db.transaction(force_rollback=True):
            target = self.x("SELECT now() + interval '1 second'").fetchone()[0]
            opp = self.opportunity(kickoff=target + OFFSETS["T60"])
            data = self.submission(opp)
            self.assertLess(data["computed_at"], target)
            self.x("SELECT pg_sleep_until(%s)", (target + ONE_SECOND,))
            self.reject(data, "issuance window")
        self.reject(self.submission(self.opportunity(delta=timedelta(minutes=4))), "issuance window")

    def test_future_or_unbound_inputs_and_target_lineup_at_j2_are_rejected(self):
        opp = self.opportunity("J2")
        data = self.submission(opp)
        future = self.now + timedelta(hours=1)
        for key in ("computed_at", "latest_observation_at", "latest_available_at"):
            with self.subTest(key=key):
                self.reject(data | {key: future})
        for sid in (uuid4(), self.snapshot(opp, self.challenger, as_of=future),
                    self.snapshot(opp, self.challenger, as_of=future, cutoff=future),
                    self.snapshot(opp, self.challenger, source_time=future),
                    self.snapshot(opp, self.incumbent), self.snapshot(uuid4(), self.challenger)):
            self.reject(data | {"input_snapshot_id": sid}, "snapshot")
        self.reject(data | {"input_manifest_sha256": RULE}, "snapshot")
        self.reject(data | {"home_xi_status": "confirmed"})
        self.reject(data | {"away_xi_received_at": self.now})
        self.issue(data)

    def test_actual_grid_bytes_hash_mass_finiteness_and_derived_markets(self):
        data = self.submission(self.opportunity())
        short = data["grid_payload"][:-1]
        for bad in (dict(grid_sha256=RULE), dict(grid_payload=short, grid_sha256=hashlib.sha256(short).digest()),
                    grid(17, home=float("nan")), grid(17, home=float("inf")), grid(17, home=-0.1, draw=0.9),
                    grid(17, draw=0.31), dict(p_home=1.1), dict(p_draw=0.1), dict(p_home=0.2, p_away=0.5),
                    dict(p_btts=0.1), dict(p_over_25=0.6), dict(expected_away_goals=1.1)):
            with self.subTest(keys=list(bad)):
                self.reject(data | bad)
        self.issue(data)

    def test_release_and_system_binding_and_recheck_after_admission(self):
        opp = self.opportunity()
        self.reject(self.submission(opp, rid=self.release()), "release")
        self.reject(self.submission(opp, rid=self.incumbent), "release")
        self.reject(self.submission(opp, system="other", rid=self.challenger), "release")
        with self.db.transaction():
            self.x("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.record_gate_result(self.db, release_id=self.challenger,
                                           **_gate(name="gate_b", scope="audit", result="fail"))
            ml_registry.transition_release(self.db, release_id=self.incumbent, scientific_status="revoked",
                                           permitted_uses=(), reason="revoked", evidence_sha256=EVIDENCE)
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.register(incumbent=self.release())
        for system in (CHALLENGER, INCUMBENT):
            self.reject(self.submission(opp, system), "release")

    def test_terminal_events_and_independent_miss_before_and_after_success(self):
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.run_as(WRITER, """INSERT INTO ml_shadow.forecast_opportunity_events
                (opportunity_id,event_type,reason_code,recorded_at,evidence_sha256)
                VALUES (%s,'registered','registered','2000-01-01',%s)""", (self.opportunity(), EVIDENCE))
        for event in ("postponed", "cancelled", "superseded_schedule", "replaced_by", "closed",
                      "missed", "non_exact_kickoff_excluded"):
            with self.subTest(event=event):
                opp = self.opportunity()
                self.event(opp, event)
                self.reject(self.submission(opp), "closed")
        for first in (True, False):
            opp = self.opportunity()
            if first:
                self.event(opp, "missed", CHALLENGER, "MISSING_CONFIRMED_XI")
            self.issue(self.submission(opp, INCUMBENT))
            if not first:
                self.event(opp, "missed", CHALLENGER)
            self.reject(self.submission(opp), "closed")
            for system in (None, INCUMBENT, "typo"):
                with self.assertRaises(psycopg.errors.CheckViolation):
                    self.event(opp, "missed", system)

    def test_committing_miss_serializes_with_issuance_and_old_snapshots_fail_closed(self):
        opp = self.opportunity()
        data = self.submission(opp)
        with psycopg.connect(DSN, autocommit=True) as other:
            other.execute("SET ROLE vega_ml_writer")
            other.execute("SET lock_timeout='250ms'")
            with self.db.transaction():
                self.event(opp, "missed", CHALLENGER)
                with self.assertRaises(psycopg.errors.LockNotAvailable):
                    other.execute(ADMIT, (encode(data),))
            self.reject(data, "closed")
            second = self.opportunity()
            retry = self.submission(second)
            with self.assertRaises(psycopg.errors.CheckViolation), other.transaction():
                other.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
                other.execute("SELECT count(*) FROM ml_shadow.forecast_opportunity_events")
                self.event(second, "cancelled")
                other.execute(ADMIT, (encode(retry),))

    def test_competing_issuer_cannot_win_twice_and_rollback_releases_slot(self):
        opp = self.opportunity()
        a, b = self.submission(opp), self.submission(opp)
        with psycopg.connect(DSN, autocommit=True) as other:
            other.execute("SET ROLE vega_ml_writer")
            other.execute("SET lock_timeout='250ms'")
            with self.db.transaction(force_rollback=True):
                self.issue(a)
                with self.assertRaises(psycopg.errors.LockNotAvailable):
                    other.execute(ADMIT, (encode(b),))
            self.assertEqual(other.execute(ADMIT, (encode(b),)).fetchone()[0], b["issue_id"])
            with self.assertRaises(psycopg.errors.UniqueViolation):
                self.issue(a)
            incumbent = self.submission(opp, INCUMBENT)
            with self.db.transaction():
                self.x("SET LOCAL ROLE vega_ml_release_admin")
                ml_registry.record_gate_result(self.db, release_id=self.incumbent,
                                               **_gate(name="gate_d", scope="audit", result="fail"))
                with self.assertRaises(psycopg.errors.LockNotAvailable):
                    other.execute(ADMIT, (encode(incumbent),))
            self.reject(incumbent, "release")

    def test_canonical_primary_survives_revision_and_stale_schedules_are_rejected(self):
        mid = next(MATCH_IDS)
        first = self.opportunity(mid=mid)
        self.issue(self.submission(first))
        revised = self.opportunity(mid=mid, rev=2, delta=timedelta(seconds=75), parent=first)
        # Even before an explicit supersession event the old schedule has expired.
        self.reject(self.submission(first, INCUMBENT), "schedule")
        self.event(first, "superseded_schedule")
        second = self.submission(revised)
        with self.assertRaises(psycopg.errors.UniqueViolation) as err:
            self.issue(second)
        self.assertEqual(err.exception.diag.constraint_name, "forecast_issues_one_primary_idx")
        self.reject(second | {"is_canonical_primary": False, "match_id": mid+1})
        self.issue(self.submission(revised, INCUMBENT))
        self.reject(self.submission(self.opportunity(schedule_hash=RULE)), "schedule")
        self.reject(self.submission(self.opportunity(capture=False)), "schedule")
        old_mid = next(MATCH_IDS)
        other = self.opportunity(mid=old_mid)
        self.schedule(old_mid, 2, self.now + OFFSETS["T60"], status="canceled")
        self.reject(self.submission(other), "schedule")

    def supplemental(self, ko, *, delta=-ONE_SECOND):
        mid = next(MATCH_IDS)
        primary = self.opportunity(mid=mid, kickoff=ko)
        supp = self.opportunity(mid=mid, kickoff=ko, delta=delta, supplemental=True, parent=primary,
                                tolerance=timedelta(0), capture=False)
        for team in (100, 200):
            self.lineup(mid, team)
        return mid, supp

    def test_supplemental_requires_matching_parent_live_confirmations_and_prematch_time(self):
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.opportunity(supplemental=True, parent=self.opportunity())
        for ko, delta in ((self.now-ONE_SECOND, -2*ONE_SECOND),
                          (self.now+timedelta(minutes=30), timedelta(minutes=5))):
            _, opp = self.supplemental(ko, delta=delta)
            self.reject(self.confirmed(opp), "issuance window")
        mid, opp = self.supplemental(self.now + timedelta(minutes=10))
        self.reject(self.submission(opp))
        data = self.confirmed(opp)
        self.reject(data | {"home_xi_published_at": None})
        self.reject(data | {"away_xi_received_at": self.now + timedelta(hours=1)})
        self.lineup(mid, 100, 2, "withdrawn")
        self.reject(data)
        self.lineup(mid, 100, 3)
        # Same publication, receipt and payload, but a new immutable row.
        self.reject(data)
        data = self.confirmed(opp)
        for changed in (dict(home_xi_observation_id=None), dict(away_xi_observation_id=data["home_xi_observation_id"]),
                        dict(lineup_snapshot_sha256=RULE)):
            self.reject(data | changed)
        self.assertFalse(self.issue(data)[3])

    def outcome(self, mid, season=2026, complete=True):
        return self.run_as(EVALUATOR, """INSERT INTO ml_shadow.match_outcomes
            (season_id,match_id,outcome_revision,source,status,home_goals_90,away_goals_90,
             regulation_complete,observed_at,source_hash)
            VALUES (%s,%s,%s,'opta','finished',2,1,%s,clock_timestamp(),%s) RETURNING outcome_id""",
            (season, mid, 1 if complete else 2, complete, EVIDENCE))[0]

    def test_settlement_cannot_mix_fixture_horizon_system_or_populations(self):
        mid = next(MATCH_IDS)
        uid = self.issue(self.submission(self.opportunity(mid=mid)))[0]
        outcome = self.outcome(mid)
        sql = """INSERT INTO ml_shadow.forecast_evaluations
            (issue_id,outcome_id,evaluation_version,included_in_primary,inclusion_reason,horizon,system_id)
            VALUES (%s,%s,'v1',%s,'test',%s,%s) RETURNING horizon,system_id"""
        for other, horizon, system in ((self.outcome(mid, 2025), "T60", CHALLENGER),
                                       (self.outcome(next(MATCH_IDS)), "T60", CHALLENGER),
                                       (self.outcome(mid, complete=False), "T60", CHALLENGER),
                                       (outcome, "J2", CHALLENGER), (outcome, "T60", INCUMBENT)):
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.run_as(EVALUATOR, sql, (uid, other, True, horizon, system))
        self.assertEqual(self.run_as(EVALUATOR, sql, (uid, outcome, True, None, None)), ("T60", CHALLENGER))
        mid, supp = self.supplemental(self.now + timedelta(minutes=10))
        uid, outcome = self.issue(self.confirmed(supp))[0], self.outcome(mid)
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.run_as(EVALUATOR, sql, (uid, outcome, True, None, None))
        self.assertEqual(self.run_as(EVALUATOR, sql, (uid, outcome, False, None, None)), ("T60", CHALLENGER))

    def test_zero_odds_and_effective_roles_and_archive_guards(self):
        for role in ("public", "vega_read", ADMIN, COLLECTOR, INFERENCE, WRITER, EVALUATOR):
            for name in (*LEDGER, *SETTLEMENT):
                table = "ml_shadow." + name
                with self.subTest(role=role, table=name):
                    read = role == EVALUATOR or (name in LEDGER and role in (WRITER, INFERENCE)) or (
                        role == ADMIN and name == "forecast_experiments")
                    insert = (role == EVALUATOR and name in SETTLEMENT) or (role == WRITER and name in OPERATIONS)
                    self.assertEqual(self.x("""SELECT has_any_column_privilege(%s,%s,'SELECT'),
                        has_any_column_privilege(%s,%s,'INSERT'),has_any_column_privilege(%s,%s,'UPDATE,REFERENCES')
                        OR has_table_privilege(%s,%s,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')""",
                        (role, table)*4).fetchone(), (read, insert, False))
                    if not read and role != "public":
                        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                            self.run_as(role, f"SELECT * FROM {table} LIMIT 0")
            if role != EVALUATOR:
                for table in ("core.match_odds", "core.footballdata_matches"):
                    self.assertFalse(self.x("SELECT has_any_column_privilege(%s,%s,'SELECT')", (role, table)).fetchone()[0])
            self.assertEqual(self.x("""SELECT proname,prosecdef,proconfig FROM pg_proc
                    WHERE pronamespace='ml_shadow'::regnamespace
                      AND proname IN ('register_forecast_experiment','admit_forecast_issue')
                      AND has_function_privilege(%s,oid,'EXECUTE')""", (role,)).fetchall(),
                [("admit_forecast_issue" if role == WRITER else "register_forecast_experiment",
                  True, ["search_path=pg_catalog"])] if role in (ADMIN, WRITER) else [])
        for name in (*LEDGER, *SETTLEMENT):
            triggers = {row[0] for row in self.x("""SELECT tgname FROM pg_trigger
                WHERE tgrelid=%s::regclass AND NOT tgisinternal AND tgenabled='O'""", ("ml_shadow."+name,))}
            self.assertIn(f"reject_{name}_mutation", triggers)
            if name in MATCH_TABLES:
                self.assertIn("archive_removed_match_id", triggers)

    def test_pg18_archive_and_daily_digest_plans(self):
        # Use the real indexed tables, default planner and a valid native row as the
        # template. Only the test owner can load historical timestamps without waiting
        # six months. Roll the entire history back after both probe sizes and digests.
        seed = self.issue(self.submission(self.opportunity()))[0]
        x = self.x
        with self.db.transaction(force_rollback=True):
            x("SET LOCAL work_mem='4MB'")
            x("""INSERT INTO ml_shadow.forecast_opportunities
                (opportunity_id,experiment_id,season_id,match_id,competition_id,universe,schedule_revision,
                 scheduled_kickoff_at,horizon,target_issue_at,window_open_at,eligibility_rule_sha256,
                 schedule_snapshot_sha256)
                SELECT gen_random_uuid(),%s,2026,1000000+i,23,'men',1,ts+interval '60 minutes','T60',
                       ts,ts-interval '2 minutes',%s,%s FROM generate_series(1,30000) i
                CROSS JOIN LATERAL (SELECT %s::timestamptz+i*interval '8 minutes' AS ts) d""",
                (self.experiment, RULE, EVIDENCE, self.first))
            x("""INSERT INTO ml_shadow.forecast_issues
                SELECT f.* FROM ml_shadow.forecast_opportunities o
                CROSS JOIN ml_shadow.forecast_issues seed
                CROSS JOIN LATERAL jsonb_populate_record(seed,jsonb_build_object(
                    'issue_id',gen_random_uuid(),'opportunity_id',o.opportunity_id,'match_id',o.match_id,
                    'idempotency_key',o.match_id::text,
                    'issued_at',o.target_issue_at,'recorded_at',o.target_issue_at,'computed_at',o.window_open_at,
                    'latest_observation_at',o.window_open_at,'latest_available_at',o.window_open_at)) f
                WHERE seed.issue_id=%s AND o.match_id>1000000""", (seed,))
            x("""INSERT INTO ml_shadow.forecast_opportunity_events
                (opportunity_id,event_type,reason_code,recorded_at,evidence_sha256)
                SELECT opportunity_id,'registered','registered',window_open_at,eligibility_rule_sha256
                FROM ml_shadow.forecast_opportunities WHERE match_id>1000000""")
            x("""INSERT INTO ml_shadow.forecast_attempts
                (opportunity_id,system_id,worker_id,attempt_no,started_at,finished_at,duration_ms,outcome,issue_id)
                SELECT opportunity_id,system_id,'test',1,issued_at,issued_at,0,'issued',issue_id
                FROM ml_shadow.forecast_issues WHERE match_id>1000000""")
            x("""INSERT INTO ml_shadow.match_outcomes
                (season_id,match_id,outcome_revision,source,status,observed_at,source_hash)
                SELECT 2026,1000000+i,1,'test','finished',now(),%s FROM generate_series(1,30000) i""", (EVIDENCE,))
            x("""INSERT INTO ml_shadow.forecast_benchmark_odds
                (season_id,match_id,horizon,bookmaker,captured_at,odds_home,odds_draw,odds_away,
                 p_home_novig,p_draw_novig,p_away_novig,overround,source_hash)
                SELECT 2026,1000000+i,'T60','test',now(),2,3,4,0.5,0.3,0.2,1.08,%s
                FROM generate_series(1,30000) i""", (EVIDENCE,))
            x("""INSERT INTO ml_shadow.forecast_benchmark_predictions
                (season_id,match_id,horizon,provider,captured_at,p_home,p_draw,p_away,source_hash)
                SELECT 2026,1000000+i,'T60','test',now(),0.5,0.3,0.2,%s FROM generate_series(1,30000) i""", (EVIDENCE,))
            for table in (*MATCH_TABLES, "forecast_attempts", "forecast_opportunity_events"):
                x(f"ANALYZE ml_shadow.{table}")

            plans = {}
            def nodes(plan):
                yield plan
                for child in plan.get("Plans", []):
                    yield from nodes(child)

            def check(label, query, args, *, expected, indexed=True):
                plan = x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, args).fetchone()[0][0]["Plan"]
                plans[label] = plan
                self.assertEqual(plan["Actual Rows"], expected, label)
                for n in nodes(plan):
                    self.assertEqual(n["Temp Written Blocks"], 0, label)
                    self.assertLessEqual((n["Actual Rows"] + n.get("Rows Removed by Filter", 0))*n["Actual Loops"], 300, label)
                    self.assertNotEqual(n["Node Type"], "Seq Scan", label)
                if indexed:
                    self.assertTrue(any("Index Name" in n and "Index Cond" in n for n in nodes(plan)), label)

            # A Function Scan hides PL/pgSQL's dynamic plans. Run its exact inner
            # probes too and compare actual discovery with the expected dependencies.
            for ids in ([1001000, -1, 1001000], list(range(1001001, 1001033)) + [-1]):
                expected = sorted({(mid, "ml_shadow."+t+".match_id") for mid in ids if mid > 0 for t in MATCH_TABLES})
                query = "SELECT * FROM ops.archive_match_dependents(%s::integer[])"
                self.assertEqual(sorted(x(query, (ids,)).fetchall()), expected)
                check(f"archive_{len(ids)}", query, (ids,), expected=len(expected), indexed=False)
                for table in MATCH_TABLES:
                    inner = (f"SELECT DISTINCT k.id FROM unnest(%s::integer[]) k(id) WHERE EXISTS "
                             f"(SELECT FROM ml_shadow.{table} t WHERE t.match_id=k.id)" if len(ids) <= 16 else
                             f"SELECT DISTINCT match_id FROM ml_shadow.{table} WHERE match_id=ANY(%s::integer[])")
                    check(f"{table}_{len(ids)}", inner, (ids,), expected=len(set(ids)-{-1}))

            start = self.first + timedelta(days=40)
            for table, field, projection, order in (
                ("forecast_issues", "recorded_at", "issue_id,opportunity_id,system_id,release_id,issued_at,grid_sha256,record_sha256",
                 "recorded_at,issue_id"),
                ("forecast_opportunity_events", "recorded_at", "event_id,opportunity_id,event_type,system_id", "recorded_at"),
                ("forecast_attempts", "started_at", "attempt_id,opportunity_id,system_id,outcome", "started_at"),
            ):
                check(table, f"SELECT {projection} FROM ml_shadow.{table} WHERE {field}>=%s AND {field}<%s ORDER BY {order}",
                      (start, start+timedelta(days=1)), expected=180)
            if path := os.environ.get("VEGA_LEDGER_PLAN_PATH"):
                Path(path).write_text(json.dumps(plans, indent=2))


if __name__ == "__main__":
    unittest.main()
