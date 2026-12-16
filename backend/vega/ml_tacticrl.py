"""Closed, replay-only TacticRL v3.1 decision cache (historical 8696b4a and Point 1 5f18d3c).

Only the factual anchor and descriptive evidence cross this boundary. The canonical
document is rebuilt from typed, independently qualified dimensions on write and read.
Raw events, model weights, training evidence and grids contribute to the cache key
but cannot supply generated text, recommendations or an arbitrary response object.
"""

from __future__ import annotations

from dataclasses import dataclass, fields, replace
from datetime import date, datetime, timezone
import hashlib
import json
import math
import re
from typing import Any, Mapping
from uuid import UUID, uuid4

import numpy as np

from . import ml_grid, ml_ledger, ml_lem_atlas_livewp as livewp, ml_lem_profiles as lem, ml_registry

TACTICRL_SCHEMA_VERSION = "vega-tactic-rl-v3.1-shadow-v3"
EURO_CONVERSION_POLICY = "PROHIBITED_UNTIL_CAUSAL_CERTIFICATION"
CONDITIONAL_PRODUCTION_MIN_MINUTES = 180

VALID_REQUEST_TYPES = frozenset({"prematch", "halftime", "signing"})
REQUIRED_SIGNING_DIMENSIONS: tuple[str, ...] = (
    "portable_quality",
    "immediate_fit",
    "teammate_redistribution",
    "unlocked_plans",
    "adaptation_burden",
)

# Both v3.1 releases share this capability manifest.
DEFAULT_V31_CAPABILITY_MANIFEST: dict[str, dict[str, Any]] = {
    "repertoire_m3_conditional_club": {
        "status": "SUPPORTED",
        "m_regimes": 3,
        "opponent_style_in_forecast": False,
    },
    "two_marginal_ipf_anchoring": {
        "status": "SUPPORTED",
        "margin_tol": 1e-10,
    },
    "factual_copilot_anchor": {
        "status": "SUPPORTED",
    },
    "portable_quality": {
        "status": "SUPPORTED",
    },
    "conditional_signing_production": {
        "status": "EXPLORATORY",
        "min_minutes_condition": CONDITIONAL_PRODUCTION_MIN_MINUTES,
        "targets": ["shots_xg", "prog_passes", "def_actions"],
    },
    "m1_state_overlap_descriptive": {
        "status": "EXPLORATORY",
    },
    "generative_branching_h1_h3_h5": {
        "status": "UNAVAILABLE",
        "reason": "world_model_gates_failed_v31",
    },
    "tactical_intervention_recommendations": {
        "status": "ABSTAIN",
        "reason": "action_outcome_ll_gate_failed",
    },
    "numerical_hold_forecast": {
        "status": "UNAVAILABLE",
        "reason": "hold_counterfactual_unidentified",
    },
    "signing_utilization": {
        "status": "UNAVAILABLE",
        "reason": "utilization_model_revoked_v31",
    },
    "teammate_redistribution": {
        "status": "UNAVAILABLE",
        "reason": "redistribution_unidentified_v31",
    },
    "unlocked_tactical_plans": {
        "status": "UNAVAILABLE",
        "reason": "unlocked_plans_revoked_v31",
    },
    "opponent_adaptation": {
        "status": "UNAVAILABLE",
        "reason": "opponent_adaptation_revoked_v31",
    },
    "named_ht_substitution_advice": {
        "status": "UNAVAILABLE",
        "reason": "named_sub_advice_revoked_v31",
    },
    "euro_monetary_conversion": {
        "status": "UNAVAILABLE",
        "policy": EURO_CONVERSION_POLICY,
    },
}


class TacticRLContractError(ValueError):
    """Raised when a TacticRL v3.1 report, dimension, anchor, or IPF invariant is violated."""


def _canonical_json_bytes(payload: Any) -> bytes:
    return json.dumps(
        payload,
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
        allow_nan=False,
    ).encode("utf-8")


def _canonical_sha256(payload: Any) -> bytes:
    return hashlib.sha256(_canonical_json_bytes(payload)).digest()


def capability_manifest_sha256(manifest: Mapping[str, Any] = DEFAULT_V31_CAPABILITY_MANIFEST) -> bytes:
    return _canonical_sha256(manifest)


def _normalize_ts(ts: datetime) -> datetime:
    if ts.tzinfo is None:
        raise TacticRLContractError("Timestamps must be timezone-aware UTC datetimes")
    return ts.astimezone(timezone.utc)


def summarize_scoreline_grid(
    grid: np.ndarray,
    *,
    home_score_cur: int = 0,
    away_score_cur: int = 0,
) -> dict[str, float]:
    """Derive 100% coherent final-match markets from a remaining-goals grid + separate current scores."""
    hc = int(home_score_cur)
    ac = int(away_score_cur)
    if hc < 0 or ac < 0:
        raise TacticRLContractError(f"Current scores must be non-negative, got ({hc}, {ac})")
    g = np.asarray(grid, dtype=np.float64)
    if g.ndim != 2 or g.shape[0] != g.shape[1] or g.shape[0] < 2:
        raise TacticRLContractError(f"Expected square 2D score grid, got shape {g.shape}")
    if not np.isfinite(g).all() or float(np.min(g)) < 0.0:
        raise TacticRLContractError("Score grid contains negative or non-finite values")
    total = float(np.sum(g))
    if not math.isclose(total, 1.0, rel_tol=0.0, abs_tol=1e-6):
        raise TacticRLContractError(f"Score grid must sum to 1.0, got {total}")
    g = g / total

    gh, ga = g.shape
    dh = np.arange(gh, dtype=np.int64)[:, None]
    da = np.arange(ga, dtype=np.int64)[None, :]
    fh = hc + dh
    fa = ac + da
    fdiff = fh - fa

    p_win = float(np.sum(g[fdiff > 0]))
    p_draw = float(np.sum(g[fdiff == 0]))
    p_loss = float(np.sum(g[fdiff < 0]))
    exp_dh = float(np.sum(g * dh))
    exp_da = float(np.sum(g * da))

    return {
        "p_win": p_win,
        "p_draw": p_draw,
        "p_loss": p_loss,
        "exp_pts_home": 3.0 * p_win + p_draw,
        "exp_pts_away": 3.0 * p_loss + p_draw,
        "exp_rem_goals_home": exp_dh,
        "exp_rem_goals_away": exp_da,
        "exp_goals_home": float(hc) + exp_dh,
        "exp_goals_away": float(ac) + exp_da,
        "p_0_0": float(np.sum(g[(fh == 0) & (fa == 0)])),
        "p_1_1": float(np.sum(g[(fh == 1) & (fa == 1)])),
        "p_btts": float(np.sum(g[(fh >= 1) & (fa >= 1)])),
        "p_over_2_5": float(np.sum(g[(fh + fa) >= 3])),
    }


def project_remaining_grid_to_wdl_anchor(
    base_rem_grid: np.ndarray,
    target_wdl: tuple[float, float, float],
    *,
    home_score_cur: int = 0,
    away_score_cur: int = 0,
) -> tuple[np.ndarray, float]:
    """Minimum-KL projection of a remaining-goals grid onto an exact WDL marginal anchor (LiveWP v2.1)."""
    hc = int(home_score_cur)
    ac = int(away_score_cur)
    if hc < 0 or ac < 0:
        raise TacticRLContractError("Current scores must be non-negative")
    g0 = np.asarray(base_rem_grid, dtype=np.float64)
    tp = np.asarray(target_wdl, dtype=np.float64)
    if g0.ndim != 2 or g0.shape[0] != g0.shape[1]:
        raise TacticRLContractError("base_rem_grid must be square 2D")
    if tp.shape != (3,):
        raise TacticRLContractError("target_wdl must have length 3")
    if any(not np.isfinite(x).all() or float(np.min(x)) < 0.0 or float(np.sum(x)) <= 0.0 for x in (g0, tp)):
        raise TacticRLContractError("Invalid WDL projection inputs")

    g0 = g0 / float(np.sum(g0))
    tp = tp / float(np.sum(tp))

    gh, ga = g0.shape
    fdiff = (hc + np.arange(gh)[:, None]) - (ac + np.arange(ga)[None, :])
    masks = (fdiff > 0, fdiff == 0, fdiff < 0)

    proj = np.zeros_like(g0)
    for mask, target_mass in zip(masks, tp):
        if target_mass <= 0.0:
            continue
        cur_mass = float(np.sum(g0[mask]))
        if cur_mass <= 0.0:
            raise TacticRLContractError("Infeasible WDL support in base remaining-goals grid")
        proj[mask] = g0[mask] * (target_mass / cur_mass)
    proj /= float(np.sum(proj))

    pos = (proj > 1e-15) & (g0 > 1e-15)
    kl = float(np.sum(proj[pos] * (np.log(proj[pos]) - np.log(g0[pos]))))
    return proj, max(kl, 0.0)


@dataclass(frozen=True)
class TwoMarginalIPFResult:
    joint_star: np.ndarray
    branch_weights: np.ndarray
    anchored_branch_grids: np.ndarray
    anchored_factual_grid: np.ndarray
    col_multipliers: np.ndarray
    row_multipliers: np.ndarray
    row_margin_l1: float
    col_margin_l1: float
    kl_joint_from_init: float
    n_iterations: int
    converged: bool
    kl_pre_projection_grid: float
    structural_zero_cells: int
    factual_parity_l1: float
    kl_grid_mismatch: float
    max_abs_log_cell_ratio: float


