"""Failure cases for the prospective ledger, exercised before changing the runtime.

A prediction can cross the deadline while computing, a retry can change inputs, and
two schedulers can race. A lost mirror connection must not allow backdating or a
different archive to replace the first receipt. A withdrawn or missing XI must not
enter the paired sample. Future fixtures and zero-issue arms must not bias coverage.
Test native grid tails, scale clamping, calendar boundaries, and a one-block sample.
Same-key benchmark, opportunity or evaluation retries must preserve xmin or fail
on divergence. Authenticate adversarial receipts before rejecting the wrong arm,
stale observation identities or changed evidence, then settle the unmodified pairs.
Bind both arms to one cutoff. An experiment registered with a system alias
cannot be scheduled or settled by the production evaluator.
Changing only a provider pair or the native payload order must fail before
archival, even when the caller recomputes every digest it controls.
"""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime, timedelta, timezone
import hashlib
import json
from itertools import count, product
import math
import os
from pathlib import Path
import sys
import threading
import unittest
from urllib.parse import urlparse
from unittest.mock import Mock, patch
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from ml_matchnet_release import BUNDLE_ROOT, FrozenRunner  # noqa: E402
from test_ml_shadow_registry import ReleaseFixture, _gate, _GATES  # noqa: E402
from vega import forecast, migrate, ml_evaluation, ml_grid, ml_ledger, ml_observations, ml_registry, ml_settlement  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")

_MATCHES = count(770000)
CHALLENGER = "matchnet_v51"
INCUMBENT = ml_ledger.INCUMBENT_SYSTEM_ID
OFFSETS = {"J2": timedelta(hours=48), "T60": timedelta(minutes=60)}
TOLERANCE = timedelta(minutes=3)
ONE_SECOND = timedelta(seconds=1)
UTC = timezone.utc

_FROZEN_MODEL = {"home": (0.28, 0.95), "away": (-0.02, 0.92), "rho": -0.06}


def _sha(label: str) -> bytes:
    return hashlib.sha256(label.encode("utf-8")).digest()


def _make_poisson_grid(lh: float, la: float, size: int) -> tuple[tuple[float, ...], ...]:
    top = size - 1
    ph = forecast.poisson(lh, top=top)
    pa = forecast.poisson(la, top=top)
    raw = [[ph[i] * pa[j] for j in range(size)] for i in range(size)]
    s = sum(sum(r) for r in raw)
    return tuple(tuple(v / s for v in r) for r in raw)


class GateCGridIntegrityTest(unittest.TestCase):
    def test_17x17_and_11x11_lossless_roundtrip_and_zero_pad_rejection(self):
        g17 = _make_poisson_grid(1.55, 1.15, 17)
        payload17, sha17, n17 = ml_grid.encode_score_grid(g17, expected_size=17)
        self.assertEqual((len(payload17), n17), (2312, 17))
        dec17 = ml_grid.decode_score_grid(payload17, rows=17, cols=17, expected_sha256=sha17)
        self.assertEqual(dec17, g17)

        g11 = ml_ledger.compute_frozen_forecast_v4_grid(model=_FROZEN_MODEL, home_elo=1620.0, away_elo=1510.0)
        payload11, sha11, n11 = ml_grid.encode_score_grid(g11, expected_size=11)
        self.assertEqual((len(payload11), n11), (968, 11))
        dec11 = ml_grid.decode_score_grid(payload11, rows=11, cols=11, expected_sha256=sha11)
        self.assertEqual(dec11, g11)

        # Common 0..10+ support collapse preserves total mass and 0..9 interior cells exactly.
        collapsed = ml_grid.collapse_grid_to_support(g17, max_goals=10)
        self.assertEqual(len(collapsed), 11)
        self.assertAlmostEqual(sum(sum(r) for r in collapsed), 1.0, places=12)
        for i in range(10):
            for j in range(10):
                self.assertEqual(collapsed[i][j], g17[i][j])
        self.assertAlmostEqual(
            collapsed[10][10],
            sum(g17[i][j] for i in range(10, 17) for j in range(10, 17)),
            places=15,
        )

        # Zero-padding an 11x11 incumbent grid up to 17x17 MUST be refused (Astra §12.8).
        with self.assertRaises(ml_grid.GridValidationError):
            ml_grid.collapse_grid_to_support(g11, max_goals=16)

        # Corrupt checksum / wrong mass / negative / NaN must fail cleanly.
        with self.assertRaises(ml_grid.GridValidationError):
            ml_grid.decode_score_grid(payload17, rows=17, cols=17, expected_sha256=_sha("wrong"))
        bad_neg = [list(r) for r in g11]
        bad_neg[0][0] = -0.01
        with self.assertRaises(ml_grid.GridValidationError):
            ml_grid.encode_score_grid(bad_neg)
        bad_nan = [list(r) for r in g11]
        bad_nan[0][0] = float("nan")
        with self.assertRaises(ml_grid.GridValidationError):
            ml_grid.encode_score_grid(bad_nan)

    def test_gate_c_conditional_tilt_preserves_1x2_and_shared_goal_tilt_preserves_margins_and_ah(self):
        g17 = _make_poisson_grid(1.65, 1.25, 17)
        base = ml_grid.derive_grid_markets(g17)

        # Conditional score tilt must preserve 1X2 identically while changing expected goals / OU2.5.
        cond_tilted = ml_grid.apply_conditional_score_tilt(g17, beta_total=0.22)
        m_cond = ml_grid.derive_grid_markets(cond_tilted)
        self.assertAlmostEqual(m_cond["p_home"], base["p_home"], places=12)
        self.assertAlmostEqual(m_cond["p_draw"], base["p_draw"], places=12)
        self.assertAlmostEqual(m_cond["p_away"], base["p_away"], places=12)
        self.assertGreater(m_cond["p_over_25"], base["p_over_25"] + 0.05)

        # Shared-goal tilt must preserve EVERY signed margin AND EVERY fixed Asian Handicap settlement!
        shared_tilted = ml_grid.apply_shared_goal_tilt(g17, gamma=0.35)
        m_shared = ml_grid.derive_grid_markets(shared_tilted)
        self.assertAlmostEqual(m_shared["p_home"], base["p_home"], places=12)
        self.assertAlmostEqual(m_shared["p_draw"], base["p_draw"], places=12)
        self.assertAlmostEqual(m_shared["p_away"], base["p_away"], places=12)
        for d, p_orig in base["margin_probs"].items():
            self.assertAlmostEqual(m_shared["margin_probs"][d], p_orig, places=12)
        for line, settle_orig in base["asian_handicaps"].items():
            settle_new = m_shared["asian_handicaps"][line]
            self.assertAlmostEqual(settle_new["home_win"], settle_orig["home_win"], places=12)
            self.assertAlmostEqual(settle_new["push"], settle_orig["push"], places=12)
            self.assertAlmostEqual(settle_new["away_win"], settle_orig["away_win"], places=12)
        self.assertGreater(m_shared["p_btts"], base["p_btts"] + 0.05)

    def test_paired_block_se_7d_and_14d(self):
        t0 = datetime(2027, 1, 2, 15, 0, tzinfo=timezone.utc)
        diffs = [
            (t0, -0.05),
            (t0 + timedelta(days=1), -0.04),
            (t0 + timedelta(days=9), -0.02),
            (t0 + timedelta(days=10), -0.01),
            (t0 + timedelta(days=20), -0.03),
            (t0 + timedelta(days=21), -0.06),
        ]
        se7 = ml_ledger.compute_time_block_se(diffs, block_days=7)
        se14 = ml_ledger.compute_time_block_se(diffs, block_days=14)
        self.assertIsNotNone(se7)
        self.assertIsNotNone(se14)
        self.assertGreater(se7, 0.0)
        self.assertTrue(math.isfinite(se7) and math.isfinite(se14))


    def test_incumbent_matches_published_forecast_and_every_native_cell(self):
        for (h, a), neutral, (hs, aws), (dh, da), rho in product(
            [(1500, 1500), (1800, 1400), (1300, 1910), (1960, 1180)],
            [False, True],
            [(1, 1), (2, 1), (1, 1.24), (0.001, 12), (0.88, 1.07)],
            [(0, 0), (27, -19)], [None, 0, -0.12, 0.08],
        ):
            with self.subTest(case=(h, a, neutral, hs, aws, dh, da, rho)):
                r = _FROZEN_MODEL["rho"] if rho is None else rho
                ref = forecast.forecast_with(_FROZEN_MODEL, (r, hs, aws), h + dh, a + da, neutral)
                grid = ml_ledger.compute_frozen_forecast_v4_grid(
                    model=_FROZEN_MODEL, home_elo=h, away_elo=a, neutral=neutral, rho=rho,
                    lineup_home_delta_elo=dh, lineup_away_delta_elo=da, home_scale=hs, away_scale=aws,
                )
                expected = forecast.score_grid(ref["home_goals"], ref["away_goals"], r)
                self.assertEqual(grid, tuple(map(tuple, expected)))
                self.assertEqual(forecast.outcome(grid), (ref["home"], ref["draw"], ref["away"]))
                self.assertEqual(forecast.likely_score(grid), ref["score"])
        extreme = ml_ledger.compute_frozen_forecast_v4_grid(
            model=_FROZEN_MODEL, home_elo=1800, away_elo=1400, home_scale=2)
        self.assertAlmostEqual(forecast.outcome(extreme)[0], 0.9904331171890476, places=15)

    def test_paired_calendar_protocol_golden(self):
        # Vega-Prediction v5_1.evidence.contrast and v5.evaluation_v5.paired_both_blocks_v5,
        # dates spanning Monday boundaries, unequal block sizes and gaps. No checkout needed in CI.
        t0 = datetime(2027, 1, 2, 23, tzinfo=UTC)
        days = [0, 1, 9, 10, 20, 21, 32, 34, 49, 56, 81, 105, 106, 108, 119, 124, 133, 141]
        delta = [-.05, -.04, -.02, -.01, -.03, -.06, .07, .27, .12, -.11, .05, -.1, -.03, .18, .13, -.25, .25, -.11]
        pairs = [((t0 + timedelta(days=d)).astimezone(timezone(timedelta(hours=2))), x) for d, x in zip(days, delta)]
        for size, n, lo, hi in [(14, 10, -.036929, .078342), (7, 13, -.049334, .083889)]:
            result = ml_ledger.paired_block_bootstrap(pairs, block_days=size)
            self.assertEqual((result["n_blocks"], result["mean_delta"], result["ci_low"], result["ci_high"]),
                             (n, .014444, lo, hi))
            for sample in ([], pairs[:1]):
                empty = ml_ledger.paired_block_bootstrap(sample, block_days=size)
                self.assertFalse(empty["boot_available"])
                self.assertIsNone(empty["ci_low"])
                self.assertIsNone(empty["ci_high"])


