"""PR 512 failure modes written before implementation.

Exercise the real v11 ledger branches, missing secondary blocks, role ties,
coverage, EB sign and additive double counting. Reject stale or substituted
fold/state files, player leakage, forbidden features, arbitrary weights,
nested labels, missing valuation dates and divergent retries on worker and
SQL paths, including corrupt reads. VEGA_SCORE_EVIDENCE retains PG18 plans.
"""

from __future__ import annotations

from copy import deepcopy
from dataclasses import replace
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import math
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import MagicMock
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from prerequisites import required  # noqa: E402
import test_ml_shadow_registry as registry  # noqa: E402
from vega import level, ml_lem_profiles as lem, ml_registry, ml_score_v12_scouting as score, open_matchday_restore  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
NOW = datetime(2025, 2, 10, 12, tzinfo=timezone.utc)
GK = level.GOALKEEPER
ERROR = score.ScoreV12ContractError
canonical = ml_registry.canonical_manifest_bytes
FEATURES = ["appearances", "matches_14d", "minutes", "rest_days", "starts"]
SCHEMA = sha256(canonical(FEATURES)).digest()
SOURCE = sha256(b"observed player histories").digest()
REVOKED = (
    "fairValueEur",
    "recommended_fee",
    "tactical_uplift_pts",
    "RECOMMENDED_ADJUSTMENT",
    "DELIBERATE_HOLD",
    "expected_mins_first10",
    "m3_destination_bonus",
    "unknown",
)
BAD_WEIGHTS = (
    {"m3_destination_bonus": 0},
    {"unknown": 1},
    {"destination_bonus": 1},
    {"pure_a0": True},
    {"pure_a0": None},
    {"pure_a0": -0.5},
    {"pure_a0": "1"},
    {"pure_a0": {"lem": 1}},
    [],
    {"atomic_receiving_contribution": 1},
)
BASE = dict(
    season_id=2025,
    player_id=5001,
    arm="v12_b_pure_a0",
    role_group="MF",
    as_of=NOW,
    own_11=74.5,
    raw_signal_z=1.2,
    expected_past_z=0.4,
    effective_exposure=240.0,
    uncertainty_sd=1.8,
    gamma_r=0.35,
    scale_s=2.0,
    prior_k=120.0,
    component_weights={"pure_a0": 1.0},
)
KEY = dict(season_id=2025, player_id=5001)
DIMS = dict(
    style_cluster="deep_progressor",
    conditional_fit_status="EXPLORATORY",
    portable_quality=dict(
        status="SUPPORTED",
        metric_values=dict(portable_quality_score=0.76, observed_minutes=450),
        support_counts=dict(observed_minutes=450),
        reason_codes=[],
        uncertainty={},
        evidence_release_id="20261212-0000-4000-8000-000000000022",
    ),
)
PROFILE = score.ScoutingProfileRow(
    2025, 5001, "MF", NOW, 89.4, 1.6, 1420, 6400, 0.28, 0.96, 0.91, 23.4, {"style_cluster": "deep_progressor"}
)
MARKET = score.PlayerMarketContextRow(
    5001,
    NOW.date(),
    NOW.date() - timedelta(days=7),
    22000000,
    date(2028, 6, 30),
    "transfermarkt_observed",
    1.0,
    SOURCE,
)


def bad_documents():
    yield from (
        None,
        [],
        {"style_cluster": None},
        {"style_cluster": ["deep_progressor"]},
        {"conditional_fit_status": None},
        {"portable_quality": None},
        {"portable_quality": {}},
    )
    for k in REVOKED:
        yield {k: 1}
        yield {"style_cluster": k}
        yield {"conditional_fit_status": k}
        for path in ((), ("metric_values",), ("support_counts",), ("uncertainty",)):
            doc = deepcopy(DIMS)
            node = doc["portable_quality"]
            for name in path:
                node = node[name]
            node[k] = None
            yield doc
        yield {"portable_quality": DIMS["portable_quality"] | {"reason_codes": [k]}}
    for k in DIMS["portable_quality"]:
        for null in (True, False):
            doc = deepcopy(DIMS)
            if null:
                doc["portable_quality"][k] = None
            else:
                del doc["portable_quality"][k]
            yield doc
    for value in (None, False, [], {"expected_mins_first10": 50}, "DELIBERATE_HOLD"):
        doc = deepcopy(DIMS)
        doc["portable_quality"]["metric_values"]["portable_quality_score"] = value
        yield doc


def candidate(**changes):
    return score.compute_cross_fitted_score_v12(**(BASE | changes))


