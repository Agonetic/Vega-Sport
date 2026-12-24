"""Shadow-only Score Agonetic v12 and scouting evidence.

The unit is v11 own Elo (blocks + starts), before the club prior and /100 curve.
Fitting happens offline. ScoreFold holds the exact registry-pinned bytes of a
player's held-out estimate and, for B/C, its independently released A0 state.
Only historical_asof evidence is consumed. No serving authorization is implied.
"""

from __future__ import annotations

from dataclasses import dataclass, fields
from datetime import date, datetime, timedelta, timezone
from hashlib import sha256
import json
import math
import sys
from typing import Any, Mapping, Sequence
from uuid import UUID

from psycopg.types.json import Jsonb
from . import level, ml_lem_profiles as lem, ml_registry, ml_tacticrl, unified_engine

GK = level.GOALKEEPER
GK_WEIGHTS = unified_engine.ROLE_BLOCK_WEIGHTS[GK]
COMPONENTS = {
    "v11_incumbent": set(),
    "v12_a_lem": {"lem"},
    "v12_b_pure_a0": {"pure_a0"},
    "v12_c_joint": {"lem", "pure_a0"},
    "v12_d_atomic_research": {"atomic_receiving_contribution"},
    "gk_v5_fisher": set(GK_WEIGHTS),
}
VALID_ABILITY_ARMS = frozenset(COMPONENTS)
VALUATION_CUTOFF_DAYS = 7
# Positive v1 feature contract. No public squad payload, injury, Transfermarkt,
# odds, destination features, score or arbitrary metadata can enter the state.
A0_FEATURES = ("appearances", "matches_14d", "minutes", "rest_days", "starts")
A0_SCHEMA = sha256(ml_registry.canonical_manifest_bytes(A0_FEATURES)).digest()


class ScoreV12ContractError(ValueError):
    """The evidence cannot support this candidate or profile."""


def _require(ok, message):
    if not ok:
        raise ScoreV12ContractError(message)


def _require_utc(ts: datetime) -> datetime:
    _require(isinstance(ts, datetime) and ts.utcoffset() is not None, "Timezone-aware timestamp required")
    return ts.astimezone(timezone.utc)


def _require_finite(val, name):
    _require(
        type(val) in (float, int) and abs(val) <= sys.float_info.max,
        f"{name} must be a finite number",
    )
    return float(val)


def _weights(arm, values):
    _require(arm in COMPONENTS, "Unknown Score arm")
    if values is None:
        values = GK_WEIGHTS if arm == "gk_v5_fisher" else {}
    _require(isinstance(values, Mapping) and values.keys() == COMPONENTS[arm], "Unknown or missing weight")
    weights = {k: _require_finite(v, k) for k, v in values.items()}
    _require(all(0 < v <= 1 for v in weights.values()), "Invalid component weight")
    if arm == "gk_v5_fisher":
        _require(weights == GK_WEIGHTS, "Fixed v11 keeper weights required")
    return weights


def compute_smooth_reliability(effective_exposure: float, prior_k: float = 120.0) -> float:
    n, k = _require_finite(effective_exposure, "exposure"), _require_finite(prior_k, "prior_k")
    _require(n >= 0 and k > 0 and math.isfinite(n + k), "Invalid exposure or shrinkage prior")
    return n / (n + k)