class ImmutableRetryTest(unittest.TestCase):
    def test_conflict_requires_matching_existing_source_hash(self):
        terms = dict(season_id=2026, match_id=9, horizon="J2", captured_at=datetime.now(UTC))
        for writer, values in ((ml_ledger.record_benchmark_odds,
                                dict(bookmaker="book", odds_home=2., odds_draw=3., odds_away=4.)),
                               (ml_ledger.record_benchmark_prediction,
                                dict(provider="feed", p_home=.5, p_draw=.3, p_away=.2))):
            db = Mock()
            db.execute.return_value.fetchone.return_value = (1,)
            self.assertTrue(writer(db, **terms, **values)["inserted"])
            payload = db.execute.call_args.args[1][5:]
            for existing in (payload, (*payload[:-1], _sha("divergent")), None):
                db.execute.return_value.fetchone.side_effect = (None, existing)
                if existing == payload:
                    self.assertFalse(writer(db, **terms, **values)["inserted"])
                else:
                    with self.assertRaises(ml_ledger.DuplicateConflictError):
                        writer(db, **terms, **values)

    def test_opportunity_conflict_checks_more_than_the_natural_key(self):
        args = dict(experiment_id=uuid4(), season_id=2026, match_id=10, competition_id=61, universe="men",
                    schedule_revision=1, scheduled_kickoff_at=datetime.now(UTC), kickoff_precision="exact",
                    horizon="J2", eligibility_rule_sha256=_sha("rule"), schedule_snapshot_sha256=_sha("fixture"))
        db = Mock()
        frozen = ({"J2_hours": 48, "T60_minutes": 60}, TOLERANCE)
        db.execute.return_value.fetchone.side_effect = (frozen, (uuid4(),))
        ml_ledger.register_opportunity(db, **args)
        original = db.execute.call_args_list[1].args[1]
        db.execute.return_value.fetchone.side_effect = (frozen, None, original)
        self.assertFalse(ml_ledger.register_opportunity(db, **args)["inserted"])
        db.execute.return_value.fetchone.side_effect = (frozen, None, original)
        with self.assertRaises(ml_ledger.DuplicateConflictError):
            ml_ledger.register_opportunity(db, **dict(args, competition_id=62))