def keeper(exposure=(3.0, 70, 65, 900, 20.0), secondary=None, covered=450, centre=1.5, scale=1.23):
    cell = level.empty_cell()
    cell[level.MINUTES], cell[level.KEEPER_MINUTES], cell[level.KEEPER_GOALS] = 900, covered, 3.0
    now = {(1, GK, 11): cell, (2, GK, 22): cell}
    components = {"gk_secondary": secondary or {}}
    if exposure is not None:
        components["keeper_exposure"] = exposure
    comps = {(1, GK, 11): components}
    people = {1: dict(share=0.7, league_elo=1350), 2: dict(share=0.3)}
    refs = dict(centres={"men": {GK: centre}}, keeper_scale={"men": scale})
    actual = level.levels(now, {}, refs, people, now_components=comps)[1]
    ctx = score.GoalkeeperBaseline.from_v11(
        level._mixed(now, {})[1],
        level._mixed_components(comps, {})[1],
        covered_minutes=covered,
        centre=centre,
        keeper_scale=scale,
        tau=900 * level.unified_engine.league_translation(1350) / 900,
        starts=actual["starts"],
    )
    return actual, ctx


def keeper_candidate(actual, baseline, profile, **changes):
    args = dict(
        arm="gk_v5_fisher",
        role_group="GK",
        own_11=actual["own"],
        raw_signal_z=None,
        expected_past_z=None,
        gamma_r=0,
        scale_s=1,
        component_weights=None,
        effective_exposure=0,
        goalkeeper=baseline,
        fisher=profile,
    )
    return candidate(**(args | changes))


def fisher(rid, theta=-0.04, info=20.0, status="sufficient"):
    return score.FisherProfile(rid, "men", "historical_asof", lem.CANONICAL_GK_PRIOR_VERSION, theta, info, status)


class ScoreOfflineTests(unittest.TestCase):
    def test_exact_live_fisher_parity_sign_and_no_incumbent_save_residue(self):
        for sec in (None, {"depth": -1.5}, {"distribution": 9.0, "depth": -6.0, "aerial": 1.6}):
            for centre in (-1.5, 6.0):
                with self.subTest(sec=sec, centre=centre):
                    actual, ctx = keeper(secondary=sec, centre=centre)
                    same = fisher(uuid4(), -3.0 / (20.0 + level.KEEPER_V0))
                    row = keeper_candidate(actual, ctx, same)
                    self.assertEqual(row.own_12, actual["own"])
                    self.assertEqual(row.innovation_e, 0)
                    self.assertEqual(row.component_weights, level.unified_engine.ROLE_BLOCK_WEIGHTS[GK])
                    other, ctx2 = keeper((-4.5, 70, 65, 900, 20), sec, centre=centre)
                    self.assertNotEqual(other["own"], actual["own"])
                    self.assertEqual(keeper_candidate(other, ctx2, same).own_12, actual["own"])
                    worse = keeper_candidate(actual, ctx, replace(same, theta_eb=0.04))
                    self.assertLess(worse.own_12, row.own_12)
                    self.assertEqual(worse.own_12, keeper((-3, 70, 65, 900, 20), sec, centre=centre)[0]["own"])

    def test_live_fallback_all_ledger_branches_and_measurement_threshold(self):
        for exp in ((3, 70, 65, 900, 20), (3, 70, 0, 900), (3, 70, 65, 900, 0), None):
            for covered in (0, 449, 450, 900):
                actual, ctx = keeper(exp, {"aerial": -8.0}, covered)
                profiles = [None, fisher(uuid4(), 0, 0, "unmeasured")]
                if covered < 450:
                    profiles.append(fisher(uuid4()))
                for profile in profiles:
                    row = keeper_candidate(actual, ctx, profile)
                    self.assertEqual((row.own_12, row.innovation_e, row.reliability_r), (actual["own"], 0, 0))
                    self.assertIsNotNone(row.fallback_reason)
                if covered >= 450:
                    row = keeper_candidate(actual, ctx, fisher(uuid4(), -0.04, 0.1, "low_information"))
                    self.assertEqual(row.own_12, keeper(secondary={"aerial": -8.0})[0]["own"])

    def test_role_guards_and_no_additive_keeper_escape(self):
        actual, ctx = keeper()
        with self.assertRaises(ERROR):
            score.GoalkeeperBaseline.from_v11(
                {r: [90, 90, level.empty_cell()] for r in (level.CENTRE_BACK, GK)},
                {},
                covered_minutes=90,
                centre=0,
                keeper_scale=1,
                tau=1,
                starts=0,
            )
        for changes in (
            dict(role_group="FW"),
            dict(own_11=70),
            dict(raw_signal_z=0.9),
            dict(gamma_r=1),
            dict(component_weights={"ledger": 1.0}),
        ):
            with self.assertRaises(ERROR):
                keeper_candidate(actual, ctx, fisher(uuid4()), **changes)
        for role in ("GK", "goalkeeper", "gk"):
            with self.assertRaises(ERROR):
                candidate(arm="v12_a_lem", role_group=role, component_weights={"lem": 1})

    def test_missing_proof_unknown_weights_and_continuous_reliability(self):
        for arm in ("v12_b_pure_a0", "v12_c_joint"):
            for z in (None, 1.2):
                with self.assertRaises(ERROR):
                    candidate(arm=arm, raw_signal_z=z)
        for weights in (*BAD_WEIGHTS, {"pure_a0": math.inf}):
            with self.assertRaises(ERROR):
                candidate(arm="v11_incumbent", component_weights=weights)
        r = [score.compute_smooth_reliability(n) for n in (149, 150, 151)]
        self.assertTrue(r[0] < r[1] < r[2] and r[2] - r[0] < 0.005)

    def test_recursive_profile_contract_on_write_and_corrupt_read(self):
        key = dict(release_id=uuid4(), snapshot_id=uuid4())
        for doc in bad_documents():
            with self.subTest(doc=doc):
                db = MagicMock()
                profile = replace(PROFILE, dimensions_json=doc)
                with self.assertRaises(ERROR):
                    score.persist_scouting_profiles(db, **key, profiles=[profile])
                db.execute.return_value.fetchone.return_value = tuple(vars(profile).values())
                with self.assertRaises(ERROR):
                    score.load_scouting_profile(db, **key, **KEY)
        score.validate_scouting_dimensions({})
        with self.assertRaises(ERROR):
            score.validate_scouting_dimensions(DIMS)  # partial signing support

    def test_no_mixed_exposure_or_unsupported_conditional_output(self):
        import test_ml_tacticrl_v31 as tactic

        one = tactic.signing(minutes=1).result_json["dimensions"]
        full = tactic.signing(minutes=450).result_json["dimensions"]
        valid = dict(full, conditional_fit_status="EXPLORATORY")
        score.validate_scouting_dimensions(valid)
        for doc in (dict(valid, portable_quality=one["portable_quality"]),
                    dict(valid, conditional_output=one["immediate_fit"]),
                    dict(one, conditional_fit_status="EXPLORATORY"),
                    dict(valid, immediate_fit=one["immediate_fit"]),
                    dict(valid, adaptation_burden=dict(one["adaptation_burden"], support_counts={"observed_minutes": 1}))):
            with self.assertRaises(ERROR):
                score.validate_scouting_dimensions(doc)
        with self.assertRaises(TypeError):
            replace(PROFILE, atomic_receiving_contribution=0.11)

    def test_undated_even_zero_invalid_and_nonfinite_observations(self):
        for changes in (
            dict(valuation_as_of_date=None),
            dict(observed_market_value_eur=0, valuation_as_of_date=None),
            dict(valuation_as_of_date=NOW.date() - timedelta(days=6)),
            dict(observed_market_value_eur=-1),
            dict(observed_market_value_eur=True),
            dict(observed_market_value_eur=math.inf),
            dict(source_coverage=math.nan),
            dict(observed_market_value_eur=2**63),
        ):
            with self.assertRaises(ERROR):
                score.persist_player_market_context(
                    MagicMock(), snapshot_id=uuid4(), records=[replace(MARKET, **changes)]
                )