@dataclass(frozen=True)
class GoalkeeperBaseline:
    """Frozen v11 reference inputs, preserving current-year coverage separately from mixed cells."""

    ledger_elo: float
    secondary_elo: float
    minutes: float
    covered_minutes: float
    centre: float
    keeper_scale: float
    tau: float
    starts: float

    @classmethod
    def from_v11(cls, mine, comp_mine, *, covered_minutes, centre, keeper_scale, tau, starts):
        _require(mine and level._acquired(mine)[0] == GK, "Keeper must be the main v11 position")
        components = (comp_mine or {}).get(GK, {})
        # Delegate all three incumbents (Fisher, shot exposure, minutes) to
        # level._value with only the save block present. Never infer L from own.
        exposure = {GK: {"keeper_exposure": components.get("keeper_exposure")}}
        ledger = level._value(mine, {}, comp_mine=exposure)[1][GK][0]
        secondary = components.get("gk_secondary")
        sec_elo = 0.0
        if isinstance(secondary, dict) and secondary:

            def part(name):
                return GK_WEIGHTS[name] * unified_engine.softcap(
                    float(secondary.get(name) or 0), t=level.SOFTCAP_THRESHOLD, limit=level.SOFTCAP_LIMIT
                )

            sec_elo = level.E * (part("distribution") + part("aerial") + part("depth"))
        return cls(ledger, sec_elo, mine[GK][0], covered_minutes, centre, keeper_scale, tau, starts)

    def __post_init__(self):
        for key, value in vars(self).items():
            _require_finite(value, key)
        _require(
            0 <= self.covered_minutes <= self.minutes and self.keeper_scale > 0 and self.tau > 0,
            "Invalid v11 goalkeeper context",
        )

    @property
    def measured(self):
        return level.keeper_measured(self.minutes, self.covered_minutes)

    def own(self, ledger_elo):
        if not self.measured:
            return self.starts
        v = (ledger_elo + self.secondary_elo - self.centre) * self.keeper_scale
        return self.tau * max(v, 0.0) + min(v, 0.0) + self.starts


@dataclass(frozen=True)
class FisherProfile:
    release_id: UUID
    universe: str
    regime: str
    prior_version: str
    theta_eb: float
    effective_information: float
    coverage_status: str


def load_fisher_profile(conn, *, release_id, snapshot_id, player_id, universe, regime,
                        prior_version=lem.CANONICAL_GK_PRIOR_VERSION):
    _require(prior_version == lem.CANONICAL_GK_PRIOR_VERSION, "Score v12 requires the frozen v3.1 dev calibration")
    row = conn.execute(
        """
        SELECT release_id, universe, regime, prior_version, theta_eb, effective_information, coverage_status,
               prior_id, prior_precision, prior_mean, penalty_policy, theta_raw, posterior_sd
        FROM ml_shadow.goalkeeper_profiles
        WHERE release_id=%s AND snapshot_id=%s AND player_id=%s AND universe=%s AND regime=%s AND prior_version=%s
        """,
        (release_id, snapshot_id, player_id, universe, regime, prior_version),
    ).fetchone()
    if row is None:
        return None
    # #508 admits the historical geometry and frozen stack under different uses.
    use = {"historical_asof": "historical_asof", "production_frozen": "completed_match_serving"}
    info = _permitted(conn, release_id, use[regime])
    _require(
        info["program"] == "m1_lem"
        and info["model_version"] == "vega-lem-v5.1"
        and info["git_sha"] == ml_registry.LEM_V51_GIT_SHA,
        "Wrong keeper evidence release",
    )
    profile = FisherProfile(*row[:7])
    prior = lem.GoalkeeperPrior(profile.prior_version, *row[7:11])
    _require(prior == lem.CANONICAL_GK_PRIOR, "Incorrect Fisher calibration")
    info, raw = profile.effective_information, row[11]
    _require(math.isfinite(info) and info >= 0 and (info == 0 or raw is not None), "Invalid Fisher information")
    expected = lem.shrink_goalkeeper_fisher_eb(score_sum=(raw or 0) * info, fisher_information=info)
    _require(
        (not info or abs(profile.theta_eb - expected["theta_eb"]) < 1e-12)
        and abs(row[12] - expected["posterior_sd"]) < 1e-12
        and profile.coverage_status == expected["coverage_status"],
        "Fisher posterior differs from the frozen calibration",
    )
    return profile


@dataclass(frozen=True)
class ScoreFold:
    """Two canonical JSON artifacts bound to a release and snapshot, never caller assertions."""

    release_id: UUID
    snapshot_id: UUID
    fit: bytes
    a0_release_id: UUID | None = None
    a0_state: bytes | None = None

    @property
    def a0_state_sha256(self):
        return sha256(self.a0_state).digest() if self.a0_state is not None else None


@dataclass(frozen=True)
class AbilityCandidateRow:
    season_id: int
    player_id: int
    arm: str
    role_group: str
    as_of: datetime
    own_11: float
    raw_signal_z: float | None
    expected_past_z: float | None
    innovation_e: float
    reliability_r: float
    scale_s: float
    gamma_r: float
    own_12: float
    uncertainty_sd: float
    effective_exposure: float
    fallback_reason: str | None
    component_weights: dict[str, float]
    prior_k: float
    fold: ScoreFold | None
    goalkeeper: GoalkeeperBaseline | None
    fisher: FisherProfile | None