def solve_two_marginal_ipf(
    branch_grids: np.ndarray,
    pi_b: np.ndarray,
    anchor_grid: np.ndarray,
    *,
    tol: float = 1e-12,
    verify_tol: float = 1e-10,
    max_iter: int = 500,
) -> TwoMarginalIPFResult:
    """Genuine alternating two-marginal IPF solving min KL(J || J_0) s.t. J1 = pi_b and J^T 1 = G.

    Matches `Agonetic-Research/programs/p03_vega_tactic_rl/v3_worldmodel/proposal3_ipf_anchoring.py`
    and independently verifies BOTH margins below `verify_tol` (`1e-10`) on the returned
    normalized conditional branch arrays (Astra §14.5 & §25 Gate C).
    """
    q_raw = np.asarray(branch_grids, dtype=np.float64)
    pb_raw = np.asarray(pi_b, dtype=np.float64)
    g_raw = np.asarray(anchor_grid, dtype=np.float64)
    if q_raw.ndim != 3:
        raise TacticRLContractError(f"Expected branch_grids [Z, G, G], got shape {q_raw.shape}")
    n_z, gh, ga = q_raw.shape
    if pb_raw.shape != (n_z,) or g_raw.shape != (gh, ga):
        raise TacticRLContractError("Mismatched shapes between branch_grids, pi_b, and anchor_grid")
    if any(not np.isfinite(x).all() or float(np.min(x)) < 0.0 for x in (q_raw, pb_raw, g_raw)):
        raise TacticRLContractError("IPF inputs contain negative or non-finite values")
    if np.any(q_raw.sum(axis=(1, 2)) <= 0.0):
        raise TacticRLContractError("Each branch grid must have positive total mass")

    n_g = gh * ga
    g_target = g_raw.reshape(n_g)
    g_sum = float(np.sum(g_target))
    pb_sum = float(np.sum(pb_raw))
    if g_sum <= 0.0 or pb_sum <= 0.0:
        raise TacticRLContractError("anchor_grid and pi_b must have positive probability mass")
    g_target = g_target / g_sum
    pb = pb_raw / pb_sum

    q_flat = q_raw.reshape(n_z, n_g).copy()
    active_cols = g_target > 0.0
    active_rows = pb > 0.0

    col_has_mass = np.sum(q_flat[active_rows], axis=0) > 0.0
    if np.any(active_cols & (~col_has_mass)):
        raise TacticRLContractError("Infeasible IPF structural support: active anchor cell has zero branch mass")

    q_flat[:, ~active_cols] = 0.0
    row_sums = np.sum(q_flat, axis=1, keepdims=True)
    if np.any(row_sums[active_rows] <= 0.0):
        raise TacticRLContractError("Zero probability mass on an active branch over anchor support")
    q_norm = np.where(row_sums > 0.0, q_flat / np.maximum(row_sums, 1e-30), 0.0)

    initial = pb @ q_norm
    supported = active_cols & (initial > 1e-15)
    target = g_target[supported]
    kl_pre = max(float(np.sum(target * (np.log(target) - np.log(initial[supported])))), 0.0)

    j0 = pb[:, None] * q_norm
    u = np.ones(n_z, dtype=np.float64)
    v = np.ones(n_g, dtype=np.float64)
    u[~active_rows] = 0.0
    v[~active_cols] = 0.0

    converged = False
    n_it = 0
    for it in range(1, max_iter + 1):
        n_it = it
        col_s = (u[:, None] * j0).sum(axis=0)
        v = np.where(active_cols & (col_s > 0.0), g_target / np.maximum(col_s, 1e-300), 0.0)
        row_s = (j0 * v[None, :]).sum(axis=1)
        u = np.where(active_rows & (row_s > 0.0), pb / np.maximum(row_s, 1e-300), 0.0)

        j_cur = (u[:, None] * j0) * v[None, :]
        r_err = float(np.sum(np.abs(j_cur.sum(axis=1) - pb)))
        c_err = float(np.sum(np.abs(j_cur.sum(axis=0) - g_target)))
        if max(r_err, c_err) <= tol:
            converged = True
            break

    j_star_flat = (u[:, None] * j0) * v[None, :]
    p_star_flat = np.zeros_like(j_star_flat)
    for z in range(n_z):
        if active_rows[z]:
            row_z = np.clip(j_star_flat[z] / pb[z], 0.0, None)
            rs = float(np.sum(row_z))
            p_star_flat[z] = row_z / rs if rs > 0.0 else g_target.copy()
        else:
            proj_z = np.clip(q_norm[z] * v, 0.0, None)
            rs = float(np.sum(proj_z))
            p_star_flat[z] = proj_z / rs if rs > 0.0 else g_target.copy()

    returned_branches = p_star_flat.reshape(n_z, gh, ga)
    reconstructed_factual = np.tensordot(pb, returned_branches, axes=([0], [0]))
    row_margin_l1 = float(max(abs(float(np.sum(returned_branches[z])) - 1.0) for z in range(n_z)))
    col_margin_l1 = float(np.sum(np.abs(reconstructed_factual.reshape(n_g) - g_target)))

    pos = (j_star_flat > 1e-15) & (j0 > 1e-15)
    kl_j = float(np.sum(j_star_flat[pos] * (np.log(j_star_flat[pos]) - np.log(j0[pos]))))
    ok = bool(converged and max(row_margin_l1, col_margin_l1) <= min(tol, verify_tol))
    significant = v[g_target >= 0.01]
    log_ratio = float(np.max(np.abs(np.log(np.clip(significant, 1e-9, 1e9))))) if significant.size else 0.0

    return TwoMarginalIPFResult(
        joint_star=j_star_flat.reshape(n_z, gh, ga),
        branch_weights=pb,
        anchored_branch_grids=returned_branches,
        anchored_factual_grid=reconstructed_factual,
        col_multipliers=v.reshape(gh, ga),
        row_multipliers=u,
        row_margin_l1=row_margin_l1,
        col_margin_l1=col_margin_l1,
        kl_joint_from_init=max(kl_j, 0.0),
        n_iterations=n_it,
        converged=ok,
        kl_pre_projection_grid=kl_pre,
        structural_zero_cells=int(np.sum(~active_cols)),
        factual_parity_l1=col_margin_l1,
        kl_grid_mismatch=kl_pre,
        max_abs_log_cell_ratio=log_ratio,
    )


# ---------------------------------------------------------------------------
# 2. Content-Based Cache Key & Positive Schema Validation (Astra §14.3, §14.4, Gate F)
# ---------------------------------------------------------------------------


@dataclass(frozen=True)
class CacheIdentityInputs:
    """All 10 dependency dimensions defining a TacticRL decision cache key (Astra §14.3)."""

    request_type: str
    decision_cutoff: str
    decision_at: datetime
    m1_release_sha256: bytes
    m1_snapshot_sha256: bytes
    m2_release_sha256: bytes
    m2_state_sha256: bytes
    m3_release_sha256: bytes
    capability_manifest_sha256: bytes
    competition_registry_revision: str
    feature_schema_version: str
    match_id: int | None = None
    season_id: int | None = None
    acting_team_id: int | None = None
    player_id: int | None = None
    destination_team_id: int | None = None
    incumbent_player_id: int | None = None
    event_revision: str | None = None
    anchor_issue_id: UUID | None = None
    anchor_issue_sha256: bytes | None = None


@dataclass(frozen=True)
class DecisionDimensionPayload:
    dimension: str
    status: str
    metric_values: dict[str, Any]
    uncertainty: dict[str, Any]
    support_counts: dict[str, Any]
    reason_codes: tuple[str, ...]
    evidence_release_id: UUID | None = None


@dataclass(frozen=True)
class DecisionReportPayload:
    report_id: UUID
    request_type: str
    model_release_id: UUID
    capability_manifest_sha256: bytes
    input_snapshot_id: UUID | None
    match_id: int | None
    season_id: int | None
    acting_team_id: int | None
    player_id: int | None
    destination_team_id: int | None
    incumbent_player_id: int | None
    decision_at: datetime
    anchor_issue_id: UUID | None
    anchor_mode: str
    event_revision: str | None
    request_sha256: bytes
    input_sha256: bytes
    report_sha256: bytes
    decision_status: str
    schema_version: str
    result_json: dict[str, Any]
    input_envelope: bytes
    engine_result_sha256: bytes
    dimensions: tuple[DecisionDimensionPayload, ...]


# The historical reports use MatchNet v5 and LiveWP v2. Each shadow anchor
# still needs its own independently verified ledger issue or checkpoint.
M3_HISTORICAL_COMMIT = "8696b4a911d1450dfb351b8b88213b8badf9390e"
M3_COMMIT = "5f18d3cc3544d7ac92a4ca49c1e632de0fcaee86"
M3_ALLOWED_COMMITS = frozenset({M3_HISTORICAL_COMMIT, M3_COMMIT})
CAPABILITY_SHA = capability_manifest_sha256()
MATCH_DIMENSIONS = ("factual_forecast", "club_repertoire", "tactical_intervention", "hold_counterfactual")
BUILDUP_CHOICES = ("buildup_short_central", "buildup_wide_left", "buildup_wide_right", "buildup_direct_long")
PRODUCTION = ("cond_shots_xg_p90", "cond_prog_passes_p90", "cond_def_actions_p90")
PRIOR = (
    "prior_cum_mins",
    "reliability_weight",
    "prior_shots_xg_p90",
    "prior_prog_passes_p90",
    "prior_def_actions_p90",
)
DESTINATION = ("same_league_move", "n_same_role_regulars_pre", "incumbent_pre_mins_10m")
TRANSPORT = (
    "lem_v5_transport_value",
    "lem_v5_adaptation_delta",
    "lem_v5_state_tv_overlap",
    "lem_v5_sparse_state_exposure",
)
PROBABILITIES = ("p_win", "p_draw", "p_loss", "p_0_0", "p_1_1", "p_btts", "p_over_2_5")
FORECAST = (
    *PROBABILITIES,
    "exp_pts_home",
    "exp_pts_away",
    "exp_goals_home",
    "exp_goals_away",
    "exp_rem_goals_home",
    "exp_rem_goals_away",
)
EXACT = "EXACT_17X17_GRID"
PROJECTED = "HALFTIME_LIVEWP_PROJECTED_GRID"
INSUFFICIENT = "INSUFFICIENT_EVIDENCE"


def _require(ok, message):
    if not ok:
        raise TacticRLContractError(message)


def _number(value, *, minimum=0, maximum=None):
    _require(
        type(value) in (float, int)
        and math.isfinite(value)
        and (minimum is None or value >= minimum)
        and (maximum is None or value <= maximum),
        "Invalid finite metric or probability",
    )
    return value


