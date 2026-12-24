"""PR 510 failure modes, written before remediation.

Fail closed on unknown paths, revoked labels even inside otherwise valid objects, missing
or null required fields, conflicting child rows, forged digests and stale permissions.
Exercise real ledger clocks, incomplete or incoherent halftime evidence, sub-threshold
minutes/transfers, March quarantine, self-inclusion, cache collisions and retry writes.
Keep historical and Point 1 releases distinct. Reject unpinned commits and swapped
manifests even with a valid engine receipt. Check report bytes, cohorts and anchor vintages.
Optional sibling checks run pinned research code read-only. Set VEGA_M3_EVIDENCE to
an existing temporary directory to retain PG18 JSON plans and numerical comparisons.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timedelta, timezone
from importlib.util import find_spec
import json
import subprocess
from unittest.mock import patch
import hashlib
import os
from pathlib import Path
import sys
import unittest

from uuid import UUID, uuid4

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
import test_ml_prospective_ledger as ledger  # noqa: E402
import test_ml_lem_profiles_reps as reps  # noqa: E402
import test_ml_lem_atlas_livewp as live  # noqa: E402
import test_ml_shadow_registry as registry  # noqa: E402
from vega import ml_grid, ml_registry, ml_tacticrl, open_matchday_restore  # noqa: E402

m3 = ml_tacticrl

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
_RESEARCH = ROOT.parents[1] / "Agonetic-Research"
if not _RESEARCH.is_dir():
    _RESEARCH = ROOT.parents[1] / "Vega-Prediction"
REFERENCE = Path(os.environ.get("VEGA_M3_REFERENCE_ROOT", _RESEARCH)).resolve()
WORLD = Path("programs/p03_vega_tactic_rl/v3_worldmodel")
HAS_SIBLING = (REFERENCE / ".git").exists() and (REFERENCE / WORLD).is_dir()
HAS_REFERENCE = HAS_SIBLING and find_spec("sklearn") is not None
HISTORICAL_PIN = "8696b4a911d1450dfb351b8b88213b8badf9390e"
PIN = "5f18d3cc3544d7ac92a4ca49c1e632de0fcaee86"
POINT1_REPORTS = {
    "proposal4_virtual_signing_report.json": "60f706aa0a2cefa67c3c8e6c0858777db02e6236bbea93dba7bbbb19263ae2bf",
    "proposal3_ipf_v31_report.json": "ba1518484aabf1633e46f426900d0ec6faa6086bf836b52308c69dc1693e1638",
    "historical_replays_v31.json": "cd43317639d8590097ff7aeca5557da9b9e51651b93517e94d554987c49f4030",
}
_REL_M1 = UUID("20261212-0000-4000-8000-000000000061")
_REL_M2 = UUID("20261212-0000-4000-8000-000000000062")
_REL_M3 = UUID("20261212-0000-4000-8000-000000000063")
_SNAP_ID = UUID("20261212-0000-4000-8000-000000000163")


def _sha(label: str) -> bytes:
    return hashlib.sha256(label.encode("utf-8")).digest()


def _sample_grid(dim: int = 17) -> np.ndarray:
    i = np.arange(dim, dtype=np.float64)[:, None]
    j = np.arange(dim, dtype=np.float64)[None, :]
    g = np.exp(-0.75 * i - 0.90 * j)
    return g / float(np.sum(g))


def _base_cache_inputs(request_type: str, **overrides) -> ml_tacticrl.CacheIdentityInputs:
    defaults = dict(
        request_type=request_type,
        decision_cutoff="T60"
        if request_type == "prematch"
        else ("first-half-whistle" if request_type == "halftime" else "2026-12-12"),
        decision_at=datetime(2026, 12, 12, 14, 0, tzinfo=timezone.utc),
        m1_release_sha256=_sha("m1-v51"),
        m1_snapshot_sha256=_sha("m1-snap"),
        m2_release_sha256=_sha("m2-v51"),
        m2_state_sha256=_sha("m2-state"),
        m3_release_sha256=_sha("m3-v31"),
        capability_manifest_sha256=ml_tacticrl.capability_manifest_sha256(),
        competition_registry_revision="comp-reg-v1",
        feature_schema_version="v3.1",
        match_id=91001 if request_type in ("prematch", "halftime") else None,
        season_id=2026 if request_type in ("prematch", "halftime") else None,
        acting_team_id=501 if request_type in ("prematch", "halftime") else None,
        player_id=77001 if request_type == "signing" else None,
        destination_team_id=502 if request_type == "signing" else None,
        incumbent_player_id=77099 if request_type == "signing" else None,
        event_revision="1" if request_type == "halftime" else None,
    )
    defaults.update(overrides)
    return ml_tacticrl.CacheIdentityInputs(**defaults)


class TacticRLOfflineContractTests(unittest.TestCase):
    def test_two_marginal_ipf_converges_and_verifies_both_margins_below_1e10(self):
        anchor = _sample_grid(9)
        # Introduce a structural zero at (8, 8) and renormalize
        anchor[8, 8] = 0.0
        anchor /= float(np.sum(anchor))

        rng = np.random.default_rng(7)
        branches = np.stack(
            [
                anchor * np.exp(0.35 * rng.standard_normal(anchor.shape)),
                anchor * np.exp(0.35 * rng.standard_normal(anchor.shape)),
                anchor * np.exp(0.35 * rng.standard_normal(anchor.shape)),
            ]
        )
        branches /= branches.sum(axis=(1, 2), keepdims=True)
        pi_b = np.array([0.45, 0.35, 0.20], dtype=np.float64)

        res = ml_tacticrl.solve_two_marginal_ipf(branches, pi_b, anchor)
        self.assertTrue(res.converged)
        self.assertLess(res.row_margin_l1, 1e-10)
        self.assertLess(res.col_margin_l1, 1e-10)
        self.assertEqual(float(res.anchored_factual_grid[8, 8]), 0.0)
        self.assertTrue(np.allclose(res.anchored_branch_grids[:, 8, 8], 0.0))

    def test_halftime_scoreline_accounting_and_wdl_projection_parity(self):
        rem = _sample_grid(9)
        target_wdl = (0.42, 0.31, 0.27)
        proj, kl = ml_tacticrl.project_remaining_grid_to_wdl_anchor(
            rem, target_wdl, home_score_cur=1, away_score_cur=1
        )
        self.assertGreaterEqual(kl, 0.0)
        summary = ml_tacticrl.summarize_scoreline_grid(proj, home_score_cur=1, away_score_cur=1)
        self.assertAlmostEqual(summary["p_win"], 0.42, places=12)
        self.assertAlmostEqual(summary["p_draw"], 0.31, places=12)
        self.assertAlmostEqual(summary["p_loss"], 0.27, places=12)
        # At 1-1 halftime: final 0-0 is impossible, BTTS is certain, final 1-1 == P(dh=0, da=0).
        self.assertEqual(summary["p_0_0"], 0.0)
        self.assertAlmostEqual(summary["p_btts"], 1.0, places=12)
        self.assertAlmostEqual(summary["p_1_1"], float(proj[0, 0]), places=12)

    def test_signing_edges_and_independent_dimensions(self):
        for minutes, status in (
            (1, "INSUFFICIENT_EVIDENCE"),
            (179.9, "INSUFFICIENT_EVIDENCE"),
            (180, "EXPLORATORY"),
            (449, "EXPLORATORY"),
            (450, "SUPPORTED"),
        ):
            for n in (99, 100):
                r = signing(minutes=minutes, n_train_transfers=n)
                d = dimensions(r)
                self.assertEqual(r.decision_status, status)
                self.assertEqual(d["portable_quality"].status, status)
                self.assertEqual(bool(d["portable_quality"].metric_values), minutes >= 180)
                fit = d["immediate_fit"]
                if minutes >= 180 and n >= 100:
                    self.assertEqual(fit.status, "EXPLORATORY")
                    self.assertEqual(fit.metric_values, dict(PRODUCTION, conditional_min_minutes=180))
                else:
                    self.assertEqual((fit.status, fit.metric_values), ("INSUFFICIENT_EVIDENCE", {}))
                for key in ("unlocked_plans", "teammate_redistribution"):
                    self.assertEqual((d[key].status, d[key].metric_values), ("UNAVAILABLE", {}))
        d = dimensions(signing(destination_profile_available=False))
        self.assertEqual(d["portable_quality"].status, "SUPPORTED")
        self.assertEqual(d["immediate_fit"].metric_values, {})
        self.assertEqual(d["adaptation_burden"].metric_values, {})
        for bad in (
            dict(conditional_production={"pred_shots_xg_per_90": 0.5}),
            dict(conditional_production=dict(PRODUCTION, expected_mins_first10=None)),
            dict(conditional_production=dict(PRODUCTION, cond_shots_xg_p90=True)),
            dict(portable_profile=dict(portable_quality_score=0.5, observed_minutes=True)),
            dict(
                portable_profile=dict(
                    portable_quality_score=0.6, observed_minutes=990, role_cohort="DELIBERATE_HOLD"
                )
            ),
            dict(n_train_transfers=100.25),
            dict(n_train_transfers=-1),
        ):
            with self.subTest(bad=bad), self.assertRaises(m3.TacticRLContractError):
                signing(**bad)

    def test_recursively_closed_including_all_revocations_before_sql(self):
        for report in (signing(), missing()):
            for bad in corruptions(report):
                with self.assertRaises(m3.TacticRLContractError):
                    m3.persist_decision_report(None, bad)
        for key in REVOKED:
            for section in ("metric_values", "support_counts", "uncertainty"):
                dim = signing().dimensions[0]
                with self.subTest(key=key, section=section), self.assertRaises(m3.TacticRLContractError):
                    m3.validate_dimension_payload(replace(dim, **{section: {**getattr(dim, section), key: None}}))
        r = signing()
        for change in (
            dict(dimensions=r.dimensions[:-1]),
            dict(dimensions=r.dimensions + (r.dimensions[0],)),
            dict(schema_version="RECOMMENDED_ADJUSTMENT"),
            dict(report_sha256=b"1" * 32),
            dict(capability_manifest_sha256=b"2" * 32),
            dict(decision_status="DELIBERATE_HOLD"),
            dict(event_revision="recommend substitution"),
            dict(input_sha256=_sha("other")),
        ):
            with self.assertRaises(m3.TacticRLContractError):
                m3.validate_decision_report(replace(r, **change))

    def test_no_caller_certification_or_j2_lineups(self):
        self.assertEqual(missing().result_json["normal_management_forecast"], {})
        self.assertEqual(missing().decision_status, "ABSTAIN")
        for cutoff in ("J2", "T60"):
            for extra in (
                dict(anchor_grid_bytes=_sample_grid().tobytes(), anchor_grid_shape=(17, 17)),
                dict(repertoire_probs={"short": 1.0}),
                dict(repertoire_exposure=99.0),
            ):
                with self.assertRaises(m3.TacticRLContractError):
                    missing(cache_inputs=_base_cache_inputs("prematch", decision_cutoff=cutoff), **extra)
        with self.assertRaises(TypeError):
            m3.build_halftime_report(
                conn=None,
                cache_inputs=_base_cache_inputs("halftime"),
                model_release_id=_REL_M3,
                m1_release_id=_REL_M1,
                input_snapshot_id=None,
                input_state={},
                first_half_consistent=True,
            )

    def test_rehashed_graft_and_substituted_engine_output_fail_offline(self):
        # A weak report's cache key must never authenticate stronger evidence.
        weak = signing(minutes=1)
        strong = signing(minutes=450)
        self.assertEqual((weak.decision_status, strong.decision_status), (m3.INSUFFICIENT, "SUPPORTED"))
        with self.assertRaises(m3.TacticRLContractError):
            m3.validate_decision_report(graft(weak, strong))
        for changed in (weak, signing(score=0.9), signing(n_train_transfers=101),
                        signing(conditional_production=dict(PRODUCTION, cond_shots_xg_p90=0.8))):
            # Also swap the envelope and recompute the engine hash. Semantics
            # must be checked even when every supplied checksum agrees.
            bad = replace(changed, input_envelope=strong.input_envelope, input_sha256=strong.input_sha256,
                          request_sha256=strong.request_sha256)
            bad = replace(bad, engine_result_sha256=hashlib.sha256(engine_artifact(bad)).digest())
            with self.assertRaises(m3.TacticRLContractError):
                m3.validate_decision_report(replace(bad, report_sha256=m3._report_digest(bad)))
        prematch = missing()
        for bad in (replace(prematch, acting_team_id=99), replace(prematch, decision_at=strong.decision_at + timedelta(days=1)),
                    replace(prematch, input_envelope=b"{}"), replace(prematch, engine_result_sha256=_sha("other"))):
            with self.assertRaises(m3.TacticRLContractError):
                m3.validate_decision_report(replace(bad, report_sha256=m3._report_digest(bad)))

    def test_content_address_changes_for_all_effective_evidence(self):
        base = _base_cache_inputs("signing")
        samples = [
            signing(score=0.1),
            signing(score=0.8),
            signing(minutes=451),
            signing(n_train_transfers=101),
            signing(destination_profile_available=False),
            signing(input_snapshot_id=uuid4()),
            signing(model_release_id=uuid4()),
            signing(conditional_production=dict(PRODUCTION, cond_def_actions_p90=0)),
            signing(cache_inputs=replace(base, decision_at=base.decision_at + timedelta(seconds=1))),
            signing(
                cache_inputs=replace(
                    base, decision_cutoff="2026-12-11", decision_at=base.decision_at - timedelta(days=1)
                )
            ),
        ]
        for field in (
            "m1_release_sha256",
            "m1_snapshot_sha256",
            "m2_release_sha256",
            "m2_state_sha256",
            "m3_release_sha256",
        ):
            samples.append(signing(cache_inputs=replace(base, **{field: _sha("changed")})))
        assert_distinct(self, samples)
        self.assertEqual(samples[0].request_sha256, signing(score=0.1).request_sha256)
        self.assertEqual(samples[0].report_sha256, signing(score=0.1).report_sha256)
        self.assertNotEqual(
            m3.compute_request_sha256(_base_cache_inputs("halftime")),
            m3.compute_request_sha256(_base_cache_inputs("halftime", event_revision="2")),
        )
        evidence(
            "cache",
            {
                "quality": {str(x): r.request_sha256.hex() for x, r in zip((0.1, 0.8), samples[:2])},
                "distinct": len(samples),
            },
        )

    def test_evidence_digest_is_independently_sensitive_to_each_input(self):
        cache = _base_cache_inputs("signing")
        inputs = dict(
            grid=_sample_grid(),
            digest=_sha("g"),
            player=[0.25, 0.75],
            club=[0.6, 0.4],
            excluded=[1, 4],
            checkpoint={"seq": 1, "features": [0.1]},
            context={"prior": 3},
        )
        base = m3.compute_request_sha256(cache, **inputs)
        for k, v in dict(
            grid=_sample_grid().T,
            digest=_sha("g2"),
            player=[0.3, 0.7],
            club=[0.5, 0.5],
            excluded=[2, 4],
            checkpoint={"seq": 1, "features": [0.11]},
            context={"prior": 4},
        ).items():
            self.assertNotEqual(base, m3.compute_request_sha256(cache, **(inputs | {k: v})))
        self.assertEqual(base, m3.compute_request_sha256(cache, **dict(reversed(inputs.items()))))

    def test_only_historical_and_point1_releases(self):
        self.assertEqual(m3.M3_COMMIT, PIN)
        self.assertEqual(m3.M3_ALLOWED_COMMITS, {HISTORICAL_PIN, PIN})

    @unittest.skipUnless(HAS_SIBLING, "optional Vega-Prediction sibling absent")
    def test_point1_reports_cohorts_and_historical_anchors(self):
        reports = {}
        for name, digest in POINT1_REPORTS.items():
            path = WORLD / "reports" / name
            raw = subprocess.check_output(["git", "-C", str(REFERENCE), "show", f"{PIN}:{path}"])
            self.assertEqual(hashlib.sha256(raw).hexdigest(), digest, name)
            self.assertEqual((REFERENCE / path).read_bytes(), raw, name)
            reports[name] = json.loads(raw)

        signing = reports["proposal4_virtual_signing_report.json"]
        summary = signing["cohort_summary"]
        for cohort in (summary, signing["blind_cohort_audit"], signing["provenance"]["coverage_counts"]):
            totals = cohort["n_blind_transfers_total"], cohort["n_unique_players_total"]
            self.assertEqual(totals, (1675, 1058))
            for split, expected in (("held_out_all", (604, 469)), ("held_out_cond180", (338, 310))):
                counts = cohort["by_split"][split]
                self.assertEqual((counts["n_transfers"], counts["n_unique_players"]), expected, split)

        ipf = reports["proposal3_ipf_v31_report.json"]["vintage_and_quarantine_disclosure"]
        replays = reports["historical_replays_v31.json"]
        prematch = replays["replay_1_prematch_J2_and_T60"]
        halftime = replays["replay_2_halftime_truncated_period1"]["halftime_report"]
        anchors = [r["anchor_disclosure"] for r in (prematch["J2"], prematch["T60"], halftime)]
        for disclosure in (ipf, *anchors):
            self.assertIs(disclosure["historical_replay_only"], True)
            sources = disclosure["cross_model_vintage"]
            self.assertEqual((sources["matchnet"], sources["livewp"]), ("MatchNet v5", "LiveWP v2"))
            self.assertEqual(sources["excluded"], ["MatchNet v5.1", "LiveWP v2.1 Arm 4"])
        self.assertIs(prematch["J2"]["anchor_disclosure"]["j2_decision_time_quarantined"], True)
        evidence("point1", dict(commit=PIN, sha256=POINT1_REPORTS, cohort=summary))

    def test_reviewed_offline_migration(self):
        from vega.migrate import ONLINE

        name = "236_ml_shadow_tacticrl_v31.sql"
        sql = (ROOT / "sql" / name).read_text()
        self.assertIsNone(ONLINE.search(sql))
        self.assertLess(sql.index("SET LOCAL lock_timeout = '3s';"), sql.index("CREATE "))
        self.assertIn(name, open_matchday_restore.REVIEWED_SCHEMAS)
        self.assertIn("ml_shadow.decision_reports", open_matchday_restore.ADDED_DEPENDENCIES)
        for revoked in ("RECOMMENDED_ADJUSTMENT", "DELIBERATE_HOLD"):
            self.assertNotIn(revoked, sql)


PRODUCTION = dict(cond_shots_xg_p90=0.38, cond_prog_passes_p90=5.2, cond_def_actions_p90=1.9)
REVOKED = """RECOMMENDED_ADJUSTMENT DELIBERATE_HOLD tactical_uplift_pts fairValueEur expected_mins_first10
 fair_value_eur recommended_fee_eur transfer_value_eur eur_worth euro_value fee roi market_value
 p_play_any_first10 p_play_180_first10 unconditional_expected_xg_first10 refit_epistemic_sd_mins
 expected_minutes_share recommended_action_id lift_vs_hold_pts lift_vs_normal_mgmt_pts action_id
 mechanism_summary trigger named_roles behavioral_change defensive_consequence exit_condition
 adjusted_forecast historical_analogues_failure refit_epistemic_sd_pts teammate_arrows
 unlocked_tactical_plans opponent_adaptation named_ht_substitution_advice H1 H3 H5 diagnostics
 unknownLabel""".split()


def evidence(name, payload):
    if folder := os.environ.get("VEGA_M3_EVIDENCE"):
        (Path(folder) / f"{name}.json").write_text(json.dumps(payload, indent=2, default=str))


def signing(score=0.1, minutes=450, **kwargs):
    args = dict(
        model_release_id=_REL_M3,
        input_snapshot_id=_SNAP_ID,
        cache_inputs=_base_cache_inputs("signing"),
        portable_profile=dict(portable_quality_score=score, observed_minutes=minutes),
        destination_profile_available=True,
        conditional_production=PRODUCTION,
        n_train_transfers=100,
    )
    return m3.build_signing_report(**(args | kwargs))


def missing(**kwargs):
    return m3.build_prematch_report(
        **(
            dict(model_release_id=_REL_M3, input_snapshot_id=None, cache_inputs=_base_cache_inputs("prematch"))
            | kwargs
        )
    )


def graft(weak, strong):
    bad = replace(strong, input_sha256=weak.input_sha256, request_sha256=weak.request_sha256)
    return replace(bad, report_sha256=m3._report_digest(bad))


def engine_artifact(r):
    # Independent offline producer fixture. In deployment the release admin
    # receives this pin separately, before the cache writer runs.
    return ml_registry.canonical_manifest_bytes(dict(input_sha256=r.input_sha256.hex(), result=r.result_json))


def dimensions(r):
    return {d.dimension: d for d in r.dimensions}


def assert_distinct(case, reports):
    for field in ("request_sha256", "input_sha256"):
        case.assertEqual(len({getattr(r, field) for r in reports}), len(reports))


def corruptions(report):
    """Mutate every object depth, every required key, and allowed scalar slots."""

    def variants(obj):
        if isinstance(obj, dict):
            yield dict(obj, unknown={"deeper": True})
            for k, v in obj.items():
                yield {name: value for name, value in obj.items() if name != k}
                if v is not None:
                    yield dict(obj, **{k: None})
                for variant in variants(v):
                    yield dict(obj, **{k: variant})
        elif isinstance(obj, list):
            yield [*obj, "DELIBERATE_HOLD"]
            yield [{"fairValueEur": 100}]
        else:
            yield "RECOMMENDED_ADJUSTMENT"
            yield {"expected_mins_first10": 880}

    for bad in variants(report.result_json):
        yield replace(report, result_json=bad)
    for k in REVOKED:
        yield replace(report, result_json=dict(report.result_json, **{k: 1.2}))
    for status in ("RECOMMENDED_ADJUSTMENT", "DELIBERATE_HOLD"):
        yield replace(
            report,
            decision_status=status,
            result_json=dict(
                report.result_json,
                decision_status=status,
                recommended_adjustment="change",
                tactical_uplift_pts=1.2,
            ),
        )


def replay_input():
    cp = live._checkpoint()
    state = cp["input_state"]
    state.update(
        home_team_id=10,
        away_team_id=20,
        starting_xi_home=list(range(1, 12)),
        starting_xi_away=list(range(12, 23)),
        bench_home=[24],
        bench_away=[23],
        prior_xgf_home=1.35,
        prior_xgf_away=1.15,
    )
    for i, (ev, tid, pid) in enumerate(zip(state["events"], (16, 17, 18, 1), (8, 15, 16, 8))):
        ev.update(
            event_id=i + 1,
            type_id=tid,
            player_id=pid,
            minute=i + 18,
            second=5,
            team_id=ev.get("team_id", 10),
            qualifier_json='{"31":1}' if tid == 17 else "{}",
        )
    state["events"].append(
        dict(seq=5, event_id=5, period_id=1, type_id=19, team_id=20, minute=20, second=5, player_id=23)
    )
    cp["last_event_seq"] = 5
    return cp


def repertoire_context():
    return dict(
        prior_n_matches=6,
        prior_opp_n_matches=5,
        prior_xgd=0.25,
        def_line_1h=34.0,
        opp1h_buildup_n=19,
        prior_opp_xgd=-0.32,
        **{prefix + c: i + 1 for i, c in enumerate(m3.BUILDUP_CHOICES) for prefix in ("prior_pat_", "pat1h_")},
    )


def weights(model):
    return dict(
        mean=model.scaler.mean_.tolist(),
        scale=model.scaler.scale_.tolist(),
        w_choice=model.w_choice.tolist(),
        w_gate=model.w_gate.tolist(),
        club_offsets={k: v.tolist() for k, v in model.club_offsets.items()},
    )


def reference():
    # Point 1 also uses MatchNet's event clock for the halftime quarantine.
    matchnet = "programs/p02_vega_matchnet"
    subprocess.run(
        ["git", "-C", str(REFERENCE), "diff", "--quiet", PIN, "--", str(WORLD / "*.py"),
         f"{matchnet}/v4/multi_market.py", f"{matchnet}/v2/pure_opta_extractor.py"],
        check=True,
    )
    sys.path.insert(0, str(REFERENCE))
    old = sys.dont_write_bytecode
    try:
        sys.dont_write_bytecode = True
        from programs.p03_vega_tactic_rl.v3_worldmodel import (
            engine,
            signing_engine,
            product_schemas,
            v5_bridges,
            proposal3_ipf_anchoring,
            opportunity_model,
            proposal2_club_repertoire,
        )

        for mod in (engine, signing_engine, product_schemas, v5_bridges, proposal3_ipf_anchoring):
            assert Path(mod.__file__).resolve().parent == (REFERENCE / WORLD).resolve()
        return engine, signing_engine, product_schemas, v5_bridges, proposal3_ipf_anchoring, opportunity_model
    finally:
        sys.dont_write_bytecode = old
        sys.path.pop(0)


def _reference_check(method, *args):
    # #508 measures the importing process's lifetime peak RSS. Keep pandas,
    # sklearn and whole-history research bridges in isolated, read-only runs.
    code = (
        "import sys, json; import test_ml_tacticrl_v31 as t; "
        "check = t.PinnedChecks(); check.setUp(); "
        "print(json.dumps(getattr(check, sys.argv[1])(*json.load(sys.stdin))))"
    )
    job = subprocess.run(
        [sys.executable, "-B", "-c", code, method],
        cwd=ROOT / "tests",
        input=json.dumps(args),
        capture_output=True,
        text=True,
        timeout=180,
    )
    if job.returncode:
        raise AssertionError(job.stderr or f"reference exit {job.returncode}")
    return json.loads(job.stdout.splitlines()[-1])


@unittest.skipUnless(HAS_REFERENCE, "optional pinned Vega-Prediction sibling and scikit-learn required")
class ResearchParityTests(unittest.TestCase):
    def test_exact_ipf_every_returned_field_and_structural_zeros(self):
        _reference_check("check_ipf")

    def test_real_signing_engine_and_product_contract(self):
        _reference_check("check_signing")

    def test_engine_fitted_repertoire_coverage_and_no_j2_profile(self):
        _reference_check("check_repertoire")

    @unittest.skipUnless(all(p.is_file() for p in reps.FILES), "optional verified Family A pair absent")
    def test_real_bridge_transport_after_subtraction_and_march_quarantine(self):
        snap, samples = _reference_check("family_a")
        self.assertEqual(snap, "2025-12-31")
        cases = []
        for inputs, exp in samples:
            got = m3.transport_metrics(*inputs)
            for key, ref in (
                ("transport_value", "transport_value_T"),
                ("adaptation_delta", "adaptation_delta_A"),
                ("state_tv_overlap", "state_overlap_l1"),
                ("sparse_state_exposure", "sparse_state_exposure"),
            ):
                self.assertEqual(got["lem_v5_" + key], exp[ref])
            cases.append(got)
        self.assertEqual(len(cases), 8)
        evidence("family_a", dict(vintage=snap, cases=cases))


class PinnedChecks(unittest.TestCase):
    """Research-side comparisons. The database and its fixtures stay in the parent."""

    def setUp(self):
        self.engine, self.sign, self.schema, self.bridges, self.ipf, self.choice = reference()

    def matchnet(self):
        if not all(
            (self.bridges.DEFAULT_V5_EXPORTS_DIR / n).is_file()
            for n in ("matchnet_v5_exact_grids.npz", "oos_predictions_v5.parquet")
        ):
            return None
        bridge = self.bridges.MatchNetv5AnchorBridge()
        samples = {}
        for horizon in ("J2", "T60"):
            match = next(mid for mid, arm in bridge._exact_grids if arm == f"v5_{horizon}_Unified")
            anchor = bridge.get_anchor(match, as_of_stage=horizon)
            grid = anchor.exact_grid
            samples[horizon] = (
                grid.tolist(),
                bridge.grid_audit[anchor.arm_name],
                self.ipf.summarize_scoreline_grid(grid),
            )
        return samples

    def family_a(self):
        b = self.bridges.LEMv5RepBridge()
        day = "2026-04-01"
        snap = b.latest_valid_snapshot(day)
        cases = []
        for t, r, p in b._parts.loc[snap].index:
            c = b.get_club_role(t, r, day, exclude_player_id=p)
            x = b.get_player(p, day)
            if x is None or c is None or c.n_actions_prior >= b._clubs.loc[(snap, t, r)].n_actions_prior:
                continue
            inputs = [
                x.state_prob.tolist(),
                x.q_exec_state.tolist(),
                x.occ_pc.tolist(),
                int(x.n_actions_prior),
                c.state_prob.tolist(),
            ]
            cases.append((inputs, b.compute_transport_and_adaptation(p, t, r, day)))
            if len(cases) == 8:
                break
        return snap, cases

    def check_ipf(self):
        rng = np.random.default_rng(42)
        errors = []
        for n in (9, 17):
            g = _sample_grid(n)
            g[-1, -1] = 0
            g /= g.sum()
            q = rng.random((3, n, n))
            for w in ([0.5, 0.3, 0.2], [0.0, 0.75, 0.25]):
                expected = self.ipf.solve_two_marginal_ipf(q, w, g)
                got = m3.solve_two_marginal_ipf(q, w, g)
                for k, v in vars(expected).items():
                    np.testing.assert_array_equal(getattr(got, k), v)
                np.testing.assert_allclose(got.joint_star.sum((1, 2)), w, atol=1e-12)
                np.testing.assert_allclose(got.joint_star.sum(0), g, atol=1e-12)
                self.assertEqual(got.anchored_branch_grids[:, -1, -1].sum(), 0.0)
                errors.append([got.row_margin_l1, got.col_margin_l1])
            q[:, 0, 0] = 0
            for fn in (m3.solve_two_marginal_ipf, self.ipf.solve_two_marginal_ipf):
                with self.assertRaises(ValueError):
                    fn(q, w, g)
        evidence("ipf", dict(source=PIN, margins=errors))

    def check_signing(self):
        import pandas as pd

        rng = np.random.default_rng(7)
        bridge = self.bridges.LEMv5RepBridge(Path(self.id().replace(".", "_") + ".missing"))
        cols = {
            *self.sign.PORTABLE_QUALITY_COLS,
            *self.sign.DEST_OPP_COLS,
            *self.sign.INCUMBENT_STYLE_COLS,
            *("pre_" + c for c in self.engine.PLAYER_STYLE_COLS),
            "prior_cum_mins",
            "same_league_move",
            "post_shots_xg_p90",
            "post_prog_passes_p90",
            "post_def_actions_p90",
            "age_at_move",
        }
        df = pd.DataFrame({k: rng.random(100) for k in sorted(cols)})
        df["actual_mins_first10"] = np.resize([0.0, 90.0, 220.0, 340.0], 100)
        df["played_any"] = df.actual_mins_first10 > 0
        df["played_180"] = df.actual_mins_first10 >= 180
        df["dest_team_id"] = np.arange(100) % 11
        df["move_date"] = df["outcome_window_end_date"] = "2023-10-01"
        df["prior_primary_role"] = "FWD"
        df["player_id"] = 77001
        checked = []
        for count in (99, 100):
            model = self.sign.VirtualSigningEngine(lem_bridge=bridge)
            model.fit(df.iloc[:count], n_boot=2)
            for minutes in (1, 179, 180, 449, 450):
                row = df.iloc[0].copy()
                row["prior_cum_mins"] = minutes
                out = model.evaluate_candidate_row(row, decision_date="2026-12-12")
                dims = out["dimensions"]
                profile = dims["portable_quality"]["values"]
                rates = {k: dims["immediate_fit"]["values"][k] for k in PRODUCTION}
                report = signing(
                    portable_profile=profile,
                    n_train_transfers=model.n_train_transfers,
                    conditional_production=rates,
                    destination_context={
                        k: dims["adaptation_burden"]["values"][k]
                        for k in ("same_league_move", "n_same_role_regulars_pre", "incumbent_pre_mins_10m")
                    },
                )
                actual = dimensions(report)
                for k, d in actual.items():
                    self.assertEqual(d.status, dims[k]["status"])
                    if d.status in ("INSUFFICIENT_EVIDENCE", "UNAVAILABLE"):
                        self.assertEqual(d.metric_values, {})
                    else:
                        for name, value in d.metric_values.items():
                            if name != "conditional_min_minutes":
                                self.assertEqual(value, dims[k]["values"][name])
                # The research row has null benchmark-only placeholders. They must never
                # enter the shadow JSON, even when the candidate had enough minutes.
                for key in ("expected_mins_first10", "refit_epistemic_sd_mins", "p_play_any_first10"):
                    self.assertNotIn(key, json.dumps(report.result_json))
                verified = self.schema.SportingDirectorSigningReport(
                    self.engine.SIGNING_SCHEMA_VERSION,
                    "77001",
                    "77001",
                    "502",
                    "77099",
                    "2026-12-12",
                    {k: dict(status=d.status, values=d.metric_values) for k, d in actual.items()},
                    provenance=report.result_json["provenance"],
                    euro_conversion_policy=report.result_json["euro_conversion_policy"],
                )
                self.assertEqual(verified.validate(), [])
                checked.append([minutes, count, report.decision_status, actual["immediate_fit"].metric_values])
        evidence("signing", checked)

    def check_repertoire(self):
        from types import SimpleNamespace
        import pandas as pd

        rng = np.random.default_rng(610)
        engine = self.engine.VegaTacticRLEngine(archive=SimpleNamespace(), anchor_provider=SimpleNamespace())
        trained = self.choice.ConditionalDirichletMultinomialChoiceModel(n_regimes=3, l2_reg=25.0, seed=42)
        trained.fit(rng.normal(size=(64, 15)), rng.integers(1, 20, size=(64, 4)), np.arange(64) % 12)
        engine._repertoire = trained
        ctx = repertoire_context()
        row = pd.Series(
            dict(
                ctx,
                team_id="10",
                is_home=1,
                score_diff_ht=1,
                reds_diff_ht=0,
                **{"prior_opp_pat_" + c: 0 for c in m3.BUILDUP_CHOICES},
            )
        )
        state = SimpleNamespace(decision_stage="prematch_J2", decision_date="2026-10-01")
        self.assertEqual(engine._profile(state, row), {})
        state.decision_stage = "halftime"
        for day, n in (("2025-06-30", 5), ("2025-07-01", 4), ("2025-07-01", 5)):
            state.decision_date = day
            row["prior_opp_n_matches"] = ctx["prior_opp_n_matches"] = n
            expected = engine._profile(state, row).get("expected_2h_buildup_given_pass")
            actual = m3.repertoire_prediction(weights(trained), ctx, day, 10, True, 1, 0)
            if expected is None:
                self.assertIsNone(actual)
            else:
                self.assertEqual(tuple(actual), self.engine.BUILDUP_CHOICES)
                np.testing.assert_allclose(list(actual.values()), list(expected.values()), rtol=0, atol=1e-14)

    def check_halftime(self, result, directory):
        from types import SimpleNamespace
        import pandas as pd

        engine, schema, bridges = self.engine, self.schema, self.bridges
        cp = replay_input()
        state = cp["input_state"]
        match = str(cp["match_id"])
        path = Path(directory) / "p1.parquet"
        # The archive's independent XI check compares Opta IDs directly against the sheets.
        events = pd.DataFrame([dict(e, match_id=match) for e in state["events"]])
        events.astype({"team_id": str, "player_id": str}).to_parquet(path)
        # Drive the actual anchor provider with a historical LiveWP WDL, using the
        # released lagged-XGF fallback in the absence of T60 intensities.
        mn = bridges.MatchNetv5AnchorBridge(Path(directory) / "missing")
        lwp = bridges.LiveWPv2AnchorBridge(Path(directory) / "missing")
        lwp._ht_by_mid[match] = bridges.LiveWPv2HalftimeAnchor(
            match, "dev2", "45m_HT", 46.0, 1, False, 0.68, 0.20, 0.12, 0.6, 0.2, 0.2
        )
        sides = []
        sheets = []
        for side, team in (("home", 10), ("away", 20)):
            sides.append(
                dict(
                    match_id=match,
                    side=side,
                    team_id=str(team),
                    opp_team_id=str(30 - team),
                    team_name=side,
                    opp_team_name="opponent",
                    competition="EPL",
                    season="2026",
                    match_date="2026-10-01",
                    prior_xgf=1.35,
                    prior_opp_xgf=1.15,
                    prior_n_matches=4,
                    prior_opp_n_matches=4,
                    home_goals_ht=1,
                    away_goals_ht=0,
                    active_ht_ids=",".join(map(str, state["active_xi_" + side])),
                    **{prefix + c: 0.0 for prefix in ("prior_pat_", "prior_opp_pat_") for c in m3.BUILDUP_CHOICES},
                )
            )
            for starter, key in ((True, "starting_xi_"), (False, "bench_")):
                sheets.extend(
                    dict(match_id=match, team_id=str(team), player_id=str(pid), is_starter=starter)
                    for pid in state[key + side]
                )
        archive = SimpleNamespace(sides_df=pd.DataFrame(sides), lineups_df=pd.DataFrame(sheets))
        runner = engine.VegaTacticRLEngine(archive=archive, anchor_provider=engine.AnchorProvider(mn, lwp))
        # Use the extractor's offline import path without initializing Modal volumes.
        with patch.dict(engine.COMP_EVENTS_FILES, EPL=path), patch.dict(sys.modules, modal=None):
            expected = runner.evaluate_halftime(match)
            archive.sides_df.loc[1, "active_ht_ids"] = "15"
            invalid = runner.evaluate_halftime(match)
        self.assertEqual(invalid["normal_management_forecast"], {})
        self.assertTrue(expected["normal_management_forecast"])
        for k, v in expected["normal_management_forecast"].items():
            self.assertAlmostEqual(result["normal_management_forecast"][k], v, places=13)
        for k in ("decision_status", "recommended_adjustment", "hold_forecast", "abstain_reasons"):
            self.assertEqual(result[k], expected[k])
        product = schema.CoachCopilotDecisionReport(**{k: result.get(k, value) for k, value in expected.items()})
        self.assertEqual(product.validate(), [])
        evidence(
            "halftime",
            dict(reference=expected["normal_management_forecast"], sport=result["normal_management_forecast"]),
        )


@required(DSN and psycopg, "requires disposable local agg DB and psycopg")
class TacticRLPgIntegrationTests(reps.shots.LemPgFixture):
    @classmethod
    def setUpClass(cls):
        super().setUpClass()
        cls.secret = os.urandom(32)
        cls.db.execute("INSERT INTO ml_shadow.receipt_keys(key_id,secret) VALUES ('local-test',%s)", (cls.secret,))
        rng = np.random.default_rng(42)
        cls.model = dict(
            mean=[0.0] * 15,
            scale=[1.0] * 15,
            w_choice=rng.normal(size=(3, 16, 4)).tolist(),
            w_gate=rng.normal(size=(16, 3)).tolist(),
            club_offsets={},
        )
        cls.r3, cls.msha = cls.register_m3(PIN)
        cls.historical = cls.register_m3(HISTORICAL_PIN)

    @classmethod
    def register_m3(cls, git_sha, *, reports=None):
        # Use the real registry admission path even for the unpinned negative control.
        fixture = registry.ReleaseFixture()
        fixture.db = cls.db
        fixture.setUp()
        cls.addClassCleanup(fixture.doCleanups)
        manifest = fixture.make_manifest(version="vega-tactic-rl-v3.1.1")
        name = "repertoire_m3"
        path = fixture.directory / name
        path.write_bytes(ml_registry.canonical_manifest_bytes(cls.model))
        sha = ml_registry.compute_file_sha256(path)
        key = "weights-research_replay"
        art = next(a for a in manifest.artifacts if a.artifact_name == key)
        paths = {name: path}
        artifacts = [replace(art, artifact_name=name, sha256=sha)]
        template = manifest.manifest_payload["artifacts"][key]
        inventory = {name: dict(template, sha256=sha.hex())}
        for filename, report_sha in (reports or {}).items():
            paths[filename] = REFERENCE / WORLD / "reports" / filename
            metadata = dict(
                object_uri="s3://frozen/" + filename, row_count=None, minimum_date=None, maximum_date=None
            )
            artifacts.append(replace(art, artifact_name=filename, sha256=bytes.fromhex(report_sha), **metadata))
            inventory[filename] = dict(template, sha256=report_sha, **metadata)
        payload = dict(
            manifest.manifest_payload,
            program="m3_tacticrl",
            git_sha=git_sha,
            artifacts=inventory,
        )
        digest = ml_registry.compute_manifest_sha256(payload)
        release = replace(
            manifest,
            program="m3_tacticrl",
            git_sha=git_sha,
            scientific_status="retrospective_only",
            permitted_uses=("retrospective_research",),
            manifest_payload=payload,
            manifest_sha256=digest,
            artifacts=artifacts,
        )
        with cls.db.transaction():
            cls.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            fixture.admit(
                release,
                expected_manifest_sha256=digest,
                artifact_paths=paths,
                gate_results=[registry._gate()],
            )
        return release.release_id, digest

    def setUp(self):
        super().setUp()
        self.assertEqual(self.db.info.server_version // 10000, 18)

    def inputs(self, kind, **kwargs):
        return _base_cache_inputs(kind, m3_release_sha256=self.msha, **kwargs)

    def digest(self, rid):
        return self.db.execute(
            "SELECT manifest_sha256 FROM ml_shadow.model_releases WHERE release_id=%s", (rid,)
        ).fetchone()[0]

    def sign(self, *, release=None, **changes):
        rid, digest = release or (self.r3, self.msha)
        inputs = _base_cache_inputs("signing", m3_release_sha256=digest)
        defaults = dict(input_snapshot_id=None, model_release_id=rid, cache_inputs=inputs)
        return signing(**(defaults | changes))

    def issue_args(self, horizon, grid=None, confirmed=True, bench_conflict=False):
        f = ledger.GateDProspectiveLedgerE2ETest()
        f.db, f.secret = self.db, self.secret
        f.setUp()
        self.addCleanup(f.doCleanups)
        opp = f.opportunity(horizon)
        if horizon == "T60" and confirmed:
            for side in ("home", "away"):
                if side == "away" and bench_conflict:
                    # The two XIs independently pass #506. MatchNet must refuse
                    # this cross-side conflict before TacticRL can use the issue.
                    ids = [*range(10200, 10211), 10100]
                    with f.role("observation_collector"):
                        ledger.ml_observations.record_lineup_observation(
                            self.db,
                            season_id=2026,
                            match_id=opp["match_id"],
                            team_id=102,
                            side=side,
                            source="opta",
                            confirmation_status="confirmed",
                            starter_ids=ids[:11],
                            bench_ids=ids[11:],
                            provider_published_at=f.start - ledger.ONE_SECOND,
                            collector_received_at=f.start,
                            source_player_ids={p: str(p) for p in ids},
                            positions={
                                p: dict(team_id=102, side=side, position_id=i, is_goalkeeper=i == 0)
                                for i, p in enumerate(ids)
                            },
                        )
                else:
                    f.observe(opp, side)
        args = f.challenger(opp)
        if grid is not None:
            args["grid"] = grid.tolist()
        issue = f.issue(args)
        rid = args["release_id"]
        cache = self.inputs(
            "prematch",
            decision_cutoff=horizon,
            decision_at=opp["target_issue_at"],
            match_id=opp["match_id"],
            acting_team_id=101,
            m2_release_sha256=self.digest(rid),
            m2_state_sha256=args["filter_state_sha256"],
            anchor_issue_id=issue["issue_id"],
            anchor_issue_sha256=issue["record_sha256"],
        )
        return dict(
            conn=self.writer,
            cache_inputs=cache,
            model_release_id=self.r3,
            m2_release_id=rid,
            input_snapshot_id=args["input_snapshot_id"],
            anchor_grid_bytes=ml_grid.encode_score_grid(args["grid"])[0],
            anchor_grid_shape=(17, 17),
        )

    def attest(self, r):
        raw = engine_artifact(r)
        with psycopg.connect(DSN) as admin:
            admin.execute("SET LOCAL ROLE vega_ml_release_admin")
            m3.admit_engine_result(admin, artifact=raw, expected_sha256=hashlib.sha256(raw).digest())

    def roundtrip(self, r):
        self.attest(r)
        persist = m3.persist_decision_report
        self.assertEqual(persist(self.writer, r), (r.report_id, True))

        def versions():
            return self.db.execute(
                """SELECT r.xmin::text,r.generated_at,d.dimension,d.xmin::text
               FROM ml_shadow.decision_reports r JOIN ml_shadow.decision_dimensions d USING(report_id)
               WHERE report_id=%s ORDER BY d.dimension""",
                (r.report_id,),
            ).fetchall()

        before = versions()
        self.assertEqual(len(before), len(r.dimensions))
        self.assertEqual(persist(self.writer, replace(r, report_id=uuid4())), (r.report_id, False))
        self.assertEqual(versions(), before)
        with self.db.transaction(force_rollback=True):
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            hit = m3.load_cached_decision_report(self.db, r.request_sha256)
            self.assertEqual(hit["result_json"], r.result_json)
            self.assertEqual(hit["report_id"], r.report_id)

    def test_release_pins_are_distinct_and_enforced_by_python_and_sql(self):
        current = self.sign(minutes=451)
        historical = self.sign(minutes=451, release=self.historical)
        assert_distinct(self, [current, historical])
        self.roundtrip(historical)
        self.roundtrip(current)

        # The registry and engine receipt are valid. Only the release pin or manifest is wrong.
        historical_id, historical_sha = self.historical
        unpinned_id, unpinned_sha = self.register_m3(PIN[:-1] + "0")
        for rid, digest, error in (
            (unpinned_id, unpinned_sha, "Wrong TacticRL release"),
            (self.r3, historical_sha, "Release digest mismatch"),
            (historical_id, self.msha, "Release digest mismatch"),
        ):
            bad = self.sign(release=(rid, digest))
            self.attest(bad)
            with self.subTest(release=rid):
                with self.assertRaisesRegex(m3.TacticRLContractError, error):
                    m3.persist_decision_report(self.writer, bad)
                with self.assertRaisesRegex(psycopg.errors.CheckViolation, "Unverified M3 release"):
                    self.writer.execute(m3.INSERT_REPORT, m3.report_params(bad))

    @unittest.skipUnless(HAS_SIBLING, "optional Vega-Prediction sibling absent")
    def test_point1_artifact_admission_and_persistence(self):
        report = self.sign(release=self.register_m3(PIN, reports=POINT1_REPORTS))
        self.roundtrip(report)
        rows = self.db.execute(
            """SELECT m.git_sha, a.artifact_name, encode(a.sha256,'hex')
               FROM ml_shadow.decision_reports r
               JOIN ml_shadow.model_releases m ON m.release_id=r.model_release_id
               JOIN ml_shadow.release_artifacts a ON a.release_id=m.release_id
               WHERE r.report_id=%s AND a.regime='research_replay' AND a.artifact_name<>'repertoire_m3'""",
            (report.report_id,),
        ).fetchall()
        self.assertCountEqual(rows, [(PIN, name, sha) for name, sha in POINT1_REPORTS.items()])
        evidence("point1_pg", dict(server=self.db.info.server_version, report=report.report_id,
                                   dimensions=len(report.dimensions), artifacts=rows))

    def test_issue_proof_before_ipf_and_permission_recheck_at_cache_hit(self):
        samples = []
        for horizon in ("J2", "T60"):
            args = self.issue_args(horizon)
            c = args["cache_inputs"]
            mix = dict(branch_grids=np.stack([_sample_grid(), _sample_grid().T]), pi_b=np.array([0.7, 0.3]))
            with patch.object(m3, "solve_two_marginal_ipf", wraps=m3.solve_two_marginal_ipf) as solve:
                r = m3.build_prematch_report(**args, **mix)
                self.assertEqual(solve.call_count, 1)
                self.assertEqual(r.anchor_mode, "EXACT_17X17_GRID")
                self.assertEqual(r.result_json["anchor_disclosure"]["profile"], {})
                self.assertEqual(r.result_json["hold_forecast"], {})
                self.assertIsNone(r.result_json["recommended_adjustment"])
                self.assertEqual(dimensions(r)["club_repertoire"].metric_values, {})
                self.roundtrip(r)
                samples.extend([r, m3.build_prematch_report(**args)])
                solve.reset_mock()
                for bad in (
                    dict(m2_release_id=self.r3),
                    dict(anchor_grid_bytes=_sample_grid().tobytes()),
                    dict(repertoire_probs={"short": 1.0}),
                    dict(input_snapshot_id=uuid4()),
                    *[
                        dict(cache_inputs=replace(c, **change))
                        for change in (
                            dict(match_id=1),
                            dict(season_id=2025),
                            dict(acting_team_id=999),
                            dict(decision_cutoff="T60" if horizon == "J2" else "J2"),
                            dict(decision_at=c.decision_at + timedelta(seconds=1)),
                            dict(m2_release_sha256=_sha("other")),
                            dict(m2_state_sha256=_sha("other")),
                            dict(anchor_issue_sha256=_sha("other")),
                            dict(anchor_issue_id=uuid4()),
                        )
                    ],
                ):
                    with self.subTest(bad=bad), self.assertRaises(m3.TacticRLContractError):
                        m3.build_prematch_report(**(args | bad), **mix)
                solve.assert_not_called()
            with self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
                ml_registry.transition_release(
                    self.db,
                    release_id=args["m2_release_id"],
                    scientific_status="revoked",
                    permitted_uses=(),
                    reason="test revoked",
                    evidence_sha256=_sha("revoked"),
                )
            for fn in (
                lambda: m3.build_prematch_report(**args),
                lambda: m3.load_cached_decision_report(self.writer, r.request_sha256),
                lambda: m3.persist_decision_report(self.writer, r),
            ):
                with self.assertRaises((ml_registry.ReleasePermissionError, m3.TacticRLContractError)):
                    fn()
        samples.append(m3.build_prematch_report(**self.issue_args("J2", _sample_grid())))
        assert_distinct(self, samples)
        fallback = m3.build_prematch_report(**self.issue_args("T60", confirmed=False))
        self.assertEqual(fallback.result_json["normal_management_forecast"], {})
        self.assertEqual(fallback.anchor_mode, "UNAVAILABLE")
        with self.assertRaisesRegex(ledger.ml_ledger.LedgerValidationError, "MatchNet"):
            self.issue_args("T60", bench_conflict=True)

    def halftime(self, cp, *, model=None, persist=True):
        if persist:
            live.atlas.persist_livewp_checkpoint(
                self.writer,
                release_id=self.rid,
                prediction=dict(
                    p_home=0.68, p_draw=0.20, p_away=0.12, remaining_home_rate=0.9, remaining_away_rate=0.7
                ),
                **cp,
            )
        return m3.build_halftime_report(
            conn=self.writer,
            model_release_id=self.r3,
            input_snapshot_id=self.sid,
            m1_release_id=self.rid,
            input_state=cp["input_state"],
            repertoire_model=model,
            cache_inputs=self.inputs(
                "halftime",
                season_id=cp["season_id"],
                match_id=cp["match_id"],
                acting_team_id=10,
                decision_at=cp["checkpoint_at"],
                event_revision=str(cp["event_revision"]),
                m1_release_sha256=self.digest(self.rid),
            ),
        )

    def test_complete_replay_prefix_both_sheets_dismissals_opponent_and_no_wdl_fallback(self):
        self.write_bindings([("team", "club", 10)])
        self.admit_files([], uses=("retrospective_research",), stamp=reps.STAMP)
        cp = replay_input()
        self.sid = reps.MlLemProfilesRepsPgTest.snapshot(self, cp["checkpoint_at"])
        cp["input_state"]["repertoire"] = repertoire_context()
        missing = self.halftime(cp, persist=False)
        good = self.halftime(cp, model=self.model)
        self.assertEqual(good.decision_status, "ABSTAIN")
        self.assertEqual(good.anchor_mode, "HALFTIME_LIVEWP_PROJECTED_GRID")
        self.assertAlmostEqual(good.result_json["normal_management_forecast"]["p_win"], 0.68)
        self.assertEqual(good.result_json["normal_management_forecast"]["p_0_0"], 0)
        self.assertEqual(dimensions(good)["club_repertoire"].status, "SUPPORTED")
        self.roundtrip(good)
        self.assertEqual(m3.persist_repertoire_profile(self.writer, report=good, competition_scope="EPL"), 4)
        self.assertEqual(m3.persist_repertoire_profile(self.writer, report=good, competition_scope="EPL"), 0)
        # A writer bypassing the adapter cannot invent another choice distribution,
        # or use the correct shape to claim an unregistered set of model weights.
        with self.assertRaises(psycopg.errors.CheckViolation), self.writer.transaction():
            self.writer.execute(
                """
                INSERT INTO ml_shadow.repertoire_profiles SELECT p.*
                FROM ml_shadow.repertoire_profiles r CROSS JOIN LATERAL
                  jsonb_populate_record(r, '{"competition_scope":"UCL","conditional_probability":0.999}') p
                WHERE r.snapshot_id=%s LIMIT 1""",
                (self.sid,),
            )
        self.assertEqual(
            dimensions(good)["club_repertoire"].uncertainty,
            dict(weights_sha256=ml_registry.compute_manifest_sha256(self.model).hex()),
        )
        forged = deepcopy(good.result_json)
        forged["dimensions"]["club_repertoire"]["uncertainty"]["weights_sha256"] = "0" * 64
        self.assert_sql_rejection(replace(good, result_json=forged))
        self.assert_sql_closed(good)
        with self.assertRaises(m3.TacticRLContractError):
            self.halftime(cp, model=dict(self.model, w_gate=[]), persist=False)
        # Recomputed checkpoint digest alone does not make an invalid replay coherent.
        bad = [missing]
        for rev, (key, value) in enumerate(
            (
                ("active_xi_home", list(range(11))),
                ("active_xi_away", list(range(12, 23))),
                ("bench_home", [23]),
                ("starting_xi_away", list(range(11, 22))),
                ("away_team_id", None),
                ("starting_xi_home", [1]),
                ("is_halftime", False),
                ("events", []),
                ("red_cards_away", 1),
                ("home_score", 2),
            ),
            2,
        ):
            changed = deepcopy(cp)
            changed["event_revision"] = rev
            target = changed if key in changed else changed["input_state"]
            target[key] = value
            bad.append(self.halftime(changed))
        for key in ("features", "events"):
            changed = deepcopy(cp)
            if key == "features":
                changed["input_state"][key][0] += 0.001
            else:
                changed["input_state"][key][0]["shot"]["xg"] += 0.01
            bad.append(self.halftime(changed, persist=False))
        for r in bad:
            self.assertEqual(r.decision_status, "ABSTAIN")
            self.assertEqual(r.anchor_mode, "UNAVAILABLE")
            self.assertEqual(r.result_json["normal_management_forecast"], {})
            self.assertEqual(r.result_json["hold_forecast"], {})
            self.assertEqual(dimensions(r)["club_repertoire"].metric_values, {})
        assert_distinct(self, [good, *bad])
        self.roundtrip(missing)
        red = deepcopy(cp)
        red.update(event_revision=99, red_cards_away=1)
        state = red["input_state"]
        state["events"][1].update(qualifier_json='{"33":1}', is_red=True, is_yellow=False)
        state["active_xi_away"].remove(15)
        state["players_away"] = 10
        state["yellow_cards_away"] = 0
        self.roundtrip(self.halftime(red))

    def test_family_a_from_pg_leave_out_support_and_quarantine(self):
        self.write_bindings(
            [("player", "x", 1), ("player", "y", 2), ("player", "z", 3), ("team", "c", 11), ("team", "d", 12)]
        )
        reports = []
        for day, n in (("2026-03-31", 50), ("2026-06-30", 49), ("2026-06-30", 50), ("2026-06-30", 95)):
            files = reps.pair(self.directory, day=day, remaining=n)
            self.admit_files(files)
            reps.MlLemProfilesRepsPgTest.load_pair(self, files)
            c = self.inputs(
                "signing", player_id=1, destination_team_id=11, m1_release_sha256=self.digest(self.rid)
            )
            r = self.sign(conn=self.writer, m1_release_id=self.rid, cache_inputs=c, role_group="FWD")
            reports.append(r)
            d = dimensions(r)["adaptation_burden"]
            if day == "2026-03-31" or n < 50:
                self.assertEqual((d.status, d.metric_values), ("INSUFFICIENT_EVIDENCE", {}))
            else:
                self.assertEqual(d.status, "EXPLORATORY")
                self.assertEqual(d.metric_values["lem_v5_snapshot_used"], day)
                self.assertEqual(d.support_counts["club_actions_excluding_player"], n)
                self.assertEqual(d.support_counts["lem_v5_player_n_actions"], 50)
                px = (np.eye(16)[1] * 20 + np.eye(16)[2] * 30 + 0.5) / 58
                pc = (np.eye(16)[0] * n + 0.5) / (n + 8)
                q = -0.1 * np.eye(16)[1] - 0.125 * np.eye(16)[2]
                self.assertEqual(
                    d.metric_values["lem_v5_state_tv_overlap"], round(float(np.minimum(pc, px).sum()), 5)
                )
                self.assertEqual(d.metric_values["lem_v5_adaptation_delta"], round(float((pc - px) @ q), 6))
                self.assertEqual(d.metric_values["lem_v5_transport_value"], round(float(pc @ q), 6))
                self.roundtrip(r)
                if n == 50:
                    self.assert_sql_closed(r)
        assert_distinct(self, reports)
        evidence("transport_pg", [r.result_json["dimensions"]["adaptation_burden"] for r in reports])

    def assert_sql_rejection(self, bad):
        digest = _sha(str(uuid4()))
        altered = replace(bad, report_id=uuid4(), input_sha256=digest, request_sha256=m3._request_digest(digest))
        with self.assertRaises(psycopg.errors.CheckViolation), self.writer.transaction():
            self.writer.execute(m3.INSERT_REPORT, m3.report_params(altered))

    def assert_sql_closed(self, r):
        count = 0
        for bad in corruptions(r):
            self.assert_sql_rejection(bad)
            count += 1
        evidence(
            "closure_"
            + r.request_type
            + "_"
            + r.anchor_mode
            + "_"
            + dimensions(r).get("adaptation_burden", r.dimensions[0]).status,
            {"rejected": count},
        )

    def test_scouting_commits_to_the_complete_authenticated_signing_exposure(self):
        from vega import ml_score_v12_scouting as score

        self.write_bindings([("player", "x", 1)])
        self.admit_files([], program="score_v12_scouting", stamp=reps.STAMP)
        when = self.inputs("signing").decision_at
        sid = reps.MlLemProfilesRepsPgTest.snapshot(self, when)
        r = self.sign(input_snapshot_id=sid, recent_minutes=150)
        self.roundtrip(r)
        historical = self.sign(input_snapshot_id=sid, recent_minutes=150, release=self.historical)
        self.roundtrip(historical)
        dims = dict(r.result_json["dimensions"], conditional_fit_status="EXPLORATORY")
        key = dict(release_id=self.rid, snapshot_id=sid)
        player = dict(player_id=r.player_id, season_id=2026)
        profile = score.ScoutingProfileRow(**player, role_group="MF", as_of=when, ability_percentile=None,
            ability_uncertainty_sd=None, recent_minutes=150, historical_minutes=300, opp_adjusted_contribution=None,
            evidence_coverage=1.0, availability_ratio=None, age_years=None, dimensions_json=dims,
            signing_request_sha256=r.request_sha256)
        mixed = dict(dims, portable_quality=self.sign(minutes=1).result_json["dimensions"]["portable_quality"])
        transfers = deepcopy(dims)
        transfers["immediate_fit"]["support_counts"]["n_train_transfers"] += 1
        adaptation = deepcopy(dims)
        adaptation["adaptation_burden"] = self.sign(destination_context=dict(same_league_move=True,
            n_same_role_regulars_pre=2, incumbent_pre_mins_10m=120)).result_json["dimensions"]["adaptation_burden"]
        self.assertFalse(self.writer.execute("SELECT ml_shadow.scouting_dimensions_valid(%s::jsonb)",
                                             (json.dumps(mixed),)).fetchone()[0])
        for change in (dict(dimensions_json=mixed), dict(dimensions_json=transfers), dict(dimensions_json=adaptation),
                       dict(recent_minutes=1), dict(recent_minutes=151, historical_minutes=299),
                       dict(historical_minutes=299), dict(evidence_coverage=0.1), dict(signing_request_sha256=None),
                       dict(signing_request_sha256=historical.request_sha256)):
            bad = replace(profile, **change)
            with self.assertRaises(score.ScoreV12ContractError):
                score.persist_scouting_profiles(self.writer, **key, profiles=[bad])
            params = dict(vars(bad), **key, dimensions_json=psycopg.types.json.Jsonb(bad.dimensions_json))
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.writer.execute(score._PROFILE.insert, params)
        self.assertEqual(score.persist_scouting_profiles(self.writer, **key, profiles=[profile]), 1)
        self.assertEqual(score.persist_scouting_profiles(self.writer, **key, profiles=[profile]), 0)
        with self.db.transaction(force_rollback=True):
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            self.assertEqual(score.load_scouting_profile(self.db, **key, **player), profile)
        with self.db.transaction(force_rollback=True):
            x = self.db.execute
            x("ALTER TABLE ml_shadow.scouting_profiles DISABLE TRIGGER USER")
            x("ALTER TABLE ml_shadow.scouting_profiles DROP CONSTRAINT scouting_profiles_dimensions_json_check")
            x("UPDATE ml_shadow.scouting_profiles SET dimensions_json=%s::jsonb WHERE snapshot_id=%s",
              (json.dumps(mixed), sid))
            x("SET LOCAL ROLE vega_ml_inference")
            with self.assertRaises(score.ScoreV12ContractError):
                score.load_scouting_profile(self.db, **key, **player)

    def test_immutable_engine_admission_and_one_minute_key_graft(self):
        a, b = self.sign(minutes=1, score=0.25), self.sign(minutes=450, score=0.25)
        forged = graft(a, b)
        with self.assertRaises(m3.TacticRLContractError):
            m3.persist_decision_report(self.writer, b)
        raw = engine_artifact(b)
        with self.assertRaises(m3.TacticRLContractError):
            m3.admit_engine_result(self.db, artifact=raw, expected_sha256=_sha("wrong"))
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            m3.admit_engine_result(self.writer, artifact=raw, expected_sha256=hashlib.sha256(raw).digest())
        self.attest(a)
        self.attest(b)
        with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            self.db.execute("SELECT artifact FROM ml_shadow.decision_engine_receipts")
        with self.assertRaises(m3.TacticRLContractError):
            m3.validate_decision_report(forged)
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.writer.execute(m3.INSERT_REPORT, m3.report_params(forged))
        with self.assertRaises(m3.TacticRLContractError):
            self.attest(forged)
        self.roundtrip(b)
        with self.assertRaises(psycopg.errors.RestrictViolation), self.db.transaction():
            self.db.execute("DELETE FROM ml_shadow.decision_engine_receipts WHERE input_sha256=%s", (a.input_sha256,))
        # Simulate damaged storage, retaining all five legitimate B children.
        with self.db.transaction(force_rollback=True):
            x = self.db.execute
            x("ALTER TABLE ml_shadow.decision_reports DISABLE TRIGGER USER")
            for (name,) in x("""SELECT conname FROM pg_constraint WHERE contype='c'
                              AND conrelid='ml_shadow.decision_reports'::regclass""").fetchall():
                x(f'ALTER TABLE ml_shadow.decision_reports DROP CONSTRAINT "{name}"')
            x("""UPDATE ml_shadow.decision_reports SET input_sha256=%s,request_sha256=%s,report_sha256=%s
                 WHERE report_id=%s""", (a.input_sha256, a.request_sha256, forged.report_sha256, b.report_id))
            x("SET LOCAL ROLE vega_ml_inference")
            with self.assertRaises(m3.TacticRLContractError):
                m3.load_cached_decision_report(self.db, a.request_sha256)
        self.roundtrip(a)
        with self.assertRaises(m3.TacticRLContractError):
            m3.persist_decision_report(self.writer, forged)
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.writer.execute(m3.INSERT_REPORT, m3.report_params(forged))
        evidence("cache_graft", dict(weak=a.request_sha256.hex(), strong=b.request_sha256.hex(),
                                     rejected=["validator", "SQL", "cache_read", "retry", "receipt_conflict"]))

    def test_sql_closure_cache_conflict_immutability_and_corrupted_reads(self):
        a, b = self.sign(score=0.1), self.sign(score=0.8)
        self.roundtrip(a)
        self.assertIsNone(m3.load_cached_decision_report(self.writer, b.request_sha256))
        self.roundtrip(b)
        for r in (a, b):
            got = m3.load_cached_decision_report(self.writer, r.request_sha256)
            self.assertEqual(
                got["result_json"]["dimensions"]["portable_quality"]["metric_values"],
                dimensions(r)["portable_quality"].metric_values,
            )
        # Direct inserts bypass the Python validator. Every required field, including
        # euro_conversion_policy, is separately removed and replaced with JSON null.
        for r in (
            a,
            missing(model_release_id=self.r3, cache_inputs=self.inputs("prematch")),
            m3.build_prematch_report(**self.issue_args("J2")),
        ):
            if r is not a:
                self.roundtrip(r)
            self.assert_sql_closed(r)
        for key in ("metric_values", "uncertainty", "support_counts", "reason_codes"):
            d = dimensions(a)["portable_quality"]
            forged = replace(
                d, **{key: ("DELIBERATE_HOLD",) if key == "reason_codes" else {"nested": {"fairValueEur": 200}}}
            )
            with self.assertRaises(psycopg.errors.CheckViolation), self.writer.transaction():
                self.writer.execute(m3.INSERT_DIMENSION, m3.dimension_params(a.report_id, forged))
        with self.assertRaises(psycopg.errors.RestrictViolation), self.db.transaction():
            self.db.execute(
                "UPDATE ml_shadow.decision_reports SET report_id=report_id WHERE report_id=%s", (a.report_id,)
            )
        # Simulate damaged storage under the disposable owner, rolling back all DDL.
        for table, assignment in (
            ("decision_reports", 'result_json=result_json||\'{"diagnostics":{"fairValueEur":100}}\''),
            ("decision_dimensions", "uncertainty='{\"expected_mins_first10\":880}'"),
            ("decision_reports", "report_sha256=sha256('wrong')"),
            ("decision_dimensions", "support_counts='{\"observed_minutes\":500}'"),
        ):
            with self.db.transaction(force_rollback=True):
                x = self.db.execute
                x(f"ALTER TABLE ml_shadow.{table} DISABLE TRIGGER USER")
                for (name,) in x(
                    "SELECT conname FROM pg_constraint WHERE conrelid=%s::regclass AND contype='c'",
                    ("ml_shadow." + table,),
                ).fetchall():
                    x(f'ALTER TABLE ml_shadow.{table} DROP CONSTRAINT "{name}"')
                x(f"UPDATE ml_shadow.{table} SET {assignment} WHERE report_id=%s", (a.report_id,))
                for fn in (
                    lambda: m3.load_cached_decision_report(self.db, a.request_sha256),
                    lambda: m3.persist_decision_report(self.db, a),
                ):
                    with self.assertRaises(m3.TacticRLContractError):
                        fn()

    def test_roles_and_zero_odds(self):
        for role in (
            "vega_read",
            "vega_ml_writer",
            "vega_ml_inference",
            "vega_ml_evaluator",
            "vega_ml_release_admin",
            "vega_ml_receipt_verifier",
            "vega_ml_observation_collector",
        ):
            for name in ("decision_reports", "decision_dimensions", "repertoire_profiles"):
                table = "ml_shadow." + name
                actual = self.db.execute(
                    """SELECT has_any_column_privilege(%s,%s,'SELECT'),
                    has_any_column_privilege(%s,%s,'INSERT'),has_any_column_privilege(%s,%s,'UPDATE,REFERENCES')
                    OR has_table_privilege(%s,%s,'DELETE,TRUNCATE,MAINTAIN,TRIGGER')""",
                    (role, table) * 4,
                ).fetchone()
                self.assertEqual(
                    actual, (role in ("vega_ml_writer", "vega_ml_inference"), role == "vega_ml_writer", False)
                )
                if not actual[0]:
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.db.transaction():
                        self.db.execute(f"SET LOCAL ROLE {role}")
                        self.db.execute(f"SELECT * FROM {table} LIMIT 0")
            if role != "vega_ml_evaluator":
                for odds in (
                    "core.match_odds",
                    "core.footballdata_matches",
                    "ml_shadow.forecast_benchmark_odds",
                    "ml_shadow.forecast_benchmark_predictions",
                    "ml_shadow.match_outcomes",
                ):
                    with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.db.transaction():
                        self.db.execute(f"SET LOCAL ROLE {role}")
                        self.db.execute(f"SELECT * FROM {odds} LIMIT 0")

    def test_pg18_actual_dml_indexes_archive_and_parity(self):
        plans = {}

        def explain(name, query, params, idx=None):
            data = self.db.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]
            plans[name] = data

            def walk(node):
                self.assertEqual(node["Temp Written Blocks"], 0)
                if "Scan" in node["Node Type"]:
                    self.assertLessEqual(node["Actual Rows"] + node.get("Rows Removed by Filter", 0), 8)
                for child in node.get("Plans", []):
                    walk(child)

            walk(data["Plan"])
            if idx:
                self.assertIn(idx, json.dumps(data))

        with self.db.transaction(force_rollback=True):
            x = self.db.execute
            seed = missing(model_release_id=self.r3, cache_inputs=self.inputs("prematch", match_id=89001))
            self.roundtrip(seed)
            x("SET LOCAL work_mem='4MB'")
            # Generate 30k distinct input and result commitments for the plan fixture.
            x("""CREATE TEMP TABLE scale_reports ON COMMIT DROP AS
                SELECT i,raw,h,sha256(convert_to(r.schema_version,'UTF8')||h) AS req,
                       convert_to(replace(convert_from(a.artifact,'UTF8'),encode(r.input_sha256,'hex'),
                                          encode(h,'hex')),'UTF8') AS art
                FROM ml_shadow.decision_reports r JOIN ml_shadow.decision_engine_receipts a USING(input_sha256)
                CROSS JOIN generate_series(1000001,1030000) i
                CROSS JOIN LATERAL (SELECT convert_to(replace(convert_from(r.input_envelope,'UTF8'),
                    '"match_id":89001','"match_id":'||i),'UTF8') AS raw) e
                CROSS JOIN LATERAL (SELECT sha256(raw) AS h) d WHERE r.report_id=%s""", (seed.report_id,))
            x("""INSERT INTO ml_shadow.decision_engine_receipts(input_sha256,engine_result_sha256,artifact)
                 SELECT h,sha256(art),art FROM scale_reports""")
            x("""INSERT INTO ml_shadow.decision_reports
                 SELECT p.* FROM ml_shadow.decision_reports r CROSS JOIN scale_reports s
                 CROSS JOIN LATERAL jsonb_populate_record(r,jsonb_build_object(
                    'report_id',gen_random_uuid(),'match_id',i,'input_sha256',h,'request_sha256',req,
                    'input_envelope',raw,'engine_result_sha256',sha256(art),
                    'report_sha256',sha256(req||h||sha256(art)))) p WHERE r.report_id=%s""", (seed.report_id,))
            x("ANALYZE ml_shadow.decision_reports")
            r = self.sign(score=0.985)
            self.attest(r)
            x("RESET ROLE")
            explain(
                "archive",
                "SELECT 1 FROM ml_shadow.decision_reports WHERE match_id=%s LIMIT 1",
                (seed.match_id,),
                "decision_reports_archive_idx",
            )
            explain("archive_function", "SELECT * FROM ops.archive_match_dependents(%s)", ([seed.match_id],))
            self.assertIn(
                (seed.match_id, "ml_shadow.decision_reports.match_id"),
                x("SELECT * FROM ops.archive_match_dependents(%s)", ([seed.match_id],)).fetchall(),
            )
            x("SET LOCAL ROLE vega_ml_writer")
            explain("write", m3.INSERT_REPORT, m3.report_params(r))
            for d in r.dimensions:
                explain("write_" + d.dimension, m3.INSERT_DIMENSION, m3.dimension_params(r.report_id, d))
            explain("cache_hit", m3.INSERT_REPORT, m3.report_params(replace(r, report_id=uuid4())))
            explain("lookup", m3.SELECT_REPORT, (r.request_sha256,), "decision_reports_request_sha256_key")
            explain("dimensions", m3.SELECT_DIMENSIONS, (r.report_id,))
            self.assertEqual(
                x(
                    f"""WITH old AS (SELECT report_id,request_type,anchor_mode,decision_status,schema_version,result_json
               FROM ml_shadow.decision_reports WHERE request_sha256=%s), fresh AS (
               SELECT report_id,request_type,anchor_mode,decision_status,schema_version,result_json FROM ({m3.SELECT_REPORT}) q)
               (TABLE old EXCEPT ALL TABLE fresh) UNION ALL (TABLE fresh EXCEPT ALL TABLE old)""",
                    (r.request_sha256, r.request_sha256),
                ).fetchall(),
                [],
            )
            self.assertEqual(m3.load_cached_decision_report(self.db, r.request_sha256)["report_id"], r.report_id)
        evidence("plans", plans)

    @unittest.skipUnless(HAS_REFERENCE, "optional pinned research engine absent")
    def test_real_engine_period_one_and_livewp_projection(self):
        cp = replay_input()
        self.write_bindings([("team", "club", 10)])
        self.admit_files([], uses=("retrospective_research",), stamp=reps.STAMP)
        self.sid = reps.MlLemProfilesRepsPgTest.snapshot(self, cp["checkpoint_at"])
        r = self.halftime(cp)
        _reference_check("check_halftime", r.result_json, str(self.directory))

    @unittest.skipUnless(HAS_REFERENCE, "optional pinned research engine absent")
    def test_real_matchnet_export_through_ledger_and_ipf(self):
        samples = _reference_check("matchnet")
        if samples is None:
            self.skipTest("optional historical MatchNet exports absent")
        results = {}
        for horizon in ("J2", "T60"):
            values, audit, expected = samples[horizon]
            grid = np.asarray(values)
            args = self.issue_args(horizon, grid)
            q = np.stack([grid, grid.T, _sample_grid()])
            r = m3.build_prematch_report(**args, branch_grids=q, pi_b=[0.4, 0.4, 0.2])
            self.roundtrip(r)
            actual = r.result_json["normal_management_forecast"]
            err = max(abs(actual[k] - v) for k, v in expected.items())
            self.assertLess(err, 1e-10)
            results[horizon] = dict(
                max_abs=err,
                grid_sha256=hashlib.sha256(args["anchor_grid_bytes"]).hexdigest(),
                audit=audit,
            )
        evidence("matchnet", results)


if __name__ == "__main__":
    unittest.main()