def _artifact(raw):
    _require(type(raw) is bytes and 0 < len(raw) <= 8192, "Missing or oversized score artifact")
    try:
        doc = json.loads(raw)
        _require(
            type(doc) is dict and ml_registry.canonical_manifest_bytes(doc) == raw, "Noncanonical score artifact"
        )
        return doc
    except (ValueError, RecursionError) as exc:
        raise ScoreV12ContractError("Malformed score artifact") from exc


def _clock(doc, key):
    try:
        value = _require_utc(datetime.fromisoformat(doc[key]))
        _require(value.isoformat() == doc[key], "Noncanonical UTC timestamp")
        return value
    except (ValueError, KeyError, TypeError) as exc:
        raise ScoreV12ContractError(f"Invalid {key}") from exc


def _permitted(conn, rid, use="historical_asof"):
    try:
        return ml_registry.verify_release_permitted(conn, rid, use)
    except (ml_registry.ReleasePermissionError, ml_registry.GateAValidationError) as exc:
        raise ScoreV12ContractError("Ineligible score release") from exc


def _source_digest(conn, snapshot_id, as_of):
    snapshot = conn.execute(
        """SELECT s.source_manifest_sha256 FROM ml_shadow.input_snapshots s
           WHERE s.snapshot_id=%s AND s.as_of=%s AND s.observation_cutoff<=s.as_of
           AND NOT EXISTS (
             SELECT FROM ml_shadow.snapshot_sources x WHERE x.snapshot_id=s.snapshot_id
               AND greatest(x.latest_event_at,x.latest_published_at,x.latest_received_at)>s.observation_cutoff
           )""",
        (snapshot_id, as_of),
    ).fetchone()
    _require(snapshot, "Snapshot is not available at prediction time")
    return bytes(snapshot[0]).hex()