def _count(value):
    _require(type(value) is int and 0 <= value <= 2147483647, "Invalid evidence count")
    return value


def _keys(obj, keys):
    _require(type(obj) is dict and obj.keys() == set(keys), "Unexpected or missing M3 keys")


def _numbers(obj, keys):
    _keys(obj, keys)
    for value in obj.values():
        _number(value)


def _digest_text(value):
    _require(type(value) is str and re.fullmatch("[0-9a-f]{64}", value), "Invalid SHA-256")
    return bytes.fromhex(value)


def _day(value):
    try:
        day = date.fromisoformat(value)
    except (ValueError, TypeError) as exc:
        raise TacticRLContractError("Expected an ISO date") from exc
    _require(day.isoformat() == value, "Noncanonical date")
    return day


def _wire(obj):
    """Canonical evidence representation. No default=str, object repr or rounded numpy output."""
    if isinstance(obj, datetime):
        return _normalize_ts(obj).isoformat()
    if isinstance(obj, (date, UUID)):
        return str(obj)
    if isinstance(obj, bytes):
        return obj.hex()
    if isinstance(obj, np.ndarray):
        return _wire(obj.tolist())
    if isinstance(obj, np.generic):
        return _wire(obj.item())
    if isinstance(obj, Mapping):
        _require(all(type(k) is str for k in obj), "Evidence keys must be strings")
        return {k: _wire(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_wire(v) for v in obj]
    if type(obj) is float and obj == 0:
        return 0.0  # jsonb normalizes negative zero
    return obj


def _input_bytes(inputs, evidence):
    _require(inputs.request_type in VALID_REQUEST_TYPES, "Invalid request type")
    _require(inputs.capability_manifest_sha256 == CAPABILITY_SHA, "Unrecognized M3 capabilities")
    for k, v in vars(inputs).items():
        if k.endswith("_sha256") and (k != "anchor_issue_sha256" or v is not None):
            _require(type(v) is bytes and len(v) == 32, "Invalid digest " + k)
    return _canonical_json_bytes(_wire(dict(identity=vars(inputs), evidence=evidence)))


def _input_digest(inputs, evidence):
    return hashlib.sha256(_input_bytes(inputs, evidence)).digest()


def _request_digest(digest):
    return hashlib.sha256(TACTICRL_SCHEMA_VERSION.encode("ascii") + digest).digest()


def compute_request_sha256(inputs: CacheIdentityInputs, **evidence) -> bytes:
    """Hash the complete model inputs, including unavailable and suppressed evidence."""
    return _request_digest(_input_digest(inputs, evidence))


def _quality(minutes):
    return "SUPPORTED" if minutes >= 450 else "EXPLORATORY" if minutes >= 180 else INSUFFICIENT


def _profile(values, minutes):
    if "portable_quality_score" in values:
        _numbers(values, ("portable_quality_score", "observed_minutes"))
        _require(values["observed_minutes"] == minutes, "Portable support mismatch")
    else:
        _numbers(values, PRIOR)
        _number(values["reliability_weight"], maximum=1)
        _require(values["prior_cum_mins"] == minutes, "Prior minutes mismatch")


def _context(values):
    _keys(values, DESTINATION)
    _require(type(values["same_league_move"]) is bool, "Expected league indicator")
    _count(values["n_same_role_regulars_pre"])
    _number(values["incumbent_pre_mins_10m"])


def _adaptation(values, counts):
    if "same_league_move" in values:
        _context({k: v for k, v in values.items() if k in DESTINATION})
        values = {k: v for k, v in values.items() if k not in DESTINATION}
        if not values:
            _keys(counts, ())
            return
    _keys(values, (*TRANSPORT, "lem_v5_snapshot_used", "lem_v5_transport_status"))
    _require(values["lem_v5_transport_status"] == "DESCRIPTIVE_ONLY", "Only descriptive M1 evidence")
    _require(_day(values["lem_v5_snapshot_used"]) != lem.M3_QUARANTINE, "Quarantined M1 vintage")
    for k in TRANSPORT[:2]:
        _number(values[k], minimum=None)
    for k in TRANSPORT[2:]:
        _number(values[k], maximum=1)
    _keys(counts, ("lem_v5_player_n_actions", "club_actions_excluding_player"))
    _require(all(_count(n) >= 50 for n in counts.values()), "Insufficient representation support")


def _validate_factual(values, uncertainty, counts):
    _numbers(values, FORECAST)
    for k in PROBABILITIES:
        _number(values[k], maximum=1 + 1e-12)
    w, d, lost = (values[k] for k in PROBABILITIES[:3])
    _require(
        abs(w + d + lost - 1) < 1e-9
        and abs(3 * w + d - values["exp_pts_home"]) < 1e-9
        and abs(3 * lost + d - values["exp_pts_away"]) < 1e-9,
        "Inconsistent WDL/points",
    )
    if uncertainty.get("anchor_mode") == EXACT:
        _keys(uncertainty, ("anchor_mode", "grid_sha256", "record_sha256"))
        _digest_text(uncertainty["grid_sha256"])
        _digest_text(uncertainty["record_sha256"])
        _require(counts == {"grid_dim": 17}, "Invalid MatchNet grid")
    else:
        _keys(uncertainty, ("anchor_mode", "projection_kl", "input_state_sha256"))
        _require(uncertainty["anchor_mode"] == PROJECTED, "Invalid LiveWP projection")
        _digest_text(uncertainty["input_state_sha256"])
        _number(uncertainty["projection_kl"])
        _keys(counts, ("home_score_ht", "away_score_ht"))
        for score in counts.values():
            _count(score)
    for side in ("home", "away"):
        delta = values["exp_goals_" + side] - values["exp_rem_goals_" + side]
        _require(abs(delta - counts.get(side + "_score_ht", 0)) < 1e-9, "Inconsistent scoreline")


# Reason codes are emitted from this vocabulary only. Never copy free text from
# diagnostics, fitting logs, model output or user-provided role/cohort labels.
_REASONS = {
    ("portable_quality", INSUFFICIENT): ("insufficient_prior_minutes",),
    ("immediate_fit", INSUFFICIENT): ("insufficient_conditional_evidence",),
    ("immediate_fit", "EXPLORATORY"): ("conditional_on_ge_180_minutes_next_ten",),
    ("teammate_redistribution", "UNAVAILABLE"): ("redistribution_unidentified_v31",),
    ("unlocked_plans", "UNAVAILABLE"): ("unlocked_plans_revoked_v31",),
    ("adaptation_burden", INSUFFICIENT): ("no_eligible_destination_evidence",),
    ("factual_forecast", "UNAVAILABLE"): ("no_coherent_anchor",),
    ("club_repertoire", "UNAVAILABLE"): ("no_eligible_repertoire",),
    ("tactical_intervention", "ABSTAIN"): ("intervention_effect_not_identified",),
    ("hold_counterfactual", "UNAVAILABLE"): ("hold_counterfactual_unidentified",),
}


def _dimension(name, status, release, values=None, counts=None, uncertainty=None):
    return DecisionDimensionPayload(
        name, status, values or {}, uncertainty or {}, counts or {}, _REASONS.get((name, status), ()), release
    )


def validate_dimension_payload(dim: DecisionDimensionPayload) -> None:
    name, status = dim.dimension, dim.status
    v, u, c = dim.metric_values, dim.uncertainty, dim.support_counts
    _require(
        all(type(o) is dict for o in (v, u, c))
        and type(name) is str
        and type(status) is str
        and isinstance(dim.evidence_release_id, UUID),
        "Malformed decision dimension",
    )
    _require(dim.reason_codes == _REASONS.get((name, status), ()), "Invalid reason codes")
    if name == "factual_forecast" and status == "SUPPORTED":
        _validate_factual(v, u, c)
        return
    if name == "club_repertoire" and status == "SUPPORTED":
        _keys(u, ("weights_sha256",))
        _digest_text(u["weights_sha256"])
    else:
        _keys(u, ())
    if name == "portable_quality":
        _keys(c, ("observed_minutes",))
        minutes = _number(c["observed_minutes"])
        _require(status == _quality(minutes), "Unsupported portable quality badge")
        if status == INSUFFICIENT:
            _keys(v, ())
        else:
            _profile(v, minutes)
    elif name == "immediate_fit":
        _keys(c, ("observed_minutes", "n_train_transfers"))
        minutes = _number(c["observed_minutes"])
        n = _count(c["n_train_transfers"])
        if status == INSUFFICIENT:
            _keys(v, ())
        else:
            _require(status == "EXPLORATORY" and minutes >= 180 and n >= 100, "Insufficient signing evidence")
            _numbers(v, (*PRODUCTION, "conditional_min_minutes"))
            _require(v["conditional_min_minutes"] == 180, "Invalid production condition")
    elif name == "adaptation_burden" and status == "EXPLORATORY":
        _adaptation(v, c)
    elif name == "club_repertoire" and status == "SUPPORTED":
        _keys(c, ("prior_n_matches", "prior_opp_n_matches"))
        _require(all(_count(n) >= 5 for n in c.values()), "Ineligible repertoire coverage")
        _keys(v, ("expected_2h_buildup_given_pass", "opponent_style_in_forecast", "m_regimes"))
        probs = v["expected_2h_buildup_given_pass"]
        _numbers(probs, BUILDUP_CHOICES)
        _require(
            v["m_regimes"] == 3
            and v["opponent_style_in_forecast"] is False
            and abs(sum(probs.values()) - 1) < 1e-10,
            "Invalid conditional choice mixture",
        )
    else:
        _require((name, status) in _REASONS, "Unknown or revoked decision dimension")
        _keys(c, ())
        _keys(v, ())


def _json_dimension(d):
    return dict(
        status=d.status,
        metric_values=d.metric_values,
        uncertainty=d.uncertainty,
        support_counts=d.support_counts,
        reason_codes=list(d.reason_codes),
        evidence_release_id=str(d.evidence_release_id),
    )


def _document(r, cutoff, manifest):
    """Generate the entire closed document. Only validated scalar inputs enter this constructor."""
    _digest_text(manifest)
    _require(type(r.dimensions) is tuple, "Expected dimension tuple")
    for d in r.dimensions:
        validate_dimension_payload(d)
    dims = {d.dimension: d for d in r.dimensions}
    signing = r.request_type == "signing"
    required = REQUIRED_SIGNING_DIMENSIONS if signing else MATCH_DIMENSIONS
    _require(
        len(r.dimensions) == len(required) and dims.keys() == set(required),
        "Missing, extra or duplicate dimensions",
    )
    for name, d in dims.items():
        if not (
            name == "factual_forecast"
            and d.status == "SUPPORTED"
            or name == "adaptation_burden"
            and "lem_v5_snapshot_used" in d.metric_values
        ):
            _require(d.evidence_release_id == r.model_release_id, "Unexpected evidence release")
    doc = dict(
        schema_version=TACTICRL_SCHEMA_VERSION,
        request_type=r.request_type,
        decision_cutoff=cutoff,
        decision_status=r.decision_status,
        dimensions={name: _json_dimension(d) for name, d in dims.items()},
        provenance=dict(
            model_release_id=str(r.model_release_id),
            model_release_sha256=manifest,
            capability_manifest_sha256=CAPABILITY_SHA.hex(),
        ),
    )
    if signing:
        day = _day(cutoff)
        _require(
            day == _normalize_ts(r.decision_at).date()
            and r.anchor_mode == "UNAVAILABLE"
            and r.anchor_issue_id is None
            and r.event_revision is None,
            "Invalid signing cutoff/anchor",
        )
        pq = dims["portable_quality"]
        fit = dims["immediate_fit"]
        _require(
            r.decision_status == pq.status
            and pq.support_counts["observed_minutes"] == fit.support_counts["observed_minutes"],
            "Inconsistent signing support",
        )
        snapshot = dims["adaptation_burden"].metric_values.get("lem_v5_snapshot_used")
        _require(snapshot is None or _day(snapshot) < day, "Future representation")
        return dict(doc, euro_conversion_policy=EURO_CONVERSION_POLICY)
    ht = r.request_type == "halftime"
    _require(r.decision_status == "ABSTAIN", "No certified interventions")
    _require(
        (
            ht
            and cutoff == "first-half-whistle"
            and type(r.event_revision) is str
            and re.fullmatch("0|[1-9][0-9]{0,9}", r.event_revision)
            and int(r.event_revision) <= 2147483647
        )
        or (not ht and cutoff in ("J2", "T60") and r.event_revision is None),
        "Invalid decision horizon or revision",
    )
    factual = dims["factual_forecast"]
    rep = dims["club_repertoire"]
    supported = factual.status == "SUPPORTED"
    _require(
        r.anchor_mode == factual.uncertainty.get("anchor_mode", "UNAVAILABLE")
        and r.anchor_mode in ("UNAVAILABLE", PROJECTED if ht else EXACT)
        and (r.anchor_issue_id is not None) == (supported and not ht),
        "Invalid anchor scope",
    )
    _require(
        not rep.metric_values or ht and supported and _normalize_ts(r.decision_at).date() > date(2025, 6, 30),
        "M=3 requires eligible halftime evidence",
    )
    if supported:
        reasons = [
            "realized_regime_is_not_observed_intervention" if cutoff == "T60" else "action_outcome_ll_gate_failed",
            "intervention_effect_not_identified",
        ]
    else:
        reasons = ["inconsistent_period1_or_missing_live_anchor" if ht else "matchnet_anchor_issue_missing"]
    return dict(
        doc,
        anchor_mode=r.anchor_mode,
        normal_management_forecast=factual.metric_values,
        hold_forecast={},
        recommended_adjustment=None,
        abstain_reasons=reasons,
        anchor_disclosure=dict(
            anchor_mode=r.anchor_mode,
            probability_perspective="home",
            hold_forecast_available=False,
            profile=rep.metric_values,
        ),
    )


def _engine_artifact(r):
    return _canonical_json_bytes(dict(input_sha256=r.input_sha256.hex(), result=r.result_json))


def _report_digest(r):
    # Fixed-width commitments cover all input metadata and the entire closed
    # result, including child payloads. The retry's surrogate ID is excluded.
    return hashlib.sha256(r.request_sha256 + r.input_sha256 + r.engine_result_sha256).digest()


def _decode(raw):
    _require(type(raw) is bytes and 0 < len(raw) <= 65536, "Invalid M3 envelope")
    try:
        doc = json.loads(raw)
        _require(type(doc) is dict and _canonical_json_bytes(doc) == raw, "Noncanonical M3 envelope")
    except (ValueError, RecursionError, OverflowError) as exc:
        raise TacticRLContractError("Malformed M3 envelope") from exc
    return doc


def admit_engine_result(conn, *, artifact: bytes, expected_sha256: bytes) -> None:
    """Release admin only. Supply the offline producer's bytes and independently trusted pin.

    The cache writer cannot issue or replace this receipt. Cache hits check it
    again so even a fully rehashed writer payload needs an admitted result.
    """
    doc = _decode(artifact)
    _keys(doc, ("input_sha256", "result"))
    key = _digest_text(doc["input_sha256"])
    _require(hashlib.sha256(artifact).digest() == expected_sha256, "Untrusted engine artifact")
    with conn.transaction():
        if not conn.execute(
            """INSERT INTO ml_shadow.decision_engine_receipts(input_sha256,engine_result_sha256,artifact)
               VALUES (%s,%s,%s) ON CONFLICT DO NOTHING""", (key, expected_sha256, artifact)
        ).rowcount:
            row = conn.execute(
                "SELECT engine_result_sha256,artifact FROM ml_shadow.decision_engine_receipts WHERE input_sha256=%s",
                (key,),
            ).fetchone()
            _require(row == (expected_sha256, artifact), "Conflicting immutable engine result")


def _signing_commitment(r, e, dims):
    _keys(e, ("model_release_id", "input_snapshot_id", "source_sha256", "observed_minutes",
              "recent_minutes", "historical_minutes", "n_train_transfers", "destination_profile_available",
              "has_projection", "portable_profile", "conditional_production", "adaptation_sha256",
              "role_group", "m1_release_id", "family_a_sha256"))
    minutes = _number(e["observed_minutes"])
    transfers = _count(e["n_train_transfers"])
    _require(_number(e["recent_minutes"]) + _number(e["historical_minutes"]) == minutes,
             "Inconsistent minute windows")
    _require(type(e["destination_profile_available"]) is bool and type(e["has_projection"]) is bool,
             "Invalid destination support")
    eligible = minutes >= 180 and transfers >= 100 and e["destination_profile_available"] and e["has_projection"]
    pq, fit = dims["portable_quality"], dims["immediate_fit"]
    projected = e["conditional_production"]
    if eligible:
        _numbers(projected, PRODUCTION)
    else:
        _require(projected is None, "Suppressed projection must remain sealed")
    expected_fit = dict(projected, conditional_min_minutes=180) if eligible else {}
    _require(
        pq.status == _quality(minutes) == r.decision_status
        and pq.support_counts == dict(observed_minutes=minutes)
        and _canonical_json_bytes(pq.metric_values) == _canonical_json_bytes(e["portable_profile"])
        and fit.status == ("EXPLORATORY" if eligible else INSUFFICIENT)
        and fit.support_counts == dict(observed_minutes=minutes, n_train_transfers=transfers)
        and fit.metric_values == expected_fit,
        "Signing dimensions differ from engine evidence",
    )
    adaptation = dims["adaptation_burden"]
    _require(_digest_text(e["adaptation_sha256"]) == _canonical_sha256(_json_dimension(adaptation))
             and (e["destination_profile_available"] or not adaptation.metric_values),
             "Inconsistent destination evidence")
    _digest_text(e["family_a_sha256"])
    if "lem_v5_snapshot_used" in adaptation.metric_values:
        _require(e["role_group"] in (*lem.ROLES, "FWD") and e["m1_release_id"] == str(adaptation.evidence_release_id),
                 "Unbound Family A evidence")


def _validate_envelope(r):
    doc = _decode(r.input_envelope)
    _keys(doc, ("identity", "evidence"))
    identity, e = doc["identity"], doc["evidence"]
    _keys(identity, (f.name for f in fields(CacheIdentityInputs)))
    _require(type(e) is dict and e.get("model_release_id") == str(r.model_release_id)
             and "input_snapshot_id" in e and e["input_snapshot_id"] == _wire(r.input_snapshot_id),
             "Unbound M3 release or input snapshot")
    _digest_text(e.get("source_sha256"))
    for name in ("request_type", "decision_at", "match_id", "season_id", "acting_team_id",
                 "player_id", "destination_team_id", "incumbent_player_id", "event_revision",
                 "capability_manifest_sha256"):
        expected = _wire(getattr(r, name))
        _require(type(identity[name]) is type(expected) and identity[name] == expected, "M3 identity mismatch: " + name)
    _require(identity["decision_cutoff"] == r.result_json["decision_cutoff"]
             and identity["m3_release_sha256"] == r.result_json["provenance"]["model_release_sha256"],
             "M3 cutoff or manifest mismatch")
    # Reconstitute the actual typed cache inputs, including the T60 anchor
    # used by a projected halftime report, before recomputing its cache key.
    typed = dict(identity, decision_at=r.decision_at)
    for k, v in identity.items():
        if k.endswith("_sha256") and (k != "anchor_issue_sha256" or v is not None):
            typed[k] = _digest_text(v)
    if typed["anchor_issue_id"] is not None:
        try:
            typed["anchor_issue_id"] = UUID(typed["anchor_issue_id"])
        except (ValueError, AttributeError, TypeError) as exc:
            raise TacticRLContractError("Invalid cache anchor") from exc
    inputs = CacheIdentityInputs(**typed)
    dims = {d.dimension: d for d in r.dimensions}
    if r.request_type == "signing":
        _require(identity["anchor_issue_id"] is None and identity["anchor_issue_sha256"] is None,
                 "Unexpected signing anchor")
        _signing_commitment(r, e, dims)
    else:
        fc = dims["factual_forecast"]
        if r.request_type == "prematch":
            _keys(e, ("model_release_id", "input_snapshot_id", "source_sha256", "m2_release_id", "grid_sha256"))
            if r.anchor_mode == EXACT:
                _require(identity["anchor_issue_id"] == str(r.anchor_issue_id)
                         and identity["anchor_issue_sha256"] == fc.uncertainty["record_sha256"]
                         and e["grid_sha256"] == fc.uncertainty["grid_sha256"]
                         and e["m2_release_id"] == str(fc.evidence_release_id), "Unbound MatchNet grid")
        else:
            _keys(e, ("model_release_id", "input_snapshot_id", "source_sha256", "m1_release_id",
                      "checkpoint_sha256", "input_state_sha256", "repertoire_model_sha256"))
            if r.anchor_mode == PROJECTED:
                _require(e["input_state_sha256"] == fc.uncertainty["input_state_sha256"]
                         and e["m1_release_id"] == str(fc.evidence_release_id), "Unbound halftime state")
            rep = dims["club_repertoire"]
            if rep.status == "SUPPORTED":
                _require(e["repertoire_model_sha256"] == rep.uncertainty["weights_sha256"], "Unbound repertoire")
    # Hash the canonical input document independently of the supplied digests.
    digest = _input_digest(inputs, e)
    _require(
        all(type(v) is bytes and len(v) == 32 for v in
            (r.input_sha256, r.request_sha256, r.engine_result_sha256, r.report_sha256))
        and r.input_sha256 == digest == hashlib.sha256(r.input_envelope).digest()
        and r.request_sha256 == _request_digest(digest)
        and r.engine_result_sha256 == hashlib.sha256(_engine_artifact(r)).digest()
        and r.report_sha256 == _report_digest(r),
        "Decision report integrity mismatch",
    )
    return inputs, e


def _validate_decision_commitment(r: DecisionReportPayload):
    _require(
        r.request_type in VALID_REQUEST_TYPES
        and r.schema_version == TACTICRL_SCHEMA_VERSION
        and r.capability_manifest_sha256 == CAPABILITY_SHA,
        "Unsupported M3 release contract",
    )
    for rid in (r.report_id, r.model_release_id):
        _require(isinstance(rid, UUID), "Invalid report/release ID")
    for uid in (r.input_snapshot_id, r.anchor_issue_id):
        _require(uid is None or isinstance(uid, UUID), "Invalid snapshot or anchor ID")
    match = (r.match_id, r.season_id, r.acting_team_id)
    signing = (r.player_id, r.destination_team_id)
    if r.request_type == "signing":
        _require(
            all(v is None for v in match)
            and all(_count(v) > 0 for v in signing)
            and (r.incumbent_player_id is None or _count(r.incumbent_player_id) > 0),
            "Invalid signing entities",
        )
    else:
        _require(
            all(_count(v) > 0 for v in match)
            and all(v is None for v in signing)
            and r.incumbent_player_id is None,
            "Invalid fixture entities",
        )
    obj = r.result_json
    _require(type(obj) is dict and type(obj.get("provenance")) is dict, "Missing provenance")
    expected = _document(r, obj.get("decision_cutoff"), obj["provenance"].get("model_release_sha256"))
    _require(
        obj == expected and _canonical_json_bytes(obj) == _canonical_json_bytes(expected),
        "Noncanonical Gate F payload",
    )
    return _validate_envelope(r)


def validate_decision_report(report: DecisionReportPayload, *, conn=None) -> None:
    """Verify the complete commitment and, when connected, independent engine admission."""
    inputs, evidence = _validate_decision_commitment(report)
    if conn is not None:
        _verify_sources(conn, report, inputs, evidence)


def _build(inputs, model, snapshot, report_id, dims, **evidence):
    signing = inputs.request_type == "signing"
    raw = _input_bytes(inputs, dict(model_release_id=model, input_snapshot_id=snapshot, **evidence))
    digest = hashlib.sha256(raw).digest()
    mode = dims[0].uncertainty.get("anchor_mode", "UNAVAILABLE")
    r = DecisionReportPayload(
        report_id or uuid4(),
        inputs.request_type,
        model,
        CAPABILITY_SHA,
        snapshot,
        inputs.match_id,
        inputs.season_id,
        inputs.acting_team_id,
        inputs.player_id,
        inputs.destination_team_id,
        inputs.incumbent_player_id,
        _normalize_ts(inputs.decision_at),
        inputs.anchor_issue_id if mode == EXACT else None,
        mode,
        inputs.event_revision,
        _request_digest(digest),
        digest,
        b"",
        dims[0].status if signing else "ABSTAIN",
        TACTICRL_SCHEMA_VERSION,
        {},
        raw,
        b"",
        tuple(dims),
    )
    r = replace(r, result_json=_document(r, inputs.decision_cutoff, inputs.m3_release_sha256.hex()))
    r = replace(r, engine_result_sha256=hashlib.sha256(_engine_artifact(r)).digest())
    r = replace(r, report_sha256=_report_digest(r))
    validate_decision_report(r)
    return r


def _release(conn, rid, program, use, manifest=None):
    try:
        info = ml_registry.verify_release_permitted(conn, rid, use)
    except ml_registry.ReleasePermissionError as exc:
        raise TacticRLContractError("Release lacks required permission: " + use) from exc
    _require(info["program"] == program, "Wrong model program")
    if program == "m3_tacticrl":
        _require(info["git_sha"] in M3_ALLOWED_COMMITS, "Wrong TacticRL release")
    if program == "m1_lem":
        _require(
            info["git_sha"] == ml_registry.LEM_V51_GIT_SHA and info["model_version"] == "vega-lem-v5.1",
            "Wrong LEM release",
        )
    if manifest is not None:
        row = conn.execute(
            "SELECT manifest_sha256 FROM ml_shadow.model_releases WHERE release_id=%s", (rid,)
        ).fetchone()
        _require(row is not None and row[0] == manifest, "Release digest mismatch")


def transport_metrics(player_state, player_execution, player_occupancy, player_actions, club_state):
    """8696b4a v5_bridges and player_transport. Club statistics must already exclude the player."""
    px, q, occ, pc = (
        np.asarray(a, dtype=np.float64) for a in (player_state, player_execution, player_occupancy, club_state)
    )
    _require(
        all(a.shape == (16,) and np.isfinite(a).all() for a in (px, q, occ, pc))
        and (occ >= 0).all()
        and _count(player_actions) >= 50,
        "Invalid Family A profile",
    )

    def normalize(v):
        _require((v >= 0).all() and abs(float(v.sum()) - 1) <= 1e-5, "Invalid state distribution")
        v = np.clip(v, 0.0, 1.0)
        return v / v.sum()

    px, pc = normalize(px), normalize(pc)
    sparse = np.rint(occ * (player_actions + 50)) < 10
    return dict(
        lem_v5_transport_value=round(float(pc @ q), 6),
        lem_v5_adaptation_delta=round(float((pc - px) @ q), 6),
        lem_v5_state_tv_overlap=round(float(np.minimum(pc, px).sum()), 5),
        lem_v5_sparse_state_exposure=round(float(pc[sparse].sum()), 5),
    )


def _family_a(conn, inputs, rid, role):
    day = _day(inputs.decision_cutoff)
    _release(conn, rid, "m1_lem", "historical_asof", inputs.m1_release_sha256)
    # #508 owns global vintage selection, March quarantine, completed-pair
    # coverage, compensated raw summation, subtraction and re-smoothing.
    club = lem.get_m3_club_role(
        conn,
        release_id=rid,
        team_id=inputs.destination_team_id,
        role_group=role,
        decision_date=day,
        exclude_player_id=inputs.player_id,
    )
    if club is None:
        return {}, {}, None
    stamp = club["as_of_date"]
    _require(stamp < day and stamp != lem.M3_QUARANTINE, "Invalid M3 representation vintage")
    rows = conn.execute(
        """SELECT n_actions_prior,state_prob_vec,exec_vec,occupancy_vec
        FROM ml_shadow.representation_snapshots
        WHERE release_id=%s AND family='A' AND as_of_utc=(%s::date+time '23:59:59') AT TIME ZONE 'UTC'
          AND entity_type='player' AND entity_id=%s AND coverage_status='observed' AND n_actions_prior>=50
        LIMIT 2""",
        (rid, stamp, inputs.player_id),
    ).fetchall()
    # Commit to the excluded raw contribution even when its removal leaves the same residual.
    part = conn.execute(
        """SELECT n_actions,occupancy_counts,choice_sums,execution_sums
        FROM ml_shadow.representation_contributions
        WHERE release_id=%s AND family='A' AND as_of_date=%s AND team_id=%s AND role_group=%s AND player_id=%s""",
        (rid, stamp, inputs.destination_team_id, club["role_group"], inputs.player_id),
    ).fetchone()
    evidence = dict(club=club, player=rows, excluded=part)
    if not rows:
        return {}, {}, evidence
    _require(len(rows) == 1, "Ambiguous Family A player")
    n, px, q, occ = rows[0]
    metrics = transport_metrics(px, q, occ, n, club["state_prob_vec"])
    metrics.update(lem_v5_transport_status="DESCRIPTIVE_ONLY", lem_v5_snapshot_used=stamp.isoformat())
    counts = dict(lem_v5_player_n_actions=n, club_actions_excluding_player=club["n_actions_prior"])
    return metrics, counts, evidence


def build_signing_report(
    *,
    model_release_id: UUID,
    input_snapshot_id: UUID | None,
    cache_inputs: CacheIdentityInputs,
    portable_profile: Mapping[str, Any] | None,
    destination_profile_available: bool,
    conditional_production: Mapping[str, float] | None,
    n_train_transfers: int = 0,
    recent_minutes: float | None = None,
    destination_context: Mapping[str, Any] | None = None,
    conn=None,
    m1_release_id: UUID | None = None,
    role_group: str | None = None,
    report_id: UUID | None = None,
) -> DecisionReportPayload:
    """Adapt the three released conditional targets. Future utilization never enters the response."""
    inputs = cache_inputs
    _require(
        inputs.request_type == "signing"
        and inputs.anchor_issue_id is None
        and inputs.anchor_issue_sha256 is None
        and type(destination_profile_available) is bool,
        "Invalid signing inputs",
    )
    _count(n_train_transfers)
    profile = dict(portable_profile) if portable_profile is not None else {}
    minutes = _number(profile.get("observed_minutes", profile.get("prior_cum_mins", 0)))
    if profile:
        # The research row has a nullable M1 field. Only a verified pair can
        # supply representation evidence, never a caller-provided execution score.
        if "prior_cum_mins" in profile and "lem_v5_exec_per_100" in profile:
            value = profile.pop("lem_v5_exec_per_100")
            if value is not None:
                _number(value, minimum=None)
        _profile(profile, minutes)
    # Two disjoint windows of the engine's cumulative, pre-decision exposure.
    recent = minutes if recent_minutes is None else _number(recent_minutes, maximum=minutes)
    quality = _quality(minutes)
    if conditional_production is not None:
        _numbers(conditional_production, PRODUCTION)
    supported = (
        destination_profile_available
        and minutes >= 180
        and n_train_transfers >= 100
        and conditional_production is not None
    )
    fit = dict(conditional_production, conditional_min_minutes=180) if supported else {}
    if destination_context is not None:
        _context(destination_context)
    adaptation = dict(destination_context or {}) if destination_profile_available else {}
    counts = {}
    pair = None
    if role_group is not None and destination_profile_available:
        _require(
            conn is not None and m1_release_id is not None and role_group in (*lem.ROLES, "FWD"),
            "Missing Family A release or role",
        )
        with conn.transaction():
            metrics, counts, pair = _family_a(conn, inputs, m1_release_id, role_group)
        adaptation.update(metrics)
    dims = [
        _dimension(
            "portable_quality",
            quality,
            model_release_id,
            profile if minutes >= 180 else {},
            dict(observed_minutes=minutes),
        ),
        _dimension(
            "immediate_fit",
            "EXPLORATORY" if supported else INSUFFICIENT,
            model_release_id,
            fit,
            dict(observed_minutes=minutes, n_train_transfers=n_train_transfers),
        ),
        _dimension("teammate_redistribution", "UNAVAILABLE", model_release_id),
        _dimension("unlocked_plans", "UNAVAILABLE", model_release_id),
        _dimension(
            "adaptation_burden",
            "EXPLORATORY" if adaptation else INSUFFICIENT,
            m1_release_id if counts else model_release_id,
            adaptation,
            counts,
        ),
    ]
    return _build(
        inputs,
        model_release_id,
        input_snapshot_id,
        report_id,
        dims,
        # Keep suppressed projections and raw Family A evidence out of the
        # inference-readable record, while still committing to every input.
        source_sha256=_canonical_sha256(_wire([portable_profile, conditional_production, destination_context, pair])),
        observed_minutes=minutes,
        recent_minutes=recent,
        historical_minutes=minutes - recent,
        portable_profile=dims[0].metric_values,
        conditional_production=conditional_production if supported else None,
        n_train_transfers=n_train_transfers,
        destination_profile_available=destination_profile_available,
        has_projection=conditional_production is not None,
        adaptation_sha256=_canonical_sha256(_json_dimension(dims[-1])),
        role_group=role_group,
        m1_release_id=m1_release_id,
        family_a_sha256=_canonical_sha256(_wire(pair)),
    )


def _match_report(inputs, model, snapshot, report_id, factual, repertoire=None, **evidence):
    dims = [
        factual or _dimension("factual_forecast", "UNAVAILABLE", model),
        repertoire or _dimension("club_repertoire", "UNAVAILABLE", model),
        _dimension("tactical_intervention", "ABSTAIN", model),
        _dimension("hold_counterfactual", "UNAVAILABLE", model),
    ]
    return _build(inputs, model, snapshot, report_id, dims, **evidence)


def _issue(
    conn, issue_id, rid, record_sha, match, season, team, horizon, cutoff, snapshot, manifest=None, state=None
):
    """Resolve the actual immutable issue, including the canonical PostgreSQL record seal (234)."""
    from psycopg.rows import dict_row

    _require(
        conn is not None and isinstance(rid, UUID) and isinstance(issue_id, UUID),
        "Issued MatchNet anchor required",
    )
    _release(conn, rid, "m2_matchnet", "prospective_shadow", manifest)
    with conn.transaction(force_rollback=True), conn.cursor(row_factory=dict_row) as cur:
        cur.execute("SET LOCAL TimeZone='UTC'")
        cur.execute("SET LOCAL bytea_output='hex'")
        cur.execute("SET LOCAL extra_float_digits=3")
        row = cur.execute(
            """SELECT i.*,o.target_issue_at,s.home_team_id,s.away_team_id,
                  sha256(convert_to((to_jsonb(i)-'record_sha256')::text,'UTF8')) AS seal
            FROM ml_shadow.forecast_issues i
            JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
            JOIN ml_shadow.fixture_schedule_revisions s ON s.match_id=i.match_id AND s.season_id=i.season_id
                 AND s.schedule_revision=o.schedule_revision
            WHERE i.issue_id=%s AND i.season_id=%s::smallint AND i.match_id=%s""",
            (issue_id, season, match),
        ).fetchone()
    _require(
        row
        and row["release_id"] == rid
        and row["system_id"] == "matchnet_v51"
        and row["is_canonical_primary"]
        and row["horizon"] == horizon
        and row["issued_at"] <= cutoff == row["target_issue_at"]
        and row["record_sha256"] == record_sha == row["seal"]
        and row["input_snapshot_id"] == snapshot
        and (state is None or row["filter_state_sha256"] == state)
        and team in (row["home_team_id"], row["away_team_id"])
        and row["home_team_id"] != row["away_team_id"]
        and row["grid_rows"] == row["grid_cols"] == 17
        and row["grid_format"] == ml_grid.GRID_FORMAT
        and row["axis_order"] == ml_grid.AXIS_ORDER,
        "MatchNet issue identity, scope, cutoff or digest mismatch",
    )
    try:
        grid = ml_grid.decode_score_grid(row["grid_payload"], rows=17, cols=17, expected_sha256=row["grid_sha256"])
    except ml_grid.GridValidationError as exc:
        raise TacticRLContractError("Invalid issued MatchNet grid") from exc
    markets = ml_grid.derive_grid_markets(grid, asian_handicap_lines=())
    for k in ("p_home", "p_draw", "p_away", "p_over_25", "p_btts", "expected_home_goals", "expected_away_goals"):
        _require(abs(markets[k] - row[k]) < 1e-9, "Issued market mismatch")
    lineups = ml_ledger.resolve_horizon_lineups(
        conn,
        horizon=horizon,
        season_id=season,
        match_id=match,
        home_team_id=row["home_team_id"],
        away_team_id=row["away_team_id"],
        deadline_at=row["latest_available_at"],
    )
    for k in ("lineup_snapshot_sha256", "home_xi_status", "away_xi_status"):
        _require(lineups[k] == row[k], "Unverified lineup snapshot")
    eligible = horizon == "J2" or (lineups["sheets_disjoint"] and not row["fallback_code"])
    return row, np.asarray(grid), eligible


def build_prematch_report(
    *,
    model_release_id: UUID,
    input_snapshot_id: UUID | None,
    cache_inputs: CacheIdentityInputs,
    conn=None,
    m2_release_id: UUID | None = None,
    anchor_grid_bytes: bytes | None = None,
    anchor_grid_shape=None,
    repertoire_probs=None,
    repertoire_exposure=0.0,
    branch_grids=None,
    pi_b=None,
    report_id: UUID | None = None,
) -> DecisionReportPayload:
    """The ledger is the source of the grid. Optional caller bytes are comparison pins only."""
    c = cache_inputs
    _require(c.request_type == "prematch" and c.decision_cutoff in ("J2", "T60"), "Invalid prematch horizon")
    _require(repertoire_probs is None and repertoire_exposure == 0, "No caller-supplied prematch repertoire")
    _require((branch_grids is None) == (pi_b is None), "Incomplete IPF inputs")
    factual = None
    grid_sha = None
    if c.anchor_issue_id is None:
        _require(
            anchor_grid_bytes is None
            and anchor_grid_shape is None
            and c.anchor_issue_sha256 is None
            and pi_b is None,
            "Unbound MatchNet anchor",
        )
    else:
        row, grid, eligible = _issue(
            conn,
            c.anchor_issue_id,
            m2_release_id,
            c.anchor_issue_sha256,
            c.match_id,
            c.season_id,
            c.acting_team_id,
            c.decision_cutoff,
            c.decision_at,
            input_snapshot_id,
            c.m2_release_sha256,
            c.m2_state_sha256,
        )
        grid_sha = row["grid_sha256"]
        _require(
            (anchor_grid_bytes is None and anchor_grid_shape is None)
            or (anchor_grid_shape == (17, 17) and anchor_grid_bytes == row["grid_payload"]),
            "Grid differs from issued anchor",
        )
        if eligible:
            # engine._factual_only publishes the anchor itself. Where behavioral
            # branches exist, require both conserved margins before publishing it.
            if pi_b is not None:
                fit = solve_two_marginal_ipf(branch_grids, pi_b, grid)
                _require(
                    fit.converged and max(fit.row_margin_l1, fit.col_margin_l1) < 1e-10,
                    "IPF did not conserve margins",
                )
            factual = _dimension(
                "factual_forecast",
                "SUPPORTED",
                m2_release_id,
                summarize_scoreline_grid(grid),
                dict(grid_dim=17),
                dict(anchor_mode=EXACT, grid_sha256=grid_sha.hex(), record_sha256=row["record_sha256"].hex()),
            )
    return _match_report(
        c,
        model_release_id,
        input_snapshot_id,
        report_id,
        factual,
        m2_release_id=m2_release_id,
        grid_sha256=grid_sha,
        source_sha256=_canonical_sha256(_wire([branch_grids, pi_b])),
    )


def _checkpoint(conn, rid, season, match, revision):
    from psycopg.rows import dict_row

    with conn.cursor(row_factory=dict_row) as cur:
        return cur.execute(
            """SELECT * FROM ml_shadow.live_probability_checkpoints
            WHERE release_id=%s AND season_id=%s::smallint AND match_id=%s AND arm='4'
              AND checkpoint_id='45m_HT' AND event_revision=%s""",
            (rid, season, match, int(revision)),
        ).fetchone()


def _coherent(cp, state, acting, cutoff):
    """Replay period one using decision_state.py ordering and Opta event IDs.

    Check both archived active lists against reconstruction, independently of
    checkpoint authentication. A digest alone does not establish coherence.
    """
    if not cp or cp["period_id"] != 1 or cp["checkpoint_at"] != cutoff or cp["coverage_status"] != "ok":
        return False
    try:
        attrs = {
            k: cp[k]
            for k in (
                "season_id",
                "match_id",
                "arm",
                "checkpoint_id",
                "event_revision",
                "period_id",
                "checkpoint_at",
                "requested_match_minute",
                "last_event_seq",
                "latest_event_received_at",
                "home_score",
                "away_score",
                "red_cards_home",
                "red_cards_away",
                "active_xi_hash",
                "prematch_issue_id",
            )
        }
        if livewp.compute_livewp_state_digest(input_state=state, **attrs) != cp["input_state_sha256"]:
            return False
        if state["is_halftime"] is not True or not state["events"]:
            return False
        sides = ("home", "away")
        teams = [state[s + "_team_id"] for s in sides]
        sheets = [state[k + s] for k in ("starting_xi_", "bench_") for s in sides]
        players = [pid for sheet in sheets for pid in sheet]
        if (
            len(set(teams)) != 2
            or acting not in teams
            or len(set(players)) != len(players)
            or not all(type(v) is int and v > 0 for v in teams + players)
            or any(len(xi) != 11 for xi in sheets[:2])
        ):
            return False
        home, away, bench_h, bench_a = map(set, sheets)
        active = [home, away]
        bench = [bench_h, bench_a]
        vacancies = [0, 0]
        reds = [0, 0]
        score = [0, 0]
        events = sorted(
            state["events"],
            key=lambda e: (int(e["minute"]), int(e["second"]), int(e["type_id"]) == 19, int(e["event_id"])),
        )
        for ev in events:
            tid = int(ev["type_id"])
            if ev["period_id"] != 1 or str(ev.get("match_id", cp["match_id"])) != str(cp["match_id"]):
                return False
            if tid not in (16, 17, 18, 19):
                continue
            side = teams.index(int(ev["team_id"]))
            pid = int(ev.get("player_id") or 0)
            q = ev.get("qualifier_json") or {}
            if isinstance(q, str):
                q = json.loads(q)
            if not isinstance(q, dict):
                return False
            if tid == 16:
                score[1 - side if "28" in q else side] += 1
            elif tid == 18:
                active[side].remove(pid)
                vacancies[side] += 1
            elif tid == 19:
                if not vacancies[side]:
                    return False
                bench[side].remove(pid)
                active[side].add(pid)
                vacancies[side] -= 1
            elif "32" in q or "33" in q:
                bench[side].discard(pid)
                if pid in active[side]:
                    active[side].remove(pid)
                    reds[side] += 1
        return all(
            len(active[i]) + reds[i] == 11
            and len(active[i]) == state["players_" + side]
            and sorted(active[i]) == sorted(state["active_xi_" + side])
            and reds[i] == cp["red_cards_" + side]
            and score[i] == cp[side + "_score"]
            for i, side in enumerate(sides)
        )
    except (ValueError, TypeError, KeyError, OverflowError):
        return False


def _remaining_grid(state, cp):
    # AnchorProvider's 9x9 reference, including its lagged-club fallback, red-card
    # adjustment and post-integration 2x2 Dixon-Coles coupling (alpha=0).
    if cp["prematch_issue_id"] is None:
        h = max(0.25, 0.52 * _number(state.get("prior_xgf_home", 1.35)))
        a = max(0.25, 0.52 * _number(state.get("prior_xgf_away", 1.15)))
        rho = -0.06
    else:
        h = 0.52 * _number(state["lam_h_pre"])
        a = 0.52 * _number(state["lam_a_pre"])
        rho = _number(state["rho"], minimum=None)
    rh, ra = cp["red_cards_home"], cp["red_cards_away"]
    if rh != ra:
        h *= math.exp(-0.30 * rh + 0.25 * ra)
        a *= math.exp(-0.30 * ra + 0.25 * rh)
    k = np.arange(9)
    rates = np.clip([h, a], 1e-4, 30)[:, None]
    ph, pa = np.exp(k * np.log(rates) - rates - np.array([math.lgamma(i + 1) for i in k]))
    g = np.outer(ph, pa)
    if abs(rho) > 1e-12:
        delta = np.clip(rho * g[1, 1], -min(g[0, 1], g[1, 0]), min(g[0, 0], g[1, 1]))
        g[:2, :2] += np.array([[-delta, delta], [delta, -delta]])
    return g / g.sum()


def repertoire_prediction(model, context, day, team, home, score_diff, reds_diff):
    """Frozen OWN_CTX and ConditionalDirichletMultinomialChoiceModel.predict_mixture."""
    if (
        day <= "2025-06-30"
        or not context
        or min(_count(context[k]) for k in ("prior_n_matches", "prior_opp_n_matches")) < 5
    ):
        return None

    def shares(prefix):
        v = np.asarray([_number(context[prefix + c]) for c in BUILDUP_CHOICES])
        return v / v.sum() if v.sum() else np.full(4, 0.25)

    x = np.array(
        [
            int(home),
            score_diff,
            reds_diff,
            context["prior_xgd"],
            context["def_line_1h"],
            context["opp1h_buildup_n"],
            *shares("prior_pat_"),
            *shares("pat1h_"),
            context["prior_opp_xgd"],
        ],
        dtype=float,
    )

    def array(a, shape):
        v = np.asarray(a, dtype=np.float64)
        _require(v.shape == shape and np.isfinite(v).all(), "Invalid M=3 parameters")
        return v

    def softmax(v):
        e = np.exp(v - np.max(v, axis=-1, keepdims=True))
        return e / e.sum(axis=-1, keepdims=True)

    scale = array(model["scale"], (15,))
    _require((scale > 0).all(), "Invalid repertoire scaling")
    z = np.r_[(x - array(model["mean"], (15,))) / scale, 1.0]
    offset = array(model["club_offsets"].get(str(team), [0.0] * 4), (4,))
    gate = softmax(z @ array(model["w_gate"], (16, 3)))
    choices = softmax(z @ array(model["w_choice"], (3, 16, 4)) + offset)
    return dict(zip(BUILDUP_CHOICES, (gate @ choices).tolist(), strict=True))


def build_halftime_report(
    *,
    conn,
    model_release_id: UUID,
    input_snapshot_id: UUID | None,
    cache_inputs: CacheIdentityInputs,
    m1_release_id: UUID,
    input_state: Mapping[str, Any],
    repertoire_model=None,
    report_id: UUID | None = None,
) -> DecisionReportPayload:
    """Only an admitted arm-4 replay checkpoint bound to this exact prefix can supply WDL."""
    c = cache_inputs
    _require(
        c.request_type == "halftime"
        and c.decision_cutoff == "first-half-whistle"
        and type(c.event_revision) is str
        and re.fullmatch("0|[1-9][0-9]{0,9}", c.event_revision)
        and int(c.event_revision) <= 2147483647,
        "Invalid halftime revision",
    )
    _release(conn, m1_release_id, "m1_lem", "retrospective_research", c.m1_release_sha256)
    cp = _checkpoint(conn, m1_release_id, c.season_id, c.match_id, c.event_revision)
    factual = rep = None
    state = _wire(input_state)
    day = _normalize_ts(c.decision_at).date().isoformat()
    if _coherent(cp, state, c.acting_team_id, c.decision_at):
        _require(cp["prematch_issue_id"] == c.anchor_issue_id, "Wrong prematch checkpoint binding")
        if c.anchor_issue_id is not None:
            pm = conn.execute(
                """SELECT i.release_id,i.input_snapshot_id,o.target_issue_at
                FROM ml_shadow.forecast_issues i JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
                WHERE i.issue_id=%s""",
                (c.anchor_issue_id,),
            ).fetchone()
            _require(pm and pm[2] < c.decision_at, "Missing or late T60 issue")
            _, _, eligible = _issue(
                conn,
                c.anchor_issue_id,
                pm[0],
                c.anchor_issue_sha256,
                c.match_id,
                c.season_id,
                c.acting_team_id,
                "T60",
                pm[2],
                pm[1],
                c.m2_release_sha256,
                c.m2_state_sha256,
            )
            _require(eligible, "Invalid T60 anchor")
        home, away = cp["home_score"], cp["away_score"]
        wdl = (cp["p_home"], cp["p_draw"], cp["p_away"])
        grid, kl = project_remaining_grid_to_wdl_anchor(
            _remaining_grid(state, cp), wdl, home_score_cur=home, away_score_cur=away
        )
        metrics = summarize_scoreline_grid(grid, home_score_cur=home, away_score_cur=away)
        factual = _dimension(
            "factual_forecast",
            "SUPPORTED",
            m1_release_id,
            metrics,
            dict(home_score_ht=home, away_score_ht=away),
            dict(anchor_mode=PROJECTED, projection_kl=kl, input_state_sha256=cp["input_state_sha256"].hex()),
        )
        if repertoire_model is not None:
            _release(conn, model_release_id, "m3_tacticrl", "retrospective_research", c.m3_release_sha256)
            pin = ml_registry.verify_artifact_regime(
                conn, model_release_id, "repertoire_m3", "research_replay", as_of=c.decision_at
            )
            _require(
                ml_registry.compute_manifest_sha256(repertoire_model) == pin["sha256"], "Unverified M=3 parameters"
            )
            context = state.get("repertoire")
            is_home = c.acting_team_id == state["home_team_id"]
            sign = 1 if is_home else -1
            probs = repertoire_prediction(
                repertoire_model,
                context,
                day,
                c.acting_team_id,
                is_home,
                sign * (home - away),
                sign * (cp["red_cards_home"] - cp["red_cards_away"]),
            )
            if probs:
                rep = _dimension(
                    "club_repertoire",
                    "SUPPORTED",
                    model_release_id,
                    dict(expected_2h_buildup_given_pass=probs, opponent_style_in_forecast=False, m_regimes=3),
                    {k: context[k] for k in ("prior_n_matches", "prior_opp_n_matches")},
                    dict(weights_sha256=pin["sha256"].hex()),
                )
    return _match_report(
        c,
        model_release_id,
        input_snapshot_id,
        report_id,
        factual,
        rep,
        checkpoint_sha256=_canonical_sha256(_wire(cp)),
        source_sha256=_canonical_sha256(state),
        input_state_sha256=cp["input_state_sha256"] if cp else None,
        m1_release_id=m1_release_id,
        repertoire_model_sha256=ml_registry.compute_manifest_sha256(repertoire_model)
        if repertoire_model is not None
        else None,
    )


# Bounded primary-key lookups. Keep these statements shared with the PG18 plan checks.
_REPORT_COLUMNS = tuple(f.name for f in fields(DecisionReportPayload) if f.name != "dimensions")
INSERT_REPORT = f"""INSERT INTO ml_shadow.decision_reports ({", ".join(_REPORT_COLUMNS)})
    VALUES ({", ".join("%s::jsonb" if k == "result_json" else "%s" for k in _REPORT_COLUMNS)})
    ON CONFLICT (request_sha256) DO NOTHING RETURNING report_id"""
SELECT_REPORT = f"""SELECT {", ".join(_REPORT_COLUMNS)} FROM ml_shadow.decision_reports WHERE request_sha256=%s"""
INSERT_DIMENSION = """INSERT INTO ml_shadow.decision_dimensions
    (report_id,dimension,status,metric_values,uncertainty,support_counts,reason_codes,evidence_release_id)
    VALUES (%s,%s,%s,%s::jsonb,%s::jsonb,%s::jsonb,%s,%s)"""
SELECT_DIMENSIONS = """SELECT dimension,status,metric_values,uncertainty,support_counts,reason_codes,evidence_release_id
    FROM ml_shadow.decision_dimensions WHERE report_id=%s LIMIT 6"""


def report_params(r):
    return tuple(
        json.dumps(r.result_json, allow_nan=False) if k == "result_json" else getattr(r, k)
        for k in _REPORT_COLUMNS
    )


def dimension_params(report_id, d):
    return (
        report_id,
        d.dimension,
        d.status,
        json.dumps(d.metric_values, allow_nan=False),
        json.dumps(d.uncertainty, allow_nan=False),
        json.dumps(d.support_counts, allow_nan=False),
        list(d.reason_codes),
        d.evidence_release_id,
    )


def _verify_sources(conn, r, inputs, evidence):
    """The writer cannot mint the engine pin. Recheck it and all mutable gates on hits."""
    row = conn.execute(
        "SELECT engine_result_sha256 FROM ml_shadow.decision_engine_receipts WHERE input_sha256=%s",
        (r.input_sha256,),
    ).fetchone()
    _require(row == (r.engine_result_sha256,), "Unverified engine result")
    _release(
        conn,
        r.model_release_id,
        "m3_tacticrl",
        "retrospective_research",
        _digest_text(r.result_json["provenance"]["model_release_sha256"]),
    )
    dims = {d.dimension: d for d in r.dimensions}
    if r.request_type == "signing":
        d = dims["adaptation_burden"]
        if "lem_v5_snapshot_used" in d.metric_values:
            metrics, counts, pair = _family_a(conn, inputs, d.evidence_release_id, evidence["role_group"])
            _require(metrics and all(d.metric_values.get(k) == v for k, v in metrics.items())
                     and d.support_counts == counts and _canonical_sha256(_wire(pair)).hex() == evidence["family_a_sha256"],
                     "Cached transport differs from Family A")
        return
    d = dims["factual_forecast"]
    if r.anchor_mode == EXACT:
        row, grid, eligible = _issue(
            conn,
            r.anchor_issue_id,
            d.evidence_release_id,
            _digest_text(d.uncertainty["record_sha256"]),
            r.match_id,
            r.season_id,
            r.acting_team_id,
            r.result_json["decision_cutoff"],
            r.decision_at,
            r.input_snapshot_id,
            inputs.m2_release_sha256,
            inputs.m2_state_sha256,
        )
        _require(
            eligible
            and row["grid_sha256"].hex() == d.uncertainty["grid_sha256"]
            and summarize_scoreline_grid(grid) == d.metric_values,
            "Cached forecast differs from MatchNet issue",
        )
    if r.anchor_mode == PROJECTED:
        _release(conn, d.evidence_release_id, "m1_lem", "retrospective_research", inputs.m1_release_sha256)
        rep = dims["club_repertoire"]
        if rep.status == "SUPPORTED":
            pin = ml_registry.verify_artifact_regime(
                conn, r.model_release_id, "repertoire_m3", "research_replay", as_of=r.decision_at
            )
            _require(rep.uncertainty["weights_sha256"] == pin["sha256"].hex(), "Invalid repertoire release")
        cp = _checkpoint(conn, d.evidence_release_id, r.season_id, r.match_id, r.event_revision)
        _require(
            cp
            and _canonical_sha256(_wire(cp)).hex() == evidence["checkpoint_sha256"]
            and cp["prematch_issue_id"] == inputs.anchor_issue_id
            and cp["input_state_sha256"].hex() == d.uncertainty["input_state_sha256"]
            and cp["checkpoint_at"] == r.decision_at
            and cp["coverage_status"] == "ok"
            and cp["period_id"] == 1
            and d.support_counts == dict(home_score_ht=cp["home_score"], away_score_ht=cp["away_score"]),
            "Cached projection differs from checkpoint",
        )
        wdl = np.array([cp["p_home"], cp["p_draw"], cp["p_away"]])
        _require(
            np.allclose(wdl / wdl.sum(), [d.metric_values[k] for k in PROBABILITIES[:3]], atol=1e-10, rtol=0),
            "Cached WDL differs from LiveWP",
        )
        if cp["prematch_issue_id"] is not None:
            pm = conn.execute(
                "SELECT release_id FROM ml_shadow.forecast_issues WHERE issue_id=%s", (cp["prematch_issue_id"],)
            ).fetchone()
            _require(pm, "Missing T60 issue")
            _release(conn, pm[0], "m2_matchnet", "prospective_shadow")


def _cached(conn, key):
    row = conn.execute(SELECT_REPORT, (key,)).fetchone()
    if row is None:
        return None
    children = conn.execute(SELECT_DIMENSIONS, (row[0],)).fetchall()
    dims = tuple(DecisionDimensionPayload(*child[:5], tuple(child[5]), child[6]) for child in children)
    r = DecisionReportPayload(*row, dims)
    _require(r.request_sha256 == key, "Wrong cache entry")
    validate_decision_report(r, conn=conn)
    return r


def load_cached_decision_report(conn: Any, request_sha256: bytes) -> dict[str, Any] | None:
    with conn.transaction():
        r = _cached(conn, request_sha256)
        if r is None:
            return None
        return {
            k: getattr(r, k)
            for k in (
                "report_id",
                "request_type",
                "anchor_mode",
                "decision_status",
                "schema_version",
                "result_json",
            )
        }


def persist_decision_report(conn: Any, report: DecisionReportPayload) -> tuple[UUID, bool]:
    inputs, evidence = _validate_decision_commitment(report)
    with conn.transaction():
        _verify_sources(conn, report, inputs, evidence)
        row = conn.execute(INSERT_REPORT, report_params(report)).fetchone()
        if row is None:
            old = _cached(conn, report.request_sha256)
            _require(
                old is not None and old.report_sha256 == report.report_sha256,
                "Conflicting or incomplete cached report",
            )
            return old.report_id, False
        for d in report.dimensions:
            conn.execute(INSERT_DIMENSION, dimension_params(report.report_id, d))
    return report.report_id, True


def persist_repertoire_profile(conn: Any, *, report: DecisionReportPayload, competition_scope: str) -> int:
    """Materialize only a cached, eligible fitted profile. No free-form probability or label inputs."""
    validate_decision_report(report)
    _require(
        report.input_snapshot_id
        and competition_scope in ("EPL", "Ligue_1", "Primeira_Liga", "UCL")
        and report.anchor_mode == PROJECTED,
        "Ineligible repertoire profile",
    )
    with conn.transaction():
        stored = _cached(conn, report.request_sha256)
        _require(stored and stored.report_sha256 == report.report_sha256, "Unverified repertoire report")
        d = next(d for d in stored.dimensions if d.dimension == "club_repertoire")
        _require(d.status == "SUPPORTED", "Repertoire unavailable")
        scores = next(d for d in stored.dimensions if d.dimension == "factual_forecast").support_counts
        diff = scores["home_score_ht"] - scores["away_score_ht"]
        bucket = "level_ht" if not diff else "home_leads_ht" if diff > 0 else "away_leads_ht"
        n = 0
        for choice, p in d.metric_values["expected_2h_buildup_given_pass"].items():
            args = (
                stored.model_release_id,
                stored.input_snapshot_id,
                stored.acting_team_id,
                competition_scope,
                bucket,
                choice,
            )
            values = (p, d.support_counts["prior_n_matches"], stored.report_id)
            written = conn.execute(
                """INSERT INTO ml_shadow.repertoire_profiles
                (release_id,snapshot_id,team_id,competition_scope,context_bucket,opportunity_type,choice_category,
                 conditional_probability,effective_exposure,report_id)
                VALUES (%s,%s,%s,%s,%s,'buildup_given_pass',%s,%s,%s,%s) ON CONFLICT DO NOTHING""",
                args + values,
            ).rowcount
            if not written:
                prior = conn.execute(
                    """SELECT conditional_probability,effective_exposure,report_id FROM ml_shadow.repertoire_profiles
                    WHERE release_id=%s AND snapshot_id=%s AND team_id=%s AND competition_scope=%s AND context_bucket=%s
                    AND opportunity_type='buildup_given_pass' AND choice_category=%s""",
                    args,
                ).fetchone()
                _require(prior == values, "Divergent repertoire retry")
            n += written
        return n