@required(DSN and psycopg, "requires disposable local agg DB (VEGA_V2_AGG_TEST_DSN) and psycopg")
class ProspectiveLedgerFixture(ReleaseFixture):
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
        cls.db.execute("INSERT INTO ml_shadow.receipt_keys(key_id, secret) VALUES ('local-test', %s)", (cls.secret,))

    @contextmanager
    def role(self, group):
        with self.db.transaction():
            self.db.execute(f"SET LOCAL ROLE vega_ml_{group}")
            yield self.db

    def now(self):
        return self.db.execute("SELECT clock_timestamp()").fetchone()[0].astimezone(UTC)

    def setUp(self):
        super().setUp()
        self.assertEqual(self.db.info.server_version // 10000, 18)
        self.root = self.directory / "objects"
        self.archive = ml_ledger.LocalReceiptArchive(self.root, key_id="local-test", secret=self.secret)
        self.start = self.now()
        self.exp = uuid4()
        self.releases = {}
        with self.role("release_admin"):
            for name in (CHALLENGER, INCUMBENT):
                m = self.make_manifest()
                program = "m2_matchnet" if name == CHALLENGER else INCUMBENT
                payload = dict(m.manifest_payload, program=program)
                manifest = replace(m, program=program, manifest_payload=payload,
                                   manifest_sha256=ml_registry.compute_manifest_sha256(payload),
                                   scientific_status="prospective_active", permitted_uses=("prospective_shadow",))
                self.admit(manifest, expected_manifest_sha256=manifest.manifest_sha256,
                           gate_results=[_gate(gate) for gate in _GATES])
                self.releases[name] = m.release_id
            self.freeze_pair()

    def freeze_pair(self, incumbent_system_id=INCUMBENT):
        registered = ml_ledger.register_experiment(
            self.db, experiment_id=self.exp, eligible_universe_sha256=_sha("men"),
            protocol_sha256=_sha("protocol"), eligibility_rule_sha256=_sha("rule"),
            challenger_release_id=self.releases[CHALLENGER], incumbent_release_id=self.releases[INCUMBENT],
            first_eligible_kickoff=self.start - timedelta(days=200),
            last_eligible_kickoff_exclusive=self.start + timedelta(days=120),
            issuance_tolerance=TOLERANCE, incumbent_system_id=incumbent_system_id,
        )
        self.assertEqual(registered, self.exp)

    def schedule(self, mid, ko):
        with self.role("observation_collector"):
            return ml_observations.record_schedule_revision(
                self.db, season_id=2026, match_id=mid, competition_season_id=None, source="opta",
                status="not_started", match_date=ko.date() if ko else self.start.date(),
                scheduled_kickoff_at=ko, home_team_id=101, away_team_id=102, observed_at=self.start)

    def opportunity(self, horizon="T60", *, target=None, date_only=False, **overrides):
        mid = next(_MATCHES)
        ko = None if date_only else (target or self.start + timedelta(seconds=90)) + OFFSETS[horizon]
        schedule = self.schedule(mid, ko)
        args = dict(experiment_id=self.exp, season_id=2026, match_id=mid, competition_id=61, universe="men",
                    schedule_revision=schedule["schedule_revision"], scheduled_kickoff_at=ko,
                    kickoff_precision=schedule["kickoff_precision"], horizon=horizon,
                    eligibility_rule_sha256=_sha("rule"), schedule_snapshot_sha256=schedule["schedule_hash"])
        with self.role("writer"):
            result = ml_ledger.register_opportunity(self.db, **(args | overrides))
        self.assertEqual(result["target_issue_at"], ko - OFFSETS[horizon])
        self.assertEqual(result["window_open_at"], result["target_issue_at"] - TOLERANCE)
        return dict(result, match_id=mid, ko=ko, horizon=horizon)

    def observe(self, opp, side, status="confirmed", received=None, provider_xi=None, source="opta", overrides=None):
        team = 101 if side == "home" else 102
        players = list(range(team * 100, team * 100 + 11)) if status == "confirmed" else []
        self.db.execute("""INSERT INTO core.players(id,name) SELECT p,'player'||p FROM unnest(%s::int[]) p
                           ON CONFLICT (id) DO NOTHING""", (players,))
        # Seed the authority independently of any mutations to the observed sheet.
        keys = [provider_xi[i][0] if provider_xi else f"p{p:023d}" for i, p in enumerate(players)]
        self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at)
            SELECT 'player','opta',k,p,'2020-01-01 UTC' FROM unnest(%s::integer[],%s::text[]) ids(p,k)
            ON CONFLICT (entity_type,entity_id,provider) WHERE is_current DO UPDATE
              SET provider_key=EXCLUDED.provider_key WHERE core.provider_ids.provider_key IS DISTINCT FROM EXCLUDED.provider_key""",
            (players, keys))
        with self.role("observation_collector"):
            ml_observations.record_lineup_observation(
                self.db, season_id=2026, match_id=opp["match_id"], team_id=team, side=side,
                source=source, confirmation_status=status, starter_ids=players, bench_ids=[],
                provider_published_at=(received or self.start) - ONE_SECOND,
                collector_received_at=received or self.start,
                source_player_ids=dict(zip(players, keys)) | (overrides or {}),
                positions={p: dict(team_id=team, side=side, position_id=11 if i == 0 else 34, is_goalkeeper=i == 0)
                           for i, p in enumerate(players)})

    def inputs(self, opp, system=CHALLENGER, *, cutoff=None):
        return dict(archive=self.archive, opportunity_id=opp["opportunity_id"], system_id=system,
                    release_id=self.releases[system], input_snapshot_id=uuid4(), identity_map_sha256=_sha(str(self.exp)),
                    latest_observation_at=self.start, latest_available_at=cutoff or self.now())

    def incumbent(self, opp, *, cutoff=None):
        return self.inputs(opp, INCUMBENT, cutoff=cutoff) | dict(
            model=_FROZEN_MODEL, home_elo=1630., away_elo=1500., home_team_id=101, away_team_id=102,
            confirmed_xi_home_delta_elo=25., confirmed_xi_away_delta_elo=-15.)

    def challenger(self, opp, *, cutoff=None):
        args = self.inputs(opp, cutoff=cutoff)
        with self.role("inference"):
            info = ml_ledger.resolve_horizon_lineups(
                self.db, season_id=2026, match_id=opp["match_id"], home_team_id=101, away_team_id=102,
                horizon=opp["horizon"], deadline_at=args["latest_available_at"])
        # Deterministic 17x17 test runner. This fixture does not certify the production model bundle.
        inputs = dict(rates=[1.60, 1.05], match_id=opp["match_id"], horizon=opp["horizon"])
        if info["xi_complete"]:
            inputs.update(home_starters=info["home_starters"], away_starters=info["away_starters"])
        return args | dict(
            grid=_make_poisson_grid(*inputs["rates"], 17), tail_policy="truncate_and_renormalize",
            computed_at=self.now(), filter_state_sha256=ml_registry.compute_manifest_sha256(inputs),
            filter_state_uri=self.archive.uri(f"inputs/{ml_registry.compute_manifest_sha256(inputs).hex()}.json"),
            calibration_sha256=_sha("cal"), feature_vector_sha256=ml_registry.compute_manifest_sha256(inputs),
            input_manifest=inputs, input_manifest_sha256=ml_registry.compute_manifest_sha256(inputs),
            lineup_info=info, fallback_model_id="no-xi" if info["fallback_code"] else None)

    def paired_inputs(self, opp):
        cutoff = self.now()
        return self.incumbent(opp, cutoff=cutoff), self.challenger(opp, cutoff=cutoff)

    def issue(self, args):
        fn = ml_ledger.issue_frozen_incumbent if "model" in args else ml_ledger.issue_forecast
        with self.role("writer"):
            return fn(self.db, **args)

    def event(self, opp, kind, system=None, reason="SCHEDULE_CHANGE"):
        with self.role("writer"):
            ml_ledger.record_opportunity_event(
                self.db, opportunity_id=opp["opportunity_id"], event_type=kind, system_id=system,
                reason_code=reason, evidence_sha256=_sha(reason))

    def settle(self, opp, goals=(2, 1)):
        with self.role("evaluator"):
            return ml_ledger.record_match_outcome(
                self.db, season_id=2026, match_id=opp["match_id"], source="opta", status="finished",
                home_goals_90=goals[0], away_goals_90=goals[1], regulation_complete=True,
                observed_at=opp["ko"] + timedelta(hours=2))

    def evaluate(self, horizon="T60", **overrides):
        args = dict(experiment_id=self.exp, horizon=horizon, evaluation_as_of=self.start + timedelta(days=4),
                    batch_size=1)
        with self.role("evaluator"):
            return ml_ledger.evaluate_experiment(self.db, **(args | overrides))


class PinnedReleaseLedgerE2ETest(ProspectiveLedgerFixture):
    # The bundle's XI and the synthetic XI use different provider keys for
    # the same test player IDs. They require independent registry histories.
    @unittest.skipUnless(BUNDLE_ROOT, "requires the external pinned MatchNet 5.1 bundle")
    def test_pinned_release_both_horizons_and_restart(self):
        # The observations and schedule are controlled. Use the real frozen feature
        # builder and predictor in a separate Python 3.12 process for every replay.
        runner = FrozenRunner(Path(BUNDLE_ROOT), os.getenv("VEGA_MATCHNET_V51_PYTHON"))
        self.exp = uuid4()
        with self.role("release_admin"):
            self.releases[CHALLENGER] = runner.admit(self.db)
            self.freeze_pair()
        for horizon in ("J2", "T60"):
            opp = self.opportunity(horizon)
            if horizon == "T60":
                for side in ("home", "away"):
                    self.observe(opp, side, provider_xi=runner.xi[side])
            args = self.inputs(opp)
            cutoff = args["latest_available_at"]
            with self.role("inference"):
                info = ml_ledger.resolve_horizon_lineups(
                    self.db, season_id=2026, match_id=opp["match_id"], home_team_id=101, away_team_id=102,
                    horizon=horizon, deadline_at=cutoff)
            inputs = runner.inputs(opp, info, cutoff)
            prediction = runner.predict(inputs)
            result = self.issue(dict(args, grid=prediction["grid"], computed_at=self.now(),
                                    tail_policy="truncate_and_renormalize", lineup_info=info, input_manifest=inputs,
                                    input_manifest_sha256=ml_registry.compute_manifest_sha256(inputs),
                                    **runner.provenance(prediction)))
            self.issue(self.incumbent(opp, cutoff=cutoff))
            stored = json.loads((self.root / f"inputs/{result['input_manifest_sha256'].hex()}.json").read_bytes())
            restarted = runner.predict(stored)
            with self.role("evaluator"):
                replay = ml_ledger.verify_deterministic_replay(
                    self.db, archive=self.archive, issue_id=result["issue_id"], replayed_grid=restarted["grid"])
            self.assertEqual(replay["grid_sha256"], result["grid_sha256"].hex())
            self.settle(opp)
            self.assertEqual(self.evaluate(horizon)["paired"]["jointly_evaluated"], 1)


class GateDProspectiveLedgerE2ETest(ProspectiveLedgerFixture):
    def test_same_key_retries_compare_sources_and_preserve_xmin(self):
        mid, ko = next(_MATCHES), self.now() + timedelta(hours=49)
        sched = self.schedule(mid, ko)
        opportunity = dict(experiment_id=self.exp, season_id=2026, match_id=mid, competition_id=61, universe="men",
                           schedule_revision=1, scheduled_kickoff_at=ko, kickoff_precision="exact", horizon="J2",
                           eligibility_rule_sha256=_sha("rule"), schedule_snapshot_sha256=sched["schedule_hash"])
        terms = dict(season_id=2026, match_id=mid, horizon="J2", captured_at=self.start)
        cases = (
            ("writer", "forecast_opportunities", ml_ledger.register_opportunity, opportunity,
             [dict(schedule_snapshot_sha256=_sha("different")), dict(eligibility_rule_sha256=_sha("other")),
              dict(universe="women"),
              dict(competition_id=88), dict(scheduled_kickoff_at=ko+ONE_SECOND)]),
            ("evaluator", "forecast_benchmark_odds", ml_ledger.record_benchmark_odds,
             dict(terms, bookmaker="book", odds_home=2., odds_draw=3., odds_away=4.), [dict(odds_draw=3.1)]),
            ("evaluator", "forecast_benchmark_predictions", ml_ledger.record_benchmark_prediction,
             dict(terms, provider="feed", p_home=.4, p_draw=.3, p_away=.3),
             [dict(p_home=.3, p_draw=.4), dict(p_over_25=.6), dict(p_btts=.3)]),
        )
        for role, table, write, args, changes in cases:
            with self.subTest(table=table):
                probe = f"SELECT xmin::text, t.* FROM ml_shadow.{table} t WHERE season_id=2026 AND match_id=%s"
                with self.role(role):
                    self.assertTrue(write(self.db, **args)["inserted"])
                before = self.db.execute(probe, (mid,)).fetchall()
                self.assertEqual(len(before), 1)
                with self.role(role):
                    self.assertFalse(write(self.db, **args)["inserted"])
                for change in changes:
                    with self.assertRaises(ml_ledger.DuplicateConflictError), self.role(role):
                        write(self.db, **(args | change))
                self.assertEqual(before, self.db.execute(probe, (mid,)).fetchall())
        self.assertEqual(self.db.execute("""SELECT count(*) FROM ml_shadow.forecast_opportunity_events
            JOIN ml_shadow.forecast_opportunities USING(opportunity_id) WHERE match_id=%s""", (mid,)).fetchone(), (1,))

    def test_evaluation_retry_rejects_divergent_score(self):
        opp = self.opportunity("J2")
        issue = self.issue(self.challenger(opp))
        outcome = self.settle(opp)
        with self.role("evaluator"):
            self.db.execute("""INSERT INTO ml_shadow.forecast_evaluations
                (issue_id,outcome_id,evaluation_version,included_in_primary,inclusion_reason,ll_1x2)
                VALUES (%s,%s,'conflicting',true,'PRIMARY_COMPLETE',42)""",
                (issue["issue_id"], outcome["outcome_id"]))
        with self.assertRaises(ml_ledger.DuplicateConflictError):
            self.evaluate("J2", evaluation_version="conflicting")

    def test_both_native_systems_and_xi_survive_admission_recovery_and_settlement(self):
        self._native_pair_through_both_admissions()
        with self.role("evaluator"):
            report = ml_settlement._horizon(self.db, self.exp, "T60", self.start + timedelta(days=1), 1)
        self.assertEqual(report["paired"]["jointly_evaluated"], 2)

    def test_forecast_v4_alias_rejected_before_freezing_or_preparing(self):
        self.exp = uuid4()
        with self.assertRaises(ml_ledger.LedgerValidationError), self.role("release_admin"):
            self.freeze_pair("forecast_v4")
        with self.assertRaises(ml_ledger.LedgerValidationError):
            ml_ledger._require_native_support(dict(system_id="forecast_v4", grid_rows=11, grid_cols=11,
                                                   tail_policy="tail_bin_lumped"))

    def test_matchnet_cannot_prepare_non_opta_confirmations(self):
        opp = self.opportunity()
        self.observe(opp, "home", source="pitchapi")
        self.observe(opp, "away")
        args = self.challenger(opp)
        with self.assertRaisesRegex(ml_ledger.LedgerValidationError, "MatchNet"), self.role("writer"):
            ml_ledger.prepare_forecast(self.db, **args)

    def test_matchnet_cannot_prepare_incorrect_opta_pairs(self):
        swapped = {10100: f"p{10101:023d}", 10101: f"p{10100:023d}"}
        for case, overrides in (("swapped", swapped), ("unknown", {10100: "z"*24}), ("payload", {}), ("future", {})):
            opp = self.opportunity()
            self.observe(opp, "home", overrides=overrides)
            self.observe(opp, "away")
            args = self.challenger(opp)
            if case == "payload":
                manifest = args["input_manifest"]
                for side in ("home", "away"):
                    manifest[side[0] + "_starters"] = [
                        [swapped.get(p, f"p{p:023d}"), "Goalkeeper" if i == 0 else "Defender"]
                        for i, p in enumerate(manifest[side + "_starters"])]
                args["input_manifest_sha256"] = ml_registry.compute_manifest_sha256(manifest)
            for operation in (ml_ledger.prepare_forecast, ml_ledger.issue_forecast):
                with self.subTest(case=case, operation=operation.__name__), self.db.transaction(force_rollback=True):
                    if case == "future":
                        self.db.execute("""UPDATE core.provider_ids SET updated_at=now()+interval '1 day'
                                           WHERE provider='opta' AND entity_type='player' AND entity_id=10100""")
                    with self.assertRaisesRegex(ml_ledger.LedgerValidationError, "MatchNet"), self.role("writer"):
                        operation(self.db, **args)
        self.assertFalse((self.root / "receipts").exists())

    def _native_pair_through_both_admissions(self):
        for external in (False, True):
            opp = self.opportunity()
            for side in ("home", "away"):
                self.observe(opp, side)
            ch = self.challenger(opp)
            info = ch["lineup_info"]
            inc = dict(ch, system_id=INCUMBENT, release_id=self.releases[INCUMBENT], input_snapshot_id=uuid4(),
                       grid=ml_ledger.compute_frozen_forecast_v4_grid(model=_FROZEN_MODEL, home_elo=1600, away_elo=1500),
                       tail_policy="tail_bin_lumped")
            for side in ("home", "away"):
                self.assertEqual(info[side + "_xi_observation_id"], info[side + "_observation"]["observation_id"])
            for args, other in ((ch, inc), (inc, ch)):
                for change in (dict(tail_policy=other["tail_policy"]),
                               dict(grid=other["grid"], tail_policy=other["tail_policy"]),
                               dict(lineup_info=dict(info, home_xi_observation_id=info["away_xi_observation_id"])),
                               dict(lineup_info=dict(info, home_observation=info["away_observation"])),
                               dict(lineup_info=dict(info, away_observation=dict(info["away_observation"],
                                                                                 payload_sha256=_sha("other")))),
                               dict(lineup_info=dict(info, lineup_snapshot_sha256=_sha("forged")))):
                    with self.assertRaises(ml_ledger.LedgerValidationError), self.role("writer"):
                        ml_ledger.prepare_forecast(self.db, **(args | change))
                if not external:
                    self.issue(args)
                    continue
                with self.role("writer"):
                    prepared = ml_ledger.prepare_forecast(self.db, **args)
                candidate = prepared["candidate"]
                # The publisher receives a mutable prepared document across a service boundary.
                with self.assertRaises(ml_ledger.LedgerValidationError):
                    ml_ledger.publish_external_forecast(
                        dict(prepared, candidate=dict(candidate, tail_policy=other["tail_policy"])), archive=self.archive)
                payload, digest, size = ml_grid.encode_score_grid(other["grid"])
                changed_grid = dict(grid_payload="\\x"+payload.hex(), grid_sha256="\\x"+digest.hex(),
                                    grid_rows=size, grid_cols=size, tail_policy=other["tail_policy"])
                # Sign each altered receipt with the database's test key. A MAC or
                # duplicate rejection would not demonstrate first-insert validation.
                for change, message in ((dict(tail_policy=other["tail_policy"]), "native support"),
                                        (changed_grid, "native support"),
                                        (dict(home_xi_observation_id=info["away_xi_observation_id"]), "XI"),
                                        (dict(lineup_snapshot_sha256="\\x"+_sha("fake").hex()), "XI")):
                    doc = {k: v for k, v in prepared.items() if k not in ("window_open_at", "deadline")}
                    doc.update(candidate=candidate | change, issued_at=self.now().isoformat(), record_sha256=None)
                    key_id, sig = self.archive.sign(ml_registry.canonical_manifest_bytes(doc))
                    raw = ml_registry.canonical_manifest_bytes(dict(key_id=key_id, signature=sig.hex(), record=doc))
                    with self.assertRaisesRegex(psycopg.errors.CheckViolation, message), self.role("receipt_verifier"):
                        self.db.execute("SELECT * FROM ml_shadow.admit_forecast_issue(%s::bytea)", (raw,))
                published = ml_ledger.publish_external_forecast(prepared, archive=self.archive)
                with self.role("receipt_verifier"):
                    for expected in ("reconciled", "duplicate_noop"):
                        result = ml_ledger.reconcile_archived_receipt_to_ledger(
                            self.db, archive=self.archive, receipt_key=published["receipt_key"])
                        self.assertEqual(result["status"], expected)
            stored = self.db.execute("""SELECT system_id, grid_rows, grid_cols, tail_policy,
                     home_xi_observation_id,away_xi_observation_id,lineup_snapshot_sha256
                FROM ml_shadow.forecast_issues WHERE opportunity_id=%s""", (opp["opportunity_id"],)).fetchall()
            self.assertCountEqual(stored, [(a["system_id"], n, n, a["tail_policy"], info["home_xi_observation_id"],
                                             info["away_xi_observation_id"], info["lineup_snapshot_sha256"])
                                            for a, n in ((ch, 17), (inc, 11))])
            self.settle(opp)

    def test_gate_d_complete_15_step_prospective_lifecycle(self):
        # 1. Register exact fixtures. The two primary windows are 47 hours apart,
        # so use separate live fixtures for J2 and T60 without forging a clock.
        with self.assertRaises(ml_ledger.LedgerValidationError):
            self.opportunity(date_only=True)
        for override in (dict(target_issue_at=self.start), dict(window_open_at=self.start),
                         dict(early_tolerance=ONE_SECOND)):
            with self.assertRaises(ml_ledger.LedgerValidationError):
                self.opportunity(**override)
        j2 = self.opportunity("J2")
        self.observe(j2, "home")
        self.observe(j2, "away")

        # 2. No target lineup in J2, despite both observations. Bind a distinct input to each release.
        inc_args, ch_args = self.paired_inputs(j2)
        self.assertEqual(ch_args["lineup_info"]["home_starters"], ())
        inc, ch = self.issue(inc_args), self.issue(ch_args)
        for result, args in [(inc, inc_args), (ch, ch_args)]:
            self.assertEqual(result["status"], "issued")
            self.assertLessEqual(result["issued_at"], j2["target_issue_at"])
            row = self.db.execute("""SELECT src.source_revision,src.content_sha256,i.input_manifest_sha256,
                        i.issued_at,i.record_sha256,i.filter_state_uri
                FROM ml_shadow.forecast_issues i JOIN ml_shadow.snapshot_sources src ON src.snapshot_id=i.input_snapshot_id
                WHERE issue_id=%s AND source_kind='forecast_input'""", (result["issue_id"],)).fetchone()
            self.assertEqual(row[:5], (f"{j2['opportunity_id']}/{args['release_id']}", row[2], row[2],
                                       result["issued_at"], result["record_sha256"]))
            self.assertTrue(row[5].startswith("file:"))
            self.assertEqual(hashlib.sha256((self.root / f"inputs/{row[2].hex()}.json").read_bytes()).digest(), row[2])

        # 3-4. Two operational fallbacks for one missing away XI.
        t60 = self.opportunity(target=self.now() + timedelta(seconds=2))
        self.observe(t60, "home")
        inc_fallback, fallback = self.paired_inputs(t60)
        self.assertEqual(fallback["lineup_info"]["home_xi_status"], "confirmed")
        self.assertEqual(fallback["lineup_info"]["away_xi_status"], "fallback_missing")
        f_inc, f_ch = self.issue(inc_fallback), self.issue(fallback)
        for result in (f_inc, f_ch):
            self.assertEqual((result["status"], result["fallback_code"]), ("fallback_issued", "MISSING_CONFIRMED_XI"))

        # 5-6. Late XI opens a separate supplemental key. The first receipt survives.
        self.db.execute("SELECT pg_sleep_until(%s)", (t60["target_issue_at"],))
        late = self.now()
        self.observe(t60, "away", received=late)
        with self.role("writer"):
            supp = ml_ledger.register_supplemental_confirmed_xi_opportunity(
                self.db, primary_t60_opportunity_id=t60["opportunity_id"],
                confirmed_xi_received_at=late, evidence_sha256=_sha("late"))
        extra = self.issue(self.incumbent(supp))
        self.assertEqual(extra["status"], "issued")
        self.assertNotEqual(extra["receipt_key"], f_inc["receipt_key"])
        self.assertNotEqual(extra["issue_id"], f_inc["issue_id"])

        # 7. The retry changes worker and compute time only.
        retry = self.issue(dict(inc_args, worker_id="second", attempt_no=2))
        self.assertEqual((retry["status"], retry["record_sha256"]), ("duplicate_noop", inc["record_sha256"]))

        # 8. Two independent workers see exactly one first publication.
        missed = self.opportunity()
        self.event(missed, "missed", CHALLENGER, "INPUT_UNAVAILABLE")
        with self.assertRaises(ml_ledger.LedgerValidationError):
            self.issue(self.challenger(missed))
        race_args = self.incumbent(missed)
        barrier = threading.Barrier(2)

        def worker(n):
            with psycopg.connect(DSN, autocommit=True) as db, db.transaction():
                db.execute("SET LOCAL ROLE vega_ml_writer")
                barrier.wait(timeout=10)
                return ml_ledger.issue_frozen_incumbent(db, worker_id=str(n), **race_args)

        with ThreadPoolExecutor(max_workers=2) as pool:
            race = list(pool.map(worker, (1, 2)))
        self.assertEqual(sorted(r["status"] for r in race), ["duplicate_noop", "fallback_issued"])
        self.assertEqual(race[0]["issue_id"], race[1]["issue_id"])

        # 9-10. Preserve the old row and refuse a second primary after rescheduling.
        old = self.opportunity()
        old_issue = self.issue(self.incumbent(old))
        ko = old["ko"] + timedelta(seconds=10)
        schedule = self.schedule(old["match_id"], ko)
        with self.role("writer"):
            rep = ml_ledger.register_postponement_replacement(
                self.db, old_opportunity_id=old["opportunity_id"], new_schedule_revision=schedule["schedule_revision"],
                new_kickoff_at=ko, new_schedule_snapshot_sha256=schedule["schedule_hash"])
        with self.assertLogs("vega.ml_ledger", "ERROR"), self.assertRaises(ml_ledger.DuplicateConflictError):
            self.issue(self.incumbent(rep))
        complete = self.opportunity()
        for side in ("home", "away"):
            self.observe(complete, side)
        inc_complete, confirmed = self.paired_inputs(complete)
        self.assertTrue(confirmed["lineup_info"]["xi_complete"])
        self.issue(confirmed)
        self.issue(inc_complete)

        # 11-12. Outcomes and independent benchmarks remain evaluator-only.
        for table in ("match_outcomes", "forecast_benchmark_odds", "forecast_benchmark_predictions", "forecast_evaluations"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.role("inference"):
                self.db.execute(f"SELECT 1 FROM ml_shadow.{table} LIMIT 1")
        for opp in (j2, t60, missed, complete):
            self.assertTrue(self.settle(opp, (11, 1))["inserted"])
            with self.role("evaluator"):
                terms = dict(season_id=2026, match_id=opp["match_id"], horizon=opp["horizon"],
                             captured_at=opp["target_issue_at"])
                self.assertTrue(ml_ledger.record_benchmark_odds(
                    self.db, **terms, bookmaker="pinnacle", odds_home=2.05, odds_draw=3.45, odds_away=3.80)["inserted"])
                self.assertTrue(ml_ledger.record_benchmark_prediction(
                    self.db, **terms, provider="pannadata", p_home=.47, p_draw=.27, p_away=.26)["inserted"])

        # 13. Rebuild both J2 grids from the exact archived inputs, including the native tails.
        with self.role("evaluator"):
            for result, size in [(inc, 11), (ch, 17)]:
                inputs = json.loads((self.root / f"inputs/{result['input_manifest_sha256'].hex()}.json").read_bytes())
                grid = (_make_poisson_grid(*inputs["rates"], 17) if size == 17
                        else ml_ledger.compute_frozen_forecast_v4_grid(**inputs["state"]))
                if size == 11:
                    self.assertEqual(inputs["state"]["lineup_home_delta_elo"], 0.)
                replay = ml_ledger.verify_deterministic_replay(
                    self.db, issue_id=result["issue_id"], replayed_grid=grid, archive=self.archive)
                self.assertEqual((replay["verified"], replay["grid_size"]), (True, size))
                self.assertTrue((self.root / f"replay-results/{result['receipt_sha256'].hex()}.json").is_file())
            with self.assertRaises(ml_ledger.ReplayMismatchError):
                ml_ledger.verify_deterministic_replay(
                    self.db, issue_id=ch["issue_id"], replayed_grid=_make_poisson_grid(1.61, 1.05, 17),
                    archive=self.archive)

        # 14. Even the owner cannot mutate or delete the original.
        for stmt in ("UPDATE ml_shadow.forecast_issues SET p_home=.99", "DELETE FROM ml_shadow.forecast_issues"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.role("writer"):
                self.db.execute(stmt + " WHERE issue_id=%s", (old_issue["issue_id"],))
            with self.assertRaises(psycopg.errors.RestrictViolation), self.db.transaction():
                self.db.execute(stmt + " WHERE issue_id=%s", (old_issue["issue_id"],))

        # 15. Active replacement is unissued. Neither superseded nor supplemental enters primary scores.
        self.opportunity(target=self.start + timedelta(days=10))
        ev = self.evaluate()
        self.assertEqual(ev["common_support_version"], "0..10+-v1")
        for system, issues, falls, misses in ((CHALLENGER, 2, 1, 2), (INCUMBENT, 3, 2, 1)):
            d = ev["denominators"][system]
            self.assertEqual((d["all_eligible_opportunities"], d["all_successful_issues"],
                              d["confirmed_xi_t60_cases"], d["operational_fallback_cases"], d["missed_cases"],
                              d["postponed_or_superseded_cases"], d["paired_common_cases"]),
                             (4, issues, 1, falls, misses, 1, 1))
            cohorts = ev["scores"][system]
            for name in ("all_successful_issues", "confirmed_xi_t60_cases", "operational_fallback_cases",
                         "paired_common_cases"):
                summary = cohorts[name]
                self.assertEqual(summary["n"], d[name])
                self.assertGreater(summary["brier_1x2"], 0)
                self.assertGreater(summary["ll_score_native"], 0)
                self.assertTrue(0 <= summary["top_label_ece_10"] <= 1)
            self.assertEqual(cohorts["paired_common_cases"], cohorts["confirmed_xi_t60_cases"])
        self.assertEqual(ev["denominators"][CHALLENGER]["missed_by_reason"],
                         {"INPUT_UNAVAILABLE": 1, "NO_ISSUE_BY_DEADLINE": 1})
        self.assertEqual(ev["paired"]["jointly_evaluated"], 1)
        self.assertFalse(ev["paired"]["ll_1x2"]["b14d"]["boot_available"])
        self.assertEqual(self.evaluate("J2")["paired"]["jointly_evaluated"], 1)
        rows = self.db.execute("""SELECT i.grid_rows,e.included_in_primary,e.ll_score_common_11,e.ll_score_native
            FROM ml_shadow.forecast_evaluations e JOIN ml_shadow.forecast_issues i USING (issue_id)
            WHERE i.opportunity_id=%s ORDER BY grid_rows""", (complete["opportunity_id"],)).fetchall()
        self.assertEqual([r[:2] for r in rows], [(11, True), (17, True)])
        self.assertEqual(rows[0][2], rows[0][3])
        self.assertNotEqual(rows[1][2], rows[1][3])
        self.assertEqual(self.db.execute("""SELECT count(*) FROM ml_shadow.forecast_evaluations
            WHERE issue_id IN (%s,%s) AND NOT included_in_primary AND ll_1x2 IS NOT NULL""",
            (f_inc["issue_id"], f_ch["issue_id"])).fetchone()[0], 2)
        with self.role("evaluator"):
            day = self.now().date()
            digest = ml_ledger.export_daily_ledger_digest(self.db, for_date=day, archive=self.archive)
            data = (self.root / f"daily-digests/{day}.json").read_bytes()
            self.assertEqual(hashlib.sha256(data).hexdigest(), digest["digest_sha256"])
            self.assertEqual(json.loads(data)["issue_count"], digest["issue_count"])
            self.assertGreaterEqual(digest["issue_count"], 8)
            self.assertEqual(digest, ml_ledger.export_daily_ledger_digest(self.db, for_date=day, archive=self.archive))

        # Exercise the production callback on each actual stored pair, then run
        # both horizons as the provisioned evaluator. Only advance its read clock
        # to the same post-match prefix used by evaluate(), never the issue time.
        with self.db.cursor(row_factory=psycopg.rows.dict_row) as cur:
            for opp in (j2, t60, complete):
                pair = cur.execute("""SELECT * FROM ml_shadow.forecast_issues
                    WHERE opportunity_id=%s ORDER BY system_id=%s DESC""", (opp["opportunity_id"], CHALLENGER)).fetchall()
                self.assertEqual([r["system_id"] for r in pair], [CHALLENGER, INCUMBENT])
                ml_settlement._validate_pair(pair)
        self.assertIsNone(self.db.execute("SELECT FROM pg_roles WHERE rolname='vega_v2_ml_evaluator'").fetchone())
        password = uuid4().hex
        migrate.ensure_logins(self.db, {"V2_ML_EVALUATOR_PASSWORD": password})
        self.addCleanup(self.db.execute, "DROP ROLE vega_v2_ml_evaluator")
        with (psycopg.connect(DSN, user="vega_v2_ml_evaluator", password=password, autocommit=True) as evaluator,
              patch.object(ml_settlement, "_now", return_value=self.start + timedelta(days=4))):
            result = ml_settlement.run(evaluator, experiment_id=self.exp, archive=self.archive, batch_size=1)
            report = json.loads(self.archive.read(result["archive_key"]))
            self.assertEqual(ml_registry.compute_manifest_sha256(report).hex(), result["sha256"])
            for horizon in OFFSETS:
                paired = report["horizons"][horizon]["paired"]
                self.assertEqual(paired["systems"], [CHALLENGER, INCUMBENT])
                self.assertEqual(paired["jointly_evaluated"], 1)

    def test_published_incumbent_markets_roundtrip_exactly_through_postgres(self):
        # A second summation order can change the stored 1X2 values by a few
        # ULPs even when every archived grid cell is bit-identical.
        for horizon, neutral, scale in product(("J2", "T60"), (False, True), (1., 2.)):
            opp = self.opportunity(horizon)
            if horizon == "T60":
                for side in ("home", "away"):
                    self.observe(opp, side)
            args = dict(self.incumbent(opp), neutral=neutral, home_elo=1800, away_elo=1400, home_scale=scale)
            result = self.issue(args)
            h, a = (1825, 1385) if horizon == "T60" else (1800, 1400)
            ref = forecast.forecast_with(_FROZEN_MODEL, (_FROZEN_MODEL["rho"], scale, 1.), h, a, neutral)
            row = self.db.execute("""SELECT p_home,p_draw,p_away FROM ml_shadow.forecast_issues
                                    WHERE issue_id=%s""", (result["issue_id"],)).fetchone()
            self.assertEqual(row, (ref["home"], ref["draw"], ref["away"]))
            grid = forecast.score_grid(ref["home_goals"], ref["away_goals"], _FROZEN_MODEL["rho"])
            with self.role("evaluator"):
                ml_ledger.verify_deterministic_replay(
                    self.db, archive=self.archive, issue_id=result["issue_id"], replayed_grid=grid, tol=0)

    def test_deadline_crossed_while_computing_rejected_by_python_and_postgres(self):
        # A valid bound candidate from the very same opportunity isolates the time check.
        target = self.now() + timedelta(seconds=2)
        opp = self.opportunity("J2", target=target)
        args = self.challenger(opp)
        start = args["computed_at"]
        self.assertTrue(opp["window_open_at"] <= start < target)
        with self.role("writer"):
            prepared = ml_ledger.prepare_forecast(self.db, **args)
        finish = target + ONE_SECOND
        self.db.execute("SELECT pg_sleep_until(%s)", (finish,))
        with self.assertRaisesRegex(psycopg.errors.CheckViolation, "issuance window"), self.role("writer"):
            self.db.execute("""SELECT issue_id FROM ml_shadow.admit_forecast_issue(
                jsonb_populate_record(NULL::ml_shadow.forecast_issues,%s::jsonb))""",
                (json.dumps(dict(prepared["candidate"], computed_at=finish.isoformat())),))
        with self.role("writer"):
            with self.assertRaisesRegex(ml_ledger.LedgerValidationError, "deadline"):
                ml_ledger.issue_forecast(self.db, **dict(args, issued_at=start, computed_at=finish))
        self.assertEqual(self.db.execute("""SELECT system_id, reason_code FROM ml_shadow.forecast_opportunity_events
            WHERE opportunity_id=%s AND event_type='missed'""", (opp["opportunity_id"],)).fetchall(),
                         [(CHALLENGER, "DEADLINE_EXCEEDED")])
        self.assertFalse((self.root / "receipts").exists())
        self.assertEqual(self.evaluate("J2", evaluation_as_of=self.now())["denominators"][CHALLENGER]["missed_cases"], 0)

    def test_divergence_alarms_on_every_provenance_change_and_preserves_xmin(self):
        opp = self.opportunity("J2")
        args = self.challenger(opp)
        first = self.issue(args)
        sql = "SELECT xmin::text,record_sha256 FROM ml_shadow.forecast_issues WHERE issue_id=%s"
        before = self.db.execute(sql, (first["issue_id"],)).fetchone()
        self.assertEqual(self.issue(args)["status"], "duplicate_noop")
        changes = [dict(release_id=self.releases[INCUMBENT]), dict(feature_vector_sha256=_sha("other")),
                   dict(input_manifest_sha256=_sha("other")), dict(input_snapshot_id=uuid4()),
                   dict(identity_map_sha256=_sha("new-map")), dict(filter_state_sha256=_sha("other")),
                   dict(calibration_sha256=_sha("other")), dict(grid=_make_poisson_grid(1.9, .9, 17)),
                   dict(input_manifest={"changed": True}), dict(missing_sources=["new"]),
                   dict(latest_observation_at=self.start - ONE_SECOND)]
        with self.role("writer"):
            for change in changes:
                with self.subTest(field=next(iter(change))), self.assertLogs("vega.ml_ledger", "ERROR"):
                    with self.assertRaises(ml_ledger.DuplicateConflictError):
                        ml_ledger.issue_forecast(self.db, **(args | change))
        self.assertEqual(before, self.db.execute(sql, (first["issue_id"],)).fetchone())
        self.assertEqual(self.db.execute("""SELECT count(*) FROM ml_shadow.forecast_attempts
            WHERE opportunity_id=%s AND outcome='failed' AND error_code='DUPLICATE_CONFLICT'""",
            (opp["opportunity_id"],)).fetchone()[0], len(changes))

    def test_terminal_events_withdrawals_and_zero_issue_system(self):
        future = self.opportunity(target=self.start + timedelta(days=8))
        for kind in ("cancelled", "superseded_schedule", "closed"):
            opp = self.opportunity()
            self.event(opp, kind)
            with self.assertRaises(ml_ledger.LedgerValidationError):
                self.issue(self.incumbent(opp))
        withdrawn = self.opportunity()
        self.observe(withdrawn, "home")
        self.observe(withdrawn, "away")
        stale = self.challenger(withdrawn)
        self.observe(withdrawn, "home", "withdrawn")
        with self.assertRaises((ml_ledger.LedgerValidationError, psycopg.errors.CheckViolation)):
            self.issue(stale)
        fallback = self.issue(self.incumbent(withdrawn))
        self.assertEqual(fallback["status"], "fallback_issued")
        ev = self.evaluate()
        d = ev["denominators"][CHALLENGER]
        self.assertEqual((d["all_eligible_opportunities"], d["all_successful_issues"], d["missed_cases"],
                          d["postponed_or_superseded_cases"], d["cancelled"]), (2, 0, 2, 1, 1))
        self.assertEqual(d["paired_common_cases"], 0)
        self.assertIsNone(ev["scores"][CHALLENGER]["all_successful_issues"]["top_label_ece_10"])
        self.assertIsNone(ev["paired"]["ll_1x2"]["b14d"]["ci_high"])
        self.assertLess(self.start + timedelta(days=4), future["target_issue_at"])

    def test_trusted_external_publication_survives_lost_mirror_and_rejects_tampering(self):
        opp = self.opportunity("J2", target=self.now() + timedelta(seconds=2))
        args = self.challenger(opp)
        with self.role("writer"):
            prepared = ml_ledger.prepare_forecast(self.db, **args)
        # Publication has no database connection and the receipt exists before any mirror call.
        published = ml_ledger.publish_external_forecast(prepared, archive=self.archive)
        key = published["receipt_key"]
        self.assertEqual(key, f"receipts/{self.exp}/2026-{opp['match_id']}/J2/{CHALLENGER}.json")
        original = (self.root / key).read_bytes()
        self.assertEqual(hashlib.sha256(original).digest(), published["receipt_sha256"])
        self.assertLessEqual(published["issued_at"], opp["target_issue_at"])
        # A concurrent publisher must never silently replace the first model or its stamp.
        alternative = dict(prepared, candidate=dict(prepared["candidate"], feature_vector_sha256="\\x" + "ef"*32))
        with self.assertLogs("vega.ml_ledger", "ERROR"), self.assertRaises(ml_ledger.DuplicateConflictError):
            ml_ledger.publish_external_forecast(alternative, archive=self.archive)

        def mirror(conn, archive=self.archive):
            return ml_ledger.reconcile_archived_receipt_to_ledger(conn, archive=archive, receipt_key=key)

        for role in ("writer", "inference", "evaluator"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.role(role):
                mirror(self.db)
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.role(role):
                self.db.execute("SELECT secret FROM ml_shadow.receipt_keys")
        # A real PostgreSQL backend dies after executing the mirror, before COMMIT.
        with self.assertRaises(psycopg.OperationalError):
            with psycopg.connect(DSN) as victim:
                victim.execute("SET LOCAL ROLE vega_ml_receipt_verifier")
                lost = mirror(victim)
                self.db.execute("SELECT pg_terminate_backend(%s,5000)", (victim.info.backend_pid,))
                victim.commit()
        self.assertIsNone(self.db.execute("SELECT 1 FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                         (opp["opportunity_id"],)).fetchone())
        self.db.execute("SELECT pg_sleep_until(%s)", (opp["target_issue_at"] + ONE_SECOND,))
        retry = ml_ledger.publish_external_forecast(prepared, archive=self.archive)
        self.assertEqual(retry, dict(published, status="duplicate_noop"))
        # A regular worker retry during the outage must not create a spurious
        # deadline miss that would prevent the verifier from restoring this receipt.
        pending = self.issue(args)
        self.assertEqual((pending["status"], pending["mirror_pending"], pending["issued_at"]),
                         ("duplicate_noop", True, published["issued_at"]))
        # A different signer can forge internally consistent JSON, but not the DB's pinned MAC.
        bogus = ml_ledger.LocalReceiptArchive(self.directory / "bogus", key_id="local-test", secret=os.urandom(32))
        bogus.put(key, original)
        with self.assertRaises(ml_ledger.ArchiveIntegrityError), self.role("receipt_verifier"):
            mirror(self.db, bogus)
        with self.assertRaises(psycopg.errors.CheckViolation), self.role("receipt_verifier"):
            forged = dict(json.loads(original), signature=_sha("bad").hex())
            self.db.execute("SELECT issue_id FROM ml_shadow.admit_forecast_issue(%s::bytea)",
                            (ml_registry.canonical_manifest_bytes(forged),))
        with self.role("receipt_verifier"):
            result = mirror(self.db)
            self.assertEqual(mirror(self.db)["status"], "duplicate_noop")
        self.assertEqual(result["record_sha256"], lost["record_sha256"])
        self.assertEqual(result["issued_at"], published["issued_at"])
        self.assertEqual(result["grid_sha256"], ml_grid.encode_score_grid(args["grid"])[1])
        self.assertEqual((self.root / key).read_bytes(), original)
        row = self.db.execute("""SELECT issued_at,grid_sha256,input_manifest_sha256,mirrored_at,receipt_sha256
            FROM ml_shadow.forecast_issues JOIN ml_shadow.forecast_receipt_mirrors USING(issue_id)
            WHERE issue_id=%s""", (result["issue_id"],)).fetchone()
        self.assertEqual(row[:3], (published["issued_at"], result["grid_sha256"], args["input_manifest_sha256"]))
        self.assertGreater(row[3], opp["target_issue_at"])
        self.assertEqual(row[4], published["receipt_sha256"])
        with self.role("evaluator"):
            ml_ledger.verify_deterministic_replay(self.db, archive=self.archive, issue_id=result["issue_id"],
                                                  replayed_grid=args["grid"])
        with self.assertRaises(ml_ledger.ArchiveIntegrityError):
            self.archive.put(key, b"{}")
        self.assertEqual((self.root / key).read_bytes(), original)
        with self.assertRaises(ValueError):
            self.archive.put("../escaped.json", b"{}")
        (self.root / key).write_bytes(original.replace(b"matchnet_v51", b"another_name"))
        with self.assertRaises(ml_ledger.ArchiveIntegrityError), self.role("receipt_verifier"):
            mirror(self.db)

    def test_archive_failure_rolls_back_issue_and_daily_digest_is_read_back(self):
        args = self.challenger(self.opportunity("J2"))
        with patch.object(self.archive, "put", side_effect=OSError("disk full")):
            with self.assertRaises(OSError):
                self.issue(args)
        self.assertFalse(self.db.execute("SELECT 1 FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                         (args["opportunity_id"],)).fetchone())
        self.issue(args)
        with self.role("evaluator"), patch.object(self.archive, "read", return_value=b"damaged"):
            with self.assertRaises(ml_ledger.ArchiveIntegrityError):
                ml_ledger.export_daily_ledger_digest(self.db, archive=self.archive, for_date=self.now().date())

    def test_research_scoring_at_zero_probability_is_separate_from_archived_grid(self):
        # MatchNet v5 clips score probabilities at 1e-12 and markets at 1e-6,
        # renormalizing 1X2 only for scoring. Preserve the actual zeroes on disk.
        j2 = self.opportunity("J2")
        grid = [[float(i == j == 0) for i in range(17)] for j in range(17)]
        inc, ch = self.paired_inputs(j2)
        issue = self.issue(dict(ch, grid=grid))
        self.issue(inc)
        self.settle(j2, (2, 1))
        scores = self.evaluate("J2")["scores"][CHALLENGER]["paired_common_cases"]
        self.assertAlmostEqual(scores["ll_1x2"], -math.log(1e-6 / 1.000002), places=12)
        self.assertAlmostEqual(scores["top_label_ece_10"], 1 / 1.000002, places=12)
        self.assertAlmostEqual(scores["ll_score_common_11"], -math.log(1e-12), places=12)
        for key in ("ll_ou25", "ll_btts"):
            self.assertAlmostEqual(scores[key], -math.log(1e-6), places=12)
        with self.role("evaluator"):
            ml_ledger.verify_deterministic_replay(
                self.db, archive=self.archive, issue_id=issue["issue_id"], replayed_grid=grid)

    def test_manifest_cannot_cross_fixture_or_horizon(self):
        j2 = self.opportunity("J2")
        args = self.challenger(j2)
        for field in (dict(match_id=j2["match_id"]+1), dict(horizon="T60"),
                      dict(kickoff=(j2["ko"]+ONE_SECOND).isoformat()), dict(home_team_id=102)):
            inputs = args["input_manifest"] | field
            with self.subTest(field=field), self.assertRaises(ml_ledger.LedgerValidationError):
                self.issue(dict(args, input_manifest=inputs,
                                input_manifest_sha256=ml_registry.compute_manifest_sha256(inputs)))
        self.assertFalse((self.root / "receipts").exists())

    def test_receipt_recovers_snapshot_after_lost_writer_commit(self):
        # A writer can lose its own transaction after durable publication. In that case
        # even the snapshot binding may have rolled back along with the admitted issue.
        args = self.challenger(self.opportunity("J2"))
        with self.db.transaction(force_rollback=True):
            original = self.issue(args)
        self.assertIsNone(self.db.execute("SELECT snapshot_id FROM ml_shadow.input_snapshots WHERE snapshot_id=%s",
                                         (args["input_snapshot_id"],)).fetchone())
        with self.role("receipt_verifier"):
            restored = ml_ledger.reconcile_archived_receipt_to_ledger(
                self.db, archive=self.archive, receipt_key=original["receipt_key"])
        for field in ("issue_id", "issued_at", "grid_sha256", "record_sha256", "receipt_sha256"):
            self.assertEqual(restored[field], original[field])
        self.assertEqual(self.issue(args)["status"], "duplicate_noop")
        with self.role("evaluator"):
            ml_ledger.verify_deterministic_replay(
                self.db, archive=self.archive, issue_id=original["issue_id"], replayed_grid=args["grid"])

    def test_signed_t60_recovery_after_loss_of_snapshot_and_identity_binding(self):
        opp = self.opportunity()
        for side in ("home", "away"):
            self.observe(opp, side)
        args = self.challenger(opp)
        query = "SELECT count(*) FROM ml_shadow.opta_identity_mappings WHERE identity_map_sha256=%s"
        with self.db.transaction(force_rollback=True):
            original = self.issue(args)
        self.assertEqual(self.db.execute(query, (args["identity_map_sha256"],)).fetchone(), (0,))
        with self.role("receipt_verifier"):
            recovered = ml_ledger.reconcile_archived_receipt_to_ledger(
                self.db, archive=self.archive, receipt_key=original["receipt_key"])
        self.assertEqual(recovered["record_sha256"], original["record_sha256"])
        self.assertEqual(self.db.execute(query, (args["identity_map_sha256"],)).fetchone(), (22,))

    def test_pg18_batched_settlement_30000_fixtures_parity_plan_and_noop(self):
        # Historical planner fixture only. Two live, validated native issues supply the
        # exact row shapes. Owner COPY shifts their clocks across a season in a rolled
        # back transaction. Runtime writers have no COPY or direct INSERT permission.
        import tempfile

        seed = self.opportunity("J2")
        for args in self.paired_inputs(seed):
            self.issue(args)
        x = self.db.execute
        with self.db.transaction(force_rollback=True):
            x("SET LOCAL work_mem='4MB'")
            x("""INSERT INTO ml_shadow.forecast_opportunities
                (opportunity_id,experiment_id,season_id,match_id,competition_id,universe,schedule_revision,
                 scheduled_kickoff_at,horizon,target_issue_at,window_open_at,eligibility_rule_sha256,
                 schedule_snapshot_sha256)
                SELECT gen_random_uuid(),%s,2026,1000000+i,61,'men',1,ts+interval '48 hours','J2',
                       ts,ts-%s,%s,%s FROM generate_series(1,30000) i
                CROSS JOIN LATERAL (SELECT %s::timestamptz+i*interval '8 minutes' AS ts) d""",
              (self.exp, TOLERANCE, _sha("rule"), _sha("snapshot"), self.start - timedelta(days=190)))
            with self.db.cursor() as cur, tempfile.TemporaryFile() as staging:
                with cur.copy("""COPY (
                    SELECT f.* FROM ml_shadow.forecast_opportunities o
                    CROSS JOIN ml_shadow.forecast_issues seed
                    CROSS JOIN LATERAL jsonb_populate_record(seed,jsonb_build_object(
                        'issue_id',gen_random_uuid(),'opportunity_id',o.opportunity_id,'match_id',o.match_id,
                        'idempotency_key',o.match_id::text||seed.system_id,
                        'issued_at',o.target_issue_at,'recorded_at',o.target_issue_at,'computed_at',o.window_open_at,
                        'latest_observation_at',o.window_open_at,'latest_available_at',o.window_open_at)) f
                    WHERE seed.opportunity_id=%s AND o.experiment_id=%s AND o.match_id>1000000
                    ) TO STDOUT WITH (FORMAT binary)""", (seed["opportunity_id"], self.exp)) as reader:
                    for part in reader:
                        staging.write(part)
                staging.seek(0)
                with cur.copy("COPY ml_shadow.forecast_issues FROM STDIN WITH (FORMAT binary)") as writer:
                    while chunk := staging.read(262144):
                        writer.write(chunk)
            x("""INSERT INTO ml_shadow.forecast_opportunity_events
                (opportunity_id,event_type,reason_code,recorded_at,evidence_sha256)
                SELECT opportunity_id,'registered','registered',window_open_at,eligibility_rule_sha256
                FROM ml_shadow.forecast_opportunities WHERE experiment_id=%s AND match_id>1000000""", (self.exp,))
            x("""INSERT INTO ml_shadow.match_outcomes
                (season_id,match_id,outcome_revision,source,status,home_goals_90,away_goals_90,
                 regulation_complete,observed_at,source_hash)
                SELECT 2026,1000000+i,1,'test','finished',i/1500 %% 4,i %% 3,true,%s,%s
                FROM generate_series(1,30000) i""", (self.start, _sha("historical")))
            for table in ("forecast_opportunities", "forecast_issues", "forecast_opportunity_events", "match_outcomes"):
                x(f"ANALYZE ml_shadow.{table}")
            as_of = self.now()
            params = dict(experiment=self.exp, horizon="J2", as_of=as_of, systems=[CHALLENGER, INCUMBENT],
                          after_target=self.start - timedelta(days=98), after_id=uuid4(), limit=128)
            sql = ml_ledger.EVALUATION_PAGE_SQL
            plan = x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, params).fetchone()[0][0]["Plan"]
            if path := os.environ.get("VEGA_RUNTIME_PLAN_PATH"):
                Path(path).write_text(json.dumps(dict(plan=plan), indent=2))
            self.assertEqual(plan["Actual Rows"], 256)

            def check(node):
                self.assertEqual(node["Temp Written Blocks"], 0)
                self.assertLessEqual((node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"],
                                     1024, node.get("Relation Name"))
                for child in node.get("Plans", []):
                    check(child)

            check(plan)
            # Original unbatched selection restricted to exactly the same mature page.
            reference = """SELECT o.opportunity_id,i.issue_id,i.system_id,i.grid_sha256,m.outcome_id
                FROM (SELECT * FROM ml_shadow.forecast_opportunities
                      WHERE experiment_id=%(experiment)s AND horizon=%(horizon)s AND opportunity_kind='primary'
                      AND (target_issue_at,opportunity_id)>(%(after_target)s,%(after_id)s)
                      AND scheduled_kickoff_at<=%(as_of)s
                      ORDER BY scheduled_kickoff_at,opportunity_id LIMIT %(limit)s) o
                JOIN ml_shadow.forecast_issues i USING(opportunity_id)
                JOIN ml_shadow.match_outcomes m ON m.match_id=o.match_id AND m.season_id=o.season_id"""
            parity = f"""WITH expected AS ({reference}), actual AS (
                SELECT opportunity_id,issue_id,system_id,grid_sha256,outcome_id FROM ({sql}) p)
                (SELECT * FROM expected EXCEPT ALL SELECT * FROM actual)
                UNION ALL (SELECT * FROM actual EXCEPT ALL SELECT * FROM expected)"""
            self.assertIsNone(x(parity, params).fetchone())
            evidence = self.evaluate("J2", evaluation_as_of=as_of, batch_size=128)
            self.assertEqual(evidence["paired"]["jointly_evaluated"], 30000)
            for metric in ("ll_1x2", "ll_score_common_11"):
                pair = evidence["paired"][metric]
                self.assertGreater(pair["b14d"]["n_blocks"], 10)
                self.assertGreater(pair["b7d"]["n_blocks"], 20)
                for interval in pair.values():
                    self.assertLess(interval["ci_low"], interval["ci_high"])
            # Repeat identical settlement and check row versions, including their evaluation clocks.
            probe = """SELECT count(*),bit_xor(hashtextextended((xmin::text,issue_id,evaluated_at)::text,0))
                       FROM ml_shadow.forecast_evaluations WHERE issue_id IN
                       (SELECT issue_id FROM ml_shadow.forecast_issues WHERE experiment_id=%s)"""
            before = x(probe, (self.exp,)).fetchone()
            self.assertEqual(before[0], 60000)
            # Compare a complete page of immutable retry payloads with the indexed
            # evaluations already stored, using the same 4 MB budget as settlement.
            # evaluate() uses a savepoint in this outer fixture transaction,
            # so its SET LOCAL ROLE is still active. Only the owner can ANALYZE.
            x("RESET ROLE")
            x("ANALYZE ml_shadow.forecast_evaluations")
            x("SET LOCAL ROLE vega_ml_evaluator")
            page = x(f"SELECT issue_id,outcome_id FROM ({sql}) p", params).fetchall()
            keys = dict(ids=[r[0] for r in page], outcomes=[r[1] for r in page], version=evidence["evaluation_version"])
            retry_sql = ml_evaluation._RETRY_PAGE
            retry_plan = x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + retry_sql, keys).fetchone()[0][0]["Plan"]
            self.assertEqual(retry_plan["Actual Rows"], 256)
            check(retry_plan)
            self.assertIsNone(x(f"""WITH actual AS ({retry_sql}), expected AS (
                SELECT issue_id,outcome_id,evaluation_version,included_in_primary,inclusion_reason,
                       ll_1x2,ll_score_common_11,ll_score_native,ll_ou25,ll_btts,brier_1x2
                FROM ml_shadow.forecast_evaluations
                WHERE issue_id=ANY(%(ids)s) AND evaluation_version=%(version)s)
                (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)""",
                keys).fetchone())
            self.assertEqual(evidence, self.evaluate("J2", evaluation_as_of=as_of, batch_size=73))
            self.assertEqual(x(probe, (self.exp,)).fetchone(), before)
            if path := os.environ.get("VEGA_RUNTIME_PLAN_PATH"):
                Path(path).write_text(json.dumps(dict(plan=plan, retry_plan=retry_plan, evaluation=evidence), indent=2))


if __name__ == "__main__":
    unittest.main()