def _verify_fold(conn, row):
    fold = row.fold
    _require(conn is not None and isinstance(fold, ScoreFold), "A registered held-out estimate is required")
    doc = _artifact(fold.fit)
    cutoff = _clock(doc, "training_cutoff")
    embargo = _clock(doc, "embargo_end")
    _require(
        cutoff < embargo <= row.as_of and doc.get("prediction_as_of") == row.as_of.isoformat(),
        "Prediction outside the held-out window",
    )
    count, held, train = (doc.get(k) for k in ("fold_count", "fold_id", "training_folds"))
    # Split by stable player ID, never by club, season or transfer.
    _require(
        type(count) is int
        and 2 <= count <= 128
        and type(held) is int
        and held == row.player_id % count
        and type(train) is list
        and train
        and all(type(i) is int and 0 <= i < count and i != held for i in train)
        and len(set(train)) == len(train),
        "Invalid player-disjoint folds",
    )
    common = dict(
        season_id=row.season_id,
        player_id=row.player_id,
        role_group=row.role_group,
        player_exclusion_policy="player_disjoint",
        fold_count=count,
        fold_id=held,
        training_folds=train,
        training_cutoff=cutoff.isoformat(),
        embargo_end=embargo.isoformat(),
        prediction_as_of=row.as_of.isoformat(),
        source_snapshot_sha256=_source_digest(conn, fold.snapshot_id, row.as_of),
    )
    expected = common | {
        k: getattr(row, k)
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
    suffix = f"{row.season_id}/{row.player_id}"
    a0 = "pure_a0" in row.component_weights
    if a0:
        state = _artifact(fold.a0_state)
        _require(
            isinstance(fold.a0_release_id, UUID) and fold.a0_release_id != fold.release_id,
            "Missing independent A0 release",
        )
        features = state.get("features")
        _require(type(features) is dict and features.keys() == set(A0_FEATURES), "Unknown A0 feature")
        for key, v in features.items():
            _require(_require_finite(v, key) >= 0, "Invalid A0 feature")
        z = state.get("raw_signal_z")
        if z is not None:
            _require_finite(z, "A0 signal")
        expected_state = common | dict(
            features=features,
            feature_schema=list(A0_FEATURES),
            feature_schema_sha256=A0_SCHEMA.hex(),
            raw_signal_z=z,
        )
        _require(
            ml_registry.canonical_manifest_bytes(expected_state) == fold.a0_state
            and (z == row.raw_signal_z or row.arm == "v12_c_joint" and z is not None),
            "State, feature schema or prediction mismatch",
        )
        expected.update(
            a0_state_sha256=fold.a0_state_sha256.hex(),
            a0_release_id=str(fold.a0_release_id),
            feature_schema_sha256=A0_SCHEMA.hex(),
        )
    else:
        _require(fold.a0_release_id is None and fold.a0_state is None, "Unexpected A0 evidence")
    _require(
        doc == expected and type(doc["season_id"]) is int and type(doc["player_id"]) is int,
        "Candidate differs from the held-out fold",
    )
    for key in (
        "raw_signal_z",
        "expected_past_z",
        "gamma_r",
        "scale_s",
        "prior_k",
        "effective_exposure",
        "uncertainty_sd",
    ):
        if doc[key] is not None:
            _require_finite(doc[key], key)
    _weights(row.arm, doc["component_weights"])

    # The registry is the trust root. Check both pins, the actual bytes, the
    # parent edge, the permission gates and the independent release clocks.
    def verify(rid, program, name, digest):
        info = _permitted(conn, rid)
        art = ml_registry.verify_artifact_regime(conn, rid, name, "historical_asof", as_of=row.as_of)
        release = conn.execute(
            """SELECT trained_through, frozen_at, feature_schema_sha256, parent_release_ids
            FROM ml_shadow.model_releases WHERE release_id=%s""",
            (rid,),
        ).fetchone()
        _require(
            info["program"] == program
            and art["sha256"] == digest
            and release
            and release[0] == cutoff
            and release[1] <= row.as_of
            and (not a0 or release[2] == art["schema_sha256"] == A0_SCHEMA),
            "Wrong program, timestamp or artifact digest",
        )
        return release[3]

    try:
        parents = verify(
            fold.release_id, "score_v12_scouting", f"score_fold/{suffix}/{row.arm}", sha256(fold.fit).digest()
        )
        if a0:
            _require(fold.a0_release_id in parents, "A0 release is not a score parent")
            verify(fold.a0_release_id, "m2_pure_a0", f"pure_a0_state/{suffix}", fold.a0_state_sha256)
    except (ml_registry.ReleasePermissionError, ml_registry.GateAValidationError) as exc:
        raise ScoreV12ContractError("Ineligible score evidence") from exc


def compute_cross_fitted_score_v12(
    *,
    season_id: int,
    player_id: int,
    arm: str,
    role_group: str,
    as_of: datetime,
    own_11: float,
    raw_signal_z: float | None,
    expected_past_z: float | None,
    effective_exposure: float,
    uncertainty_sd: float,
    gamma_r: float,
    scale_s: float = 1.0,
    prior_k: float = 120.0,
    component_weights: Mapping[str, float] | None = None,
    conn=None,
    fold: ScoreFold | None = None,
    goalkeeper: GoalkeeperBaseline | None = None,
    fisher: FisherProfile | None = None,
) -> AbilityCandidateRow:
    """Consume already fitted estimates. A keeper is never sent through the additive model."""
    weights = _weights(arm, component_weights)
    ts = _require_utc(as_of)
    _require(type(role_group) is str and role_group.strip() == role_group and role_group, "Invalid role")
    keeper = role_group.lower() in ("gk", GK)
    if keeper:
        role_group = "GK"
    _require(type(player_id) is int and player_id > 0 and type(season_id) is int, "Invalid player or season")
    o11 = _require_finite(own_11, "own_11")
    unc = _require_finite(uncertainty_sd, "uncertainty")
    n = _require_finite(effective_exposure, "exposure")
    g = _require_finite(gamma_r, "gamma")
    s = _require_finite(scale_s, "scale")
    k = _require_finite(prior_k, "prior_k")
    _require(n >= 0 and unc >= 0 and s > 0 and k > 0, "Invalid exposure, uncertainty, scale or prior")
    z = None if raw_signal_z is None else _require_finite(raw_signal_z, "raw_signal_z")
    ez = None if expected_past_z is None else _require_finite(expected_past_z, "expected_past_z")
    o12, innovation, rel, reason = o11, 0.0, 0.0, None
    if arm != "gk_v5_fisher":
        _require(goalkeeper is None and fisher is None, "Unexpected keeper evidence")
    if arm == "v11_incumbent":
        _require(fold is None, "Incumbent cannot consume a challenger fold")
        z = ez = None
        s, g = 1.0, 0.0
    elif arm == "gk_v5_fisher":
        _require(
            keeper and fold is None and z is None and ez is None and g == 0 and s == 1 and n == 0,
            "Keeper requires v11 components and a Fisher profile only",
        )
        _require(
            isinstance(goalkeeper, GoalkeeperBaseline) and goalkeeper.own(goalkeeper.ledger_elo) == o11,
            "Keeper baseline must reproduce own_11",
        )
        reason = "missing_challenger_signal"
        if fisher is not None:
            _require(fisher.prior_version == lem.CANONICAL_GK_PRIOR_VERSION, "Wrong Fisher prior version")
            z = _require_finite(fisher.theta_eb, "theta_eb")
            n = _require_finite(fisher.effective_information, "effective_information")
            _require(
                n >= 0 and fisher.coverage_status in ("unmeasured", "low_information", "sufficient"),
                "Invalid Fisher coverage",
            )
            if not goalkeeper.measured or n == 0 or fisher.coverage_status == "unmeasured":
                reason = "unmeasured"
            else:
                # The actual _value uses ledger_val + E * sec_z. ledger_val
                # already occupies the 0.60 L slot in Elo. Multiplying it by
                # 0.60 again would shrink v11. #508 uses goal - PSxG.
                ledger = level.GOAL * (level.KEEPER_V90_REF * -z)
                o12 = goalkeeper.own(ledger)
                innovation = ledger - goalkeeper.ledger_elo
                rel, reason = 1.0, None
    else:
        _require(not keeper, "GK cannot receive additive ability evidence")
        if n == 0 or z is None or ez is None:
            reason = "zero_exposure" if not n else "missing_challenger_signal"
        else:
            rel = compute_smooth_reliability(n, k)
            innovation = z - ez
            o12 = o11 + g * rel * s * innovation
    row = AbilityCandidateRow(
        season_id,
        player_id,
        arm,
        role_group,
        ts,
        o11,
        z,
        ez,
        _require_finite(innovation, "innovation"),
        rel,
        s,
        g,
        _require_finite(o12, "own_12"),
        unc,
        n,
        reason,
        weights,
        k,
        fold,
        goalkeeper,
        fisher,
    )
    if arm not in ("v11_incumbent", "gk_v5_fisher"):
        _verify_fold(conn, row)
    return row


@dataclass(frozen=True)
class ScoutingProfileRow:
    season_id: int
    player_id: int
    role_group: str
    as_of: datetime
    ability_percentile: float | None
    ability_uncertainty_sd: float | None
    recent_minutes: float
    historical_minutes: float
    opp_adjusted_contribution: float | None
    evidence_coverage: float
    availability_ratio: float | None
    age_years: float | None
    dimensions_json: dict[str, Any]
    signing_request_sha256: bytes | None = None


def persist_scouting_atomic_contributions(
    conn, *, atomic_release_id, atomic_snapshot_id, manifest, parquet_path, identity_snapshot_path
) -> int:
    """Replay the registered Parquet and dated identity map. A float or a claimed hash is insufficient."""
    with lem.verified_atomic_a2(
        conn, release_id=atomic_release_id, snapshot_id=atomic_snapshot_id, manifest=manifest,
        parquet_path=parquet_path, identity_snapshot_path=identity_snapshot_path,
    ) as (digest, _):
        # The stage contains only rows reconciled against #508 in this transaction.
        return conn.execute(
            """INSERT INTO ml_shadow.scouting_atomic_contributions
               (atomic_release_id,atomic_snapshot_id,player_id,research_split,role_group,
                atomic_receiving_contribution,source_artifact_sha256)
               SELECT %s,%s,player_id,split,role_group,eb,%s FROM pg_temp.lem_atomic
               WHERE player_id IS NOT NULL ON CONFLICT DO NOTHING""",
            (atomic_release_id, atomic_snapshot_id, digest),
        ).rowcount


def validate_scouting_dimensions(doc, *, recent_minutes=None, historical_minutes=None, evidence_coverage=None):
    """Validate one complete signing observation, or a profile without signing evidence."""
    _require(type(doc) is dict, "Expected scouting object")
    for key, value in doc.items():
        if key == "style_cluster":
            _require(value == "deep_progressor", "Unknown style")
        elif key == "conditional_output":
            _require(type(value) is dict and value == doc.get("immediate_fit"), "Conflicting conditional output")
        elif key == "conditional_fit_status":
            _require(value in ("EXPLORATORY", "INSUFFICIENT_EVIDENCE", "UNAVAILABLE"), "Invalid fit status")
        else:
            _require(
                key in ml_tacticrl.REQUIRED_SIGNING_DIMENSIONS
                and type(value) is dict
                and value.keys()
                == {
                    "status",
                    "metric_values",
                    "support_counts",
                    "uncertainty",
                    "reason_codes",
                    "evidence_release_id",
                }
                and type(value["reason_codes"]) is list
                and type(value["evidence_release_id"]) is str,
                "Unknown or malformed scouting dimension",
            )
            try:
                rid = UUID(value["evidence_release_id"])
                _require(str(rid) == value["evidence_release_id"], "Invalid evidence release ID")
                ml_tacticrl.validate_dimension_payload(
                    ml_tacticrl.DecisionDimensionPayload(
                        key,
                        value["status"],
                        value["metric_values"],
                        value["uncertainty"],
                        value["support_counts"],
                        tuple(value["reason_codes"]),
                        rid,
                    )
                )
            except (TypeError, ValueError, OverflowError) as exc:
                raise ScoreV12ContractError(f"Invalid {key} evidence") from exc
    names = set(ml_tacticrl.REQUIRED_SIGNING_DIMENSIONS)
    if not names.intersection(doc):
        _require(doc.get("conditional_fit_status", "UNAVAILABLE") == "UNAVAILABLE", "Unbound fit status")
        return
    _require(names.issubset(doc), "Incomplete signing evidence")
    quality, fit = doc["portable_quality"], doc["immediate_fit"]
    minutes = quality["support_counts"]["observed_minutes"]
    _require(
        minutes == fit["support_counts"]["observed_minutes"]
        and doc.get("conditional_fit_status", fit["status"]) == fit["status"]
        and all(doc[name]["evidence_release_id"] == quality["evidence_release_id"] for name in names
                if name != "adaptation_burden" or "lem_v5_snapshot_used" not in doc[name]["metric_values"]),
        "Conflicting signing support or release",
    )
    if any(v is not None for v in (recent_minutes, historical_minutes, evidence_coverage)):
        recent = _require_finite(recent_minutes, "recent_minutes")
        historical = _require_finite(historical_minutes, "historical_minutes")
        coverage = _require_finite(evidence_coverage, "evidence_coverage")
        _require(
            recent >= 0 and historical >= 0 and recent + historical == minutes
            and coverage == min(minutes / 450.0, 1.0),
            "Profile exposure differs from signing support",
        )


def _verify_scouting_profile(conn, release_id, snapshot_id, profile):
    p = profile
    validate_scouting_dimensions(p.dimensions_json, recent_minutes=p.recent_minutes,
                                 historical_minutes=p.historical_minutes, evidence_coverage=p.evidence_coverage)
    key = p.signing_request_sha256
    if "portable_quality" not in p.dimensions_json:
        _require(key is None, "Unexpected signing request")
        return
    _require(type(key) is bytes and len(key) == 32, "Missing signing request")
    _require(_permitted(conn, release_id)["program"] == "score_v12_scouting", "Wrong scouting release")
    _source_digest(conn, snapshot_id, _require_utc(p.as_of))
    try:
        # Re-authenticate every dimension, including destination-specific counts
        # and the training-transfer count that a minute threshold cannot prove.
        report = ml_tacticrl._cached(conn, key)
    except (ml_tacticrl.TacticRLContractError, ml_registry.ReleasePermissionError) as exc:
        raise ScoreV12ContractError("Unverified signing report") from exc
    _require(report is not None and report.request_type == "signing" and report.player_id == p.player_id
             and report.input_snapshot_id == snapshot_id and report.decision_at == p.as_of,
             "Wrong player, as-of or signing snapshot")
    evidence = json.loads(report.input_envelope)["evidence"]
    _require(evidence["recent_minutes"] == p.recent_minutes and evidence["historical_minutes"] == p.historical_minutes
             and all(p.dimensions_json[k] == v for k, v in report.result_json["dimensions"].items()),
             "Profile differs from authenticated signing evidence")


@dataclass(frozen=True)
class PlayerMarketContextRow:
    player_id: int
    as_of_date: date
    valuation_as_of_date: date | None
    observed_market_value_eur: int | None
    contract_expires_on: date | None
    source_name: str
    source_coverage: float
    source_sha256: bytes


def _validate_market(rec):
    amount = rec.observed_market_value_eur
    _require(
        type(rec.as_of_date) is date
        and (
            amount is None
            or (type(amount) is int and 0 <= amount < 2**63 and rec.valuation_as_of_date is not None)
        ),
        "Observed amount requires a valuation date and nonnegative bigint",
    )
    if rec.valuation_as_of_date is not None:
        _require(
            type(rec.valuation_as_of_date) is date
            and rec.as_of_date - rec.valuation_as_of_date >= timedelta(days=VALUATION_CUTOFF_DAYS),
            "Observed valuation must be at least seven days old",
        )
    _require(0 <= _require_finite(rec.source_coverage, "source_coverage") <= 1, "Invalid source coverage")


# All names are internal constants. Check the full payload after a conflict
# in a second statement (new READ COMMITTED snapshot after a concurrent insert).
@dataclass(frozen=True)
class _Table:
    name: str
    keys: tuple[str, ...]
    columns: tuple[str, ...]

    @property
    def insert(self):
        names = tuple(dict.fromkeys(self.keys + self.columns))
        values = ", ".join(f"%({k})s" for k in names)
        return (
            f"INSERT INTO ml_shadow.{self.name} ({', '.join(names)}) VALUES ({values}) "
            f"ON CONFLICT ({', '.join(self.keys)}) DO NOTHING"
        )

    @property
    def select(self):
        where = " AND ".join(f"{k}=%({k})s" for k in self.keys)
        return f"SELECT {', '.join(self.columns)} FROM ml_shadow.{self.name} WHERE {where}"

    def append(self, conn, params):
        if conn.execute(self.insert, params).rowcount:
            return 1
        check = " AND ".join(f"{k} IS NOT DISTINCT FROM %({k})s" for k in self.columns)
        if conn.execute(self.select + " AND " + check, params).fetchone() is None:
            raise ml_registry.ReleaseConflictError(f"Conflicting immutable {self.name} retry")
        return 0


_PLAYER = ("release_id", "snapshot_id", "season_id", "player_id")
_AB_VALUES = tuple(f.name for f in fields(AbilityCandidateRow) if f.name not in ("fold", "goalkeeper", "fisher"))
_ABILITY = _Table(
    "player_ability_candidates",
    _PLAYER + ("arm",),
    _AB_VALUES
    + (
        "fit",
        "a0_release_id",
        "a0_state",
        "gk_baseline",
        "gk_release_id",
        "gk_universe",
        "gk_regime",
        "gk_prior_version",
        "gk_coverage",
    ),
)
_PROFILE = _Table("scouting_profiles", _PLAYER, tuple(f.name for f in fields(ScoutingProfileRow)))
_MARKET = _Table(
    "player_market_context",
    ("snapshot_id", "player_id", "as_of_date", "source_name"),
    tuple(f.name for f in fields(PlayerMarketContextRow)),
)
INSERT_ABILITY = _ABILITY.insert


def ability_params(*, release_id, snapshot_id, row):
    fold, base, gk = row.fold, row.goalkeeper, row.fisher
    if fold:
        _require((release_id, snapshot_id) == (fold.release_id, fold.snapshot_id), "Different fold identity")
    params = {k: getattr(row, k) for k in _AB_VALUES}
    params.update(
        release_id=release_id,
        snapshot_id=snapshot_id,
        component_weights=Jsonb(_weights(row.arm, row.component_weights)),
        fit=fold.fit if fold else None,
        a0_release_id=fold.a0_release_id if fold else None,
        a0_state=fold.a0_state if fold else None,
        gk_baseline=Jsonb(vars(base)) if base else None,
        gk_release_id=gk.release_id if gk else None,
        gk_universe=gk.universe if gk else None,
        gk_regime=gk.regime if gk else None,
        gk_prior_version=gk.prior_version if gk else None,
        gk_coverage=gk.coverage_status if gk else None,
    )
    return params


def persist_ability_candidates(
    conn, *, release_id: UUID, snapshot_id: UUID, rows: Sequence[AbilityCandidateRow]
) -> int:
    with conn.transaction():
        return sum(
            _ABILITY.append(conn, ability_params(release_id=release_id, snapshot_id=snapshot_id, row=r))
            for r in rows
        )


def load_ability_candidate(conn, *, release_id, snapshot_id, season_id, player_id, arm):
    key = dict(release_id=release_id, snapshot_id=snapshot_id, season_id=season_id, player_id=player_id, arm=arm)
    result = conn.execute(_ABILITY.select, key).fetchone()
    if result is None:
        return None
    d = dict(zip(_ABILITY.columns, result, strict=True))
    d["as_of"] = _require_utc(d["as_of"])
    fold = ScoreFold(release_id, snapshot_id, d["fit"], d["a0_release_id"], d["a0_state"]) if d["fit"] else None
    base = GoalkeeperBaseline(**d["gk_baseline"]) if d["gk_baseline"] else None
    profile = (
        FisherProfile(
            d["gk_release_id"],
            d["gk_universe"],
            d["gk_regime"],
            d["gk_prior_version"],
            d["raw_signal_z"],
            d["effective_exposure"],
            d["gk_coverage"],
        )
        if d["gk_release_id"]
        else None
    )
    row = AbilityCandidateRow(**{k: d[k] for k in _AB_VALUES}, fold=fold, goalkeeper=base, fisher=profile)
    _weights(row.arm, row.component_weights)
    if row.arm not in ("v11_incumbent", "gk_v5_fisher"):
        _verify_fold(conn, row)
    else:
        _source_digest(conn, snapshot_id, row.as_of)
        _require(_permitted(conn, release_id)["program"] == "score_v12_scouting", "Wrong score release")
        if profile:
            verified = load_fisher_profile(
                conn,
                release_id=profile.release_id,
                snapshot_id=snapshot_id,
                player_id=player_id,
                universe=profile.universe,
                regime=profile.regime,
                prior_version=profile.prior_version,
            )
            _require(verified == profile, "Invalid cached keeper profile")
    return row


def persist_scouting_profiles(
    conn, *, release_id: UUID, snapshot_id: UUID, profiles: Sequence[ScoutingProfileRow]
) -> int:
    inserted = 0
    with conn.transaction():
        for p in profiles:
            _verify_scouting_profile(conn, release_id, snapshot_id, p)
            params = dict(
                vars(p),
                release_id=release_id,
                snapshot_id=snapshot_id,
                as_of=_require_utc(p.as_of),
                dimensions_json=Jsonb(p.dimensions_json),
            )
            inserted += _PROFILE.append(conn, params)
    return inserted


def load_scouting_profile(conn, *, release_id, snapshot_id, season_id, player_id):
    key = dict(release_id=release_id, snapshot_id=snapshot_id, season_id=season_id, player_id=player_id)
    row = conn.execute(_PROFILE.select, key).fetchone()
    if row is None:
        return None
    profile = ScoutingProfileRow(*row)
    _verify_scouting_profile(conn, release_id, snapshot_id, profile)
    return profile


def persist_player_market_context(conn, *, snapshot_id: UUID, records: Sequence[PlayerMarketContextRow]) -> int:
    inserted = 0
    with conn.transaction():
        for rec in records:
            _validate_market(rec)
            inserted += _MARKET.append(conn, dict(vars(rec), snapshot_id=snapshot_id))
    return inserted


def load_player_market_context(conn, *, snapshot_id, player_id, as_of_date, source_name):
    key = dict(snapshot_id=snapshot_id, player_id=player_id, as_of_date=as_of_date, source_name=source_name)
    row = conn.execute(_MARKET.select, key).fetchone()
    if row is None:
        return None
    rec = PlayerMarketContextRow(*row)
    _validate_market(rec)
    return rec