def fold_files(**overrides):
    args = BASE | overrides
    common = dict(
        training_cutoff="2024-12-01T00:00:00+00:00",
        embargo_end="2025-01-01T00:00:00+00:00",
        prediction_as_of=NOW.isoformat(),
        source_snapshot_sha256=SOURCE.hex(),
        player_exclusion_policy="player_disjoint",
        fold_count=3,
        fold_id=0,
        training_folds=[1, 2],
        **{k: args[k] for k in ("season_id", "player_id", "role_group")},
    )
    state = common | dict(
        feature_schema=FEATURES,
        feature_schema_sha256=SCHEMA.hex(),
        features=dict(zip(FEATURES, [24, 3, 2000, 5, 21])),
        raw_signal_z=args["raw_signal_z"],
    )
    fit = common | {
        k: args[k]
        for k in (
            "arm",
            "raw_signal_z",
            "expected_past_z",
            "gamma_r",
            "scale_s",
            "prior_k",
            "effective_exposure",
            "uncertainty_sd",
            "component_weights",
        )
    }
    return state, fit


@required(DSN and psycopg, "requires disposable local agg DB and psycopg")
class ScorePgTests(registry.ReleaseFixture):
    @classmethod
    def setUpClass(cls):
        from template_base import fresh

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        if cls.db.info.server_version // 10000 != 18:
            raise RuntimeError("PG 18 required")

    def admit_files(self, program, files, parents=(), available=registry._FROZEN):
        m = self.make_manifest(parents=parents)
        inventory, artifacts, paths = {}, [], {}
        for name, blob in files.items():
            path = self.directory / name.replace("/", "-")
            path.write_bytes(blob)
            digest = sha256(blob).digest()
            spec = ml_registry.ArtifactSpec(
                name, "s3://frozen/" + name, "v1", digest, SCHEMA, "historical_asof", available, row_count=1
            )
            artifacts.append(spec)
            paths[name] = path
            inventory[name] = dict(
                object_uri=spec.object_uri,
                object_version="v1",
                sha256=digest.hex(),
                schema_sha256=SCHEMA.hex(),
                regime=spec.regime,
                available_after=available.isoformat(),
                row_count=1,
                minimum_date=None,
                maximum_date=None,
            )
        ver = "vega-lem-v5.1" if program == "m1_lem" else m.model_version
        git_sha = ml_registry.LEM_V51_GIT_SHA if program == "m1_lem" else m.git_sha
        payload = dict(
            m.manifest_payload,
            program=program,
            model_version=ver,
            git_sha=git_sha,
            feature_schema_sha256=SCHEMA.hex(),
            artifacts=inventory,
        )
        digest = ml_registry.compute_manifest_sha256(payload)
        m = replace(
            m,
            program=program,
            model_version=ver,
            git_sha=git_sha,
            manifest_payload=payload,
            feature_schema_sha256=SCHEMA,
            manifest_sha256=digest,
            artifacts=artifacts,
            scientific_status="retrospective_only",
            permitted_uses=("historical_asof",),
        )
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            self.admit(
                m,
                expected_manifest_sha256=digest,
                artifact_paths=paths,
                gate_results=[registry._gate(evaluated_at=available + timedelta(days=1))],
            )
        return m.release_id

    def make_fold(
        self,
        *,
        program="m2_pure_a0",
        state_changes=None,
        fit_changes=None,
        parent=True,
        available=registry._FROZEN,
        **changes,
    ):
        state, fit = fold_files(**changes)
        state.update(state_changes or {})
        raw = canonical(state)
        aid = self.admit_files(program, {"pure_a0_state/2025/5001": raw}, available=available)
        fit.update(
            a0_state_sha256=sha256(raw).hexdigest(), feature_schema_sha256=SCHEMA.hex(), a0_release_id=str(aid)
        )
        fit.update(fit_changes or {})
        payload = canonical(fit)
        rid = self.admit_files(
            "score_v12_scouting",
            {"score_fold/2025/5001/" + fit["arm"]: payload},
            (aid, self.lem) if parent else (self.lem,),
        )
        return score.ScoreFold(rid, self.sid, payload, aid, raw)

    def setUp(self):
        super().setUp()
        self.sid = uuid4()
        self.lem = self.admit_files("m1_lem", {"fixture": uuid4().bytes})
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            self.snapshot(self.sid, SOURCE)
        self.fold = self.make_fold()
        self.key = dict(release_id=self.fold.release_id, snapshot_id=self.sid)

    def snapshot(self, sid, digest):
        ml_registry.register_input_snapshot(
            self.db,
            ml_registry.InputSnapshotSpec(
                sid, NOW, NOW - timedelta(days=1), SCHEMA, digest, "s3://frozen/snapshot"
            ),
        )

    def compute(self, fold=None, **changes):
        return candidate(conn=self.db, fold=fold or self.fold, **changes)

    def test_hashes_parent_chronology_player_fold_and_closed_features(self):
        row = self.compute()
        self.assertEqual(row.own_12, 74.5 + 0.35 * (240 / 360) * 2.0 * (1.2 - 0.4))
        self.assertEqual(row.innovation_e, 1.2 - 0.4)
        self.assertEqual(row.reliability_r, 240 / 360)
        self.assertEqual(row.fold.a0_state_sha256, sha256(self.fold.a0_state).digest())
        self.assertIsNone(row.fallback_reason)
        for changes in (
            dict(arm="v12_c_joint", component_weights={"pure_a0": 0.6, "lem": 0.4}),
            dict(raw_signal_z=None),
            dict(effective_exposure=0),
        ):
            fold = self.make_fold(**changes)
            other = self.compute(fold, **changes)
            if "arm" not in changes:
                self.assertEqual((other.own_12, other.innovation_e), (74.5, 0))
            with self.db.transaction():
                self.db.execute("SET LOCAL ROLE vega_ml_writer")
                self.assertEqual(
                    score.persist_ability_candidates(
                        self.db, release_id=fold.release_id, snapshot_id=self.sid, rows=[other]
                    ),
                    1,
                )
        for changes in (
            dict(player_id=5004),
            dict(season_id=2024),
            dict(raw_signal_z=2),
            dict(expected_past_z=-5),
            dict(gamma_r=1),
            dict(prior_k=1),
            dict(role_group="FW"),
            dict(as_of=NOW - timedelta(seconds=1)),
        ):
            with self.subTest(changes=changes), self.assertRaises(ERROR):
                self.compute(**changes)
        other_sid = uuid4()
        self.snapshot(other_sid, SCHEMA)
        for fold in (
            replace(self.fold, snapshot_id=other_sid),
            replace(self.fold, a0_state=b"{}"),
            replace(self.fold, fit=self.fold.fit + b" "),
            replace(self.fold, a0_release_id=self.lem),
            self.make_fold(program="m2_matchnet"),
            self.make_fold(parent=False),
            self.make_fold(available=NOW + timedelta(seconds=1)),
        ):
            with self.assertRaises(ERROR):
                self.compute(fold)
        for key, value in (
            ("fold_id", 1),
            ("training_folds", [0, 2]),
            ("player_exclusion_policy", "none"),
            ("training_cutoff", NOW.isoformat()),
            ("training_cutoff", "2024-12-02T00:00:00+00:00"),
            ("embargo_end", (NOW + timedelta(seconds=1)).isoformat()),
            ("embargo_end", "2024-11-30T00:00:00+00:00"),
            ("prediction_as_of", None),
            ("source_snapshot_sha256", "00" * 32),
            ("feature_schema_sha256", "ff" * 31),
        ):
            bad = {key: value}
            with self.subTest(key=key), self.assertRaises(ERROR):
                self.compute(self.make_fold(state_changes=bad, fit_changes=bad))
        for key in (
            "market_value",
            "Transfermarkt",
            "TM",
            "injury",
            "score_vega",
            "destination_bonus",
            "m3_destination_bonus",
            "odds",
            "unknown",
        ):
            for extra in (
                {"feature_schema": [*FEATURES, key]},
                {key: False},
                {"features": fold_files()[0]["features"] | {key: 0}},
            ):
                with self.subTest(key=key), self.assertRaises(ERROR):
                    self.compute(self.make_fold(state_changes=extra))
        for weights in BAD_WEIGHTS:
            with self.subTest(weights=weights), self.assertRaises(ERROR):
                self.compute(component_weights=weights)

    def sql_invalid(self, query, params):
        with self.assertRaises((psycopg.errors.CheckViolation, psycopg.errors.NotNullViolation)):
            with self.db.transaction():
                self.db.execute(query, params)

    def insert_score(self, row, **overrides):
        params = score.ability_params(**self.key, row=row)
        self.sql_invalid(score.INSERT_ABILITY, params | overrides)

    def test_sql_cannot_bypass_pinned_state_weights_or_revocation(self):
        row = self.compute()
        bad = self.make_fold(state_changes={"injuries": []})
        # A bad weight may be in an otherwise perfectly matching signed fit.
        banned = {"pure_a0": 1.0, "m3_destination_bonus": 0.01}
        signed = self.make_fold(component_weights=banned)
        with self.db.transaction(force_rollback=True):
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            self.insert_score(
                row,
                release_id=signed.release_id,
                a0_release_id=signed.a0_release_id,
                fit=signed.fit,
                a0_state=signed.a0_state,
                component_weights=psycopg.types.json.Jsonb(banned),
            )
            for changes in (
                dict(a0_state=None),
                dict(a0_release_id=None),
                dict(fit=None),
                dict(a0_state=b"{}"),
                dict(fit=self.fold.fit + b" "),
                dict(own_12=77.0),
                dict(gamma_r=10),
                dict(expected_past_z=0),
                dict(player_id=5002),
                dict(
                    release_id=bad.release_id, a0_release_id=bad.a0_release_id, fit=bad.fit, a0_state=bad.a0_state
                ),
            ):
                self.insert_score(row, **changes)
            for weights in BAD_WEIGHTS:
                self.insert_score(row, component_weights=psycopg.types.json.Jsonb(weights))
                with self.assertRaises(ERROR):
                    score.persist_ability_candidates(
                        self.db, **self.key, rows=[replace(row, component_weights=weights)]
                    )
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.record_gate_result(
                self.db,
                release_id=self.fold.a0_release_id,
                **registry._gate(name="withdrawn", result="fail", evidence_sha256=SOURCE, evaluated_at=NOW),
            )
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            self.insert_score(row)
            with self.assertRaises(ERROR):
                self.compute()

    def test_registered_source_clocks_on_insert_and_replay(self):
        # A snapshot header and matching digests cannot excuse a late event, publication or receipt.
        row = self.compute()
        for field in ("latest_event_at", "latest_published_at", "latest_received_at"):
            with self.subTest(field=field), self.db.transaction(force_rollback=True):
                self.db.execute("SET LOCAL ROLE vega_ml_writer")
                score.persist_ability_candidates(self.db, **self.key, rows=[row])
                self.db.execute(
                    f"""INSERT INTO ml_shadow.snapshot_sources
                    (snapshot_id,source_kind,source_revision,content_sha256,{field})
                    VALUES (%s,'appearances','1',%s,%s)""",
                    (self.sid, SOURCE, NOW - timedelta(hours=2)),
                )
                with self.assertRaises(ERROR):
                    self.compute()
                self.insert_score(row)
                self.db.execute("SET LOCAL ROLE vega_ml_inference")
                with self.assertRaises(ERROR):
                    score.load_ability_candidate(self.db, **self.key, **KEY, arm=row.arm)

    def test_real_m1_profile_replacement_and_no_sql_additive_escape(self):
        from vega.ml_lem_profiles import shrink_goalkeeper_fisher_eb

        # Select evidence yielding the same -0.04 posterior as the v11 parity fixture.
        total = -0.04 * (20 + lem.CANONICAL_GK_PRIOR_PRECISION) - lem.CANONICAL_GK_PRIOR_PRECISION * lem.CANONICAL_GK_PRIOR_MEAN
        stats = shrink_goalkeeper_fisher_eb(score_sum=total, fisher_information=20)
        self.assertAlmostEqual(stats["theta_eb"], -0.04)
        with self.db.transaction(force_rollback=True):
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            self.db.execute(
                """INSERT INTO ml_shadow.goalkeeper_profiles
                (release_id,snapshot_id,player_id,universe,regime,prior_version,eligible_shots,
                 effective_information,theta_raw,theta_eb,posterior_sd,prior_id,prior_precision,prior_mean,penalty_policy,coverage_status)
                VALUES (%s,%s,5001,'men','historical_asof','gk_fisher_eb_v3_1_dev',100,20,%s,%s,%s,
                        'v31_dev_919',%s,-0.015453,'exclude_penalties','sufficient')""",
                (self.lem, self.sid, stats["theta_raw"], stats["theta_eb"], stats["posterior_sd"], lem.CANONICAL_GK_PRIOR_PRECISION),
            )
            profile = score.load_fisher_profile(
                self.db,
                release_id=self.lem,
                snapshot_id=self.sid,
                player_id=5001,
                universe="men",
                regime="historical_asof",
                prior_version=lem.CANONICAL_GK_PRIOR_VERSION,
            )
            self.assertEqual(profile, fisher(self.lem, stats["theta_eb"]))
            with self.assertRaises(ERROR):
                score.load_fisher_profile(self.db, release_id=self.lem, snapshot_id=self.sid, player_id=5001,
                                          universe="men", regime="historical_asof", prior_version="prior-1")
            actual, baseline = keeper((-4.5, 70, 65, 900, 20), {"distribution": 7.0, "depth": -2.0})
            row = keeper_candidate(actual, baseline, profile)
            self.assertEqual(row.own_12, keeper(secondary={"distribution": 7.0, "depth": -2.0})[0]["own"])
            self.insert_score(row, own_12=row.own_11 + 1)
            self.insert_score(row, raw_signal_z=-0.08)
            self.insert_score(row, player_id=5002)
            fallback = keeper_candidate(actual, baseline, None, player_id=5002)
            self.assertEqual(score.persist_ability_candidates(self.db, **self.key, rows=[row, fallback]), 2)
            self.assertEqual(score.load_ability_candidate(self.db, **self.key, **KEY, arm=row.arm), row)
            # A failed parent gate after caching must invalidate the Fisher replay too.
            self.db.execute("SET LOCAL ROLE vega_ml_release_admin")
            ml_registry.record_gate_result(
                self.db,
                release_id=self.lem,
                **registry._gate(name="withdrawn", result="fail", evidence_sha256=SOURCE, evaluated_at=NOW),
            )
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            with self.assertRaises(ERROR):
                score.load_ability_candidate(self.db, **self.key, **KEY, arm=row.arm)

    def test_legacy_corrupt_scouting_row_fails_closed_for_inference(self):
        # Simulate a pre-constraint row strictly within this disposable rollback.
        with self.db.transaction(force_rollback=True):
            self.db.execute("""ALTER TABLE ml_shadow.scouting_profiles
                DROP CONSTRAINT scouting_profiles_dimensions_json_check""")
            self.db.execute("ALTER TABLE ml_shadow.scouting_profiles DISABLE TRIGGER USER")
            doc = deepcopy(DIMS)
            doc["portable_quality"]["metric_values"]["fairValueEur"] = 1
            self.db.execute(
                """INSERT INTO ml_shadow.scouting_profiles
                (release_id,snapshot_id,season_id,player_id,role_group,as_of,recent_minutes,
                 historical_minutes,evidence_coverage,dimensions_json)
                VALUES (%s,%s,2025,5001,'MF',%s,0,0,0,%s::jsonb)""",
                (self.fold.release_id, self.sid, NOW, json.dumps(doc)),
            )
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            with self.assertRaises(ERROR):
                score.load_scouting_profile(self.db, **self.key, **KEY)

    def test_sql_profile_schema_market_dates_and_mutations(self):
        with self.db.transaction(force_rollback=True):
            self.db.execute("SET LOCAL ROLE vega_ml_writer")
            for doc in bad_documents():
                with self.subTest(doc=doc):
                    self.sql_invalid(
                        """INSERT INTO ml_shadow.scouting_profiles
                      (release_id,snapshot_id,season_id,player_id,role_group,as_of,recent_minutes,
                       historical_minutes,evidence_coverage,dimensions_json)
                      VALUES (%s,%s,2025,5001,'MF',%s,0,0,0,%s::jsonb)""",
                        (self.fold.release_id, self.sid, NOW, json.dumps(doc)),
                    )
            for value, valuation, coverage in (
                (0, None, 1),
                (100, None, 1),
                (1, "2025-02-04", 1),
                (-1, "2025-02-02", 1),
                (1, "-infinity", 1),
                (None, None, math.inf),
                (1, "2025-02-01", math.nan),
            ):
                self.sql_invalid(
                    """INSERT INTO ml_shadow.player_market_context
                  (snapshot_id,player_id,as_of_date,valuation_as_of_date,observed_market_value_eur,
                   source_name,source_coverage,source_sha256)
                  VALUES (%s,5001,'2025-02-10',%s,%s,'observed',%s,%s)""",
                    (self.sid, valuation, value, coverage, SOURCE),
                )
            self.assertEqual(
                score.persist_player_market_context(
                    self.db,
                    snapshot_id=self.sid,
                    records=[replace(MARKET, valuation_as_of_date=None, observed_market_value_eur=None)],
                ),
                1,
            )
            self.db.execute("SET LOCAL ROLE vega_ml_inference")
            with self.assertRaises(psycopg.errors.InsufficientPrivilege), self.db.transaction():
                self.db.execute("SELECT observed_market_value_eur FROM ml_shadow.player_market_context")

    def test_plans_immutable_retries_and_reads(self):
        from time import monotonic
        import resource

        row = self.compute()
        tables = ("player_ability_candidates", "scouting_profiles", "player_market_context")
        db = self.db
        market_key = dict(
            snapshot_id=self.sid, player_id=5001, as_of_date=NOW.date(), source_name=MARKET.source_name
        )
        data = (row, PROFILE, MARKET)

        def save(conn, i, item):
            if i == 0:
                return score.persist_ability_candidates(conn, **self.key, rows=[item])
            if i == 1:
                return score.persist_scouting_profiles(conn, **self.key, profiles=[item])
            return score.persist_player_market_context(conn, snapshot_id=self.sid, records=[item])

        def versions():
            return [
                db.execute(
                    f"SELECT xmin::text FROM ml_shadow.{t} WHERE snapshot_id=%s AND player_id=5001", (self.sid,)
                ).fetchone()[0]
                for t in tables
            ]

        # Bounded batches of complete rows outside the timed single-key paths.
        def peak_bytes():
            return resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)

        initial_peak = peak_bytes()
        batch_seconds = []
        start = monotonic()
        for low in range(10000, 20000, 500):
            batch_start = monotonic()
            with db.transaction():
                db.execute("SET LOCAL ROLE vega_ml_writer")
                db.execute("SET LOCAL statement_timeout='8s'")
                for t, cols, vals in (
                    (
                        tables[0],
                        "release_id,season_id,arm,role_group,as_of,own_11,own_12,uncertainty_sd,effective_exposure",
                        "%(rid)s,2025,'v11_incumbent','MF',%(now)s,70,70,2,900",
                    ),
                    (
                        tables[1],
                        "release_id,season_id,role_group,as_of,recent_minutes,historical_minutes,evidence_coverage,dimensions_json",
                        "%(rid)s,2025,'MF',%(now)s,125,1200,0.8,%(doc)s::jsonb",
                    ),
                    (
                        tables[2],
                        "as_of_date,valuation_as_of_date,observed_market_value_eur,source_name,source_coverage,source_sha256",
                        "'2025-02-10','2025-02-01',10000,'observed',1,%(sha)s",
                    ),
                ):
                    db.execute(
                        f"""INSERT INTO ml_shadow.{t} (snapshot_id,player_id,{cols})
                                SELECT %(sid)s,i,{vals} FROM generate_series(%(lo)s::int,%(hi)s::int) i""",
                        dict(
                            sid=self.sid,
                            rid=self.fold.release_id,
                            now=NOW,
                            lo=low,
                            hi=low + 499,
                            doc=json.dumps(PROFILE.dimensions_json),
                            sha=SOURCE,
                        ),
                    )
            batch_seconds.append(monotonic() - batch_start)
        for t in tables:
            db.execute(f"ANALYZE ml_shadow.{t}")

        # Execute the actual worker statements, including constraints and triggers.
        captured = []

        class Capture:
            transaction = db.transaction

            def execute(self, query, params=None):
                if query.lstrip().startswith(("INSERT INTO", "SELECT ")):
                    captured.append((query, params))
                return db.execute(query, params)

        with db.transaction(force_rollback=True):
            db.execute("SET LOCAL ROLE vega_ml_writer")
            for i, item in enumerate(data):
                self.assertEqual(save(Capture(), i, item), 1)
        inserts = [p for p in captured if p[0].lstrip().startswith("INSERT INTO")]
        self.assertEqual(len(inserts), 3)
        plans = {}

        def explain(label, query, params):
            plan = db.execute("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + query, params).fetchone()[0][0]
            plans[label] = plan

            def inspect(node):
                self.assertEqual(node["Temp Written Blocks"], 0)
                if label.endswith(("_read", "_write")):
                    self.assertLessEqual(node["Actual Rows"] + node.get("Rows Removed by Filter", 0), 1)
                for child in node.get("Plans", []):
                    inspect(child)

            inspect(plan["Plan"])
            if label.endswith("_read"):
                self.assertIn("Index", plan["Plan"]["Node Type"])
            elif label.endswith("_write"):
                self.assertEqual(plan["Plan"]["Tuples Inserted"], 1)

        with db.transaction(force_rollback=True):
            db.execute("SET LOCAL ROLE vega_ml_writer")
            for t, (query, params) in zip(tables, inserts):
                explain(t + "_write", query, params)
        with db.transaction():
            db.execute("SET LOCAL ROLE vega_ml_writer")
            for i, item in enumerate(data):
                self.assertEqual(save(db, i, item), 1)
        before = versions()
        with db.transaction():
            db.execute("SET LOCAL ROLE vega_ml_writer")
            captured.clear()
            for i, item in enumerate(data):
                self.assertEqual(save(Capture(), i, item), 0)
            for t in tables:
                query, params = next(p for p in captured if "FROM ml_shadow." + t in p[0])
                explain(t + "_retry_read", query, params)
            for i, changed in enumerate(
                (
                    replace(row, own_11=row.own_11 + 1, own_12=row.own_12 + 1),
                    replace(PROFILE, recent_minutes=25),
                    replace(MARKET, source_coverage=0.5),
                )
            ):
                with self.assertRaises((ERROR, ml_registry.ReleaseConflictError)):
                    save(db, i, changed)
        self.assertEqual(versions(), before)
        with db.transaction():
            db.execute("SET LOCAL ROLE vega_ml_inference")
            captured.clear()
            got = score.load_ability_candidate(Capture(), **self.key, **KEY, arm=row.arm)
            self.assertEqual(got.own_12, row.own_12)
            self.assertEqual(score.load_scouting_profile(Capture(), **self.key, **KEY), PROFILE)
            for index, (query, params) in enumerate(captured):
                name = next((t for t in tables if "FROM ml_shadow." + t in query), None)
                explain(name + "_read" if name else f"provenance_{index}", query, params)
            db.execute("SET LOCAL ROLE vega_ml_evaluator")
            captured.clear()
            self.assertEqual(score.load_player_market_context(Capture(), **market_key), MARKET)
            explain("player_market_context_read", *captured[0])
        for t in tables:
            for statement in ("DELETE FROM", "UPDATE"):
                clause = " SET player_id=player_id" if statement == "UPDATE" else ""
                with self.assertRaises(psycopg.errors.RestrictViolation), db.transaction():
                    db.execute(
                        f"{statement} ml_shadow.{t}{clause} WHERE player_id=5001 AND snapshot_id=%s", (self.sid,)
                    )
        # Symmetric multiset parity for the original projections on unchanged input.
        for table, projection, expected in (
            (
                tables[0],
                "own_11,own_12,component_weights",
                (row.own_11, row.own_12, psycopg.types.json.Jsonb(row.component_weights)),
            ),
            (
                tables[1],
                "role_group,recent_minutes,dimensions_json",
                ("MF", 1420.0, psycopg.types.json.Jsonb(PROFILE.dimensions_json)),
            ),
            (
                tables[2],
                "observed_market_value_eur,valuation_as_of_date,source_sha256",
                (22000000, MARKET.valuation_as_of_date, SOURCE),
            ),
        ):
            delta = db.execute(
                f"""WITH actual AS (
                SELECT {projection} FROM ml_shadow.{table} WHERE snapshot_id=%s AND player_id=5001
                ), expected AS (VALUES (%s,%s,%s))
                (TABLE actual EXCEPT ALL TABLE expected) UNION ALL (TABLE expected EXCEPT ALL TABLE actual)""",
                (self.sid, *expected),
            ).fetchall()
            self.assertEqual(delta, [])
        for t in tables:
            for action in ("write", "read", "retry_read"):
                self.assertIn(t + "_" + action, plans)
        self.assertEqual(
            len(open_matchday_restore.REVIEWED_SCHEMAS), len(set(open_matchday_restore.REVIEWED_SCHEMAS))
        )
        if folder := os.environ.get("VEGA_SCORE_EVIDENCE"):
            result = dict(
                plans=plans,
                rows_per_table_this_snapshot=10001,
                work_mem=db.execute("SHOW work_mem").fetchone()[0],
                server=db.info.server_version,
                xmin=before,
                retry_xmin=versions(),
                elapsed_seconds=monotonic() - start,
                max_batch_seconds=max(batch_seconds),
                initial_peak_bytes=initial_peak,
                process_peak_bytes=peak_bytes(),
            )
            (Path(folder) / "score-512-plans.json").write_text(json.dumps(result, indent=2))


if __name__ == "__main__":
    unittest.main()
