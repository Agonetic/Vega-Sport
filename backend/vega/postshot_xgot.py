"""Agonetic Post-Shot xGOT & Trajectory Finishing Model (strictly POST-SHOT).

Models P(goal | framed non-blocked shot, start coords, goalmouth y/z, body part, situation,
post-shot trajectory qualifiers) via L2-regularized IRLS logistic regression with strict
temporal walk-forward evaluation across seasons.

Why strictly POST-SHOT:
  - Uses Opta post-shot goalmouth placement (`102`/`103`) and ball-flight trajectory flags
    (`120` swerve_left, `121` swerve_right, `122` swerve_moving, `117` lob, `108` volley,
    `110` half_volley, `109` overhead, `133` deflected).
  - Never touches or feeds back into pre-shot xG (`vega.xg`).
  - Also exposes a partition-pruned (`season_id`), idempotent (`IS DISTINCT FROM`) SQL
    refresher for `agg.shot_trajectories` so Opta trajectory tags + Agonetic xGOT can be
    served cleanly via `api.match_shots` without locking `core.shots`.
"""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
import math
from typing import Any, Iterable

import numpy as np

from .shot_trajectory import (
    SHOT_TYPE_CODES,
    classify_opta_trajectory,
    shot_anchors_meters,
)
from .xg import GOAL_WIDTH, PITCH_LENGTH, PITCH_WIDTH

MODEL_VERSION = "postshot-xgot-v1"
GOAL_HEIGHT = 2.44
HALF_GOAL_W = GOAL_WIDTH / 2.0  # 3.66 m

# Baseline geometric post-shot features (location + goalmouth placement + pre-shot context).
BASE_FEATURES: tuple[str, ...] = (
    "intercept",
    "distance_30",
    "log_distance",
    "goal_angle",
    "abs_y_offset_20",
    "goal_lat_norm",
    "goal_lat_norm_sq",
    "goal_z_norm",
    "goal_z_norm_sq",
    "goal_corner_dist",
    "is_header",
    "is_left_foot",
    "is_other_body",
    "is_fast_break",
    "is_set_piece",
    "is_from_corner",
    "is_free_kick",
)

# Trajectory features added on top of BASE_FEATURES to test post-shot lift.
TRAJECTORY_FEATURES: tuple[str, ...] = (
    "is_swerve_left",
    "is_swerve_right",
    "is_swerve_moving",
    "is_swerve_inward",
    "is_swerve_outward",
    "swerve_x_dist_30",
    "is_volley",
    "is_half_volley",
    "is_overhead",
    "is_lob",
    "is_deflected",
)

FULL_FEATURES: tuple[str, ...] = BASE_FEATURES + TRAJECTORY_FEATURES

# Walk-forward verified coefficients (trained on 114,730 pre-2024 framed shots across
# EPL/Ligue_1/Primeira_Liga/UCL; out-of-sample 2024-2027 Log-Loss 0.4587 vs 0.4674 base).
FROZEN_COEFFICIENTS_V1: dict[str, float] = {
    "intercept": 0.850927,
    "distance_30": -2.145106,
    "log_distance": -0.908356,
    "goal_angle": 1.524119,
    "abs_y_offset_20": -0.897338,
    "goal_lat_norm": 2.077629,
    "goal_lat_norm_sq": 1.576931,
    "goal_z_norm": -2.24918,
    "goal_z_norm_sq": 3.524939,
    "goal_corner_dist": -0.1908,
    "is_header": -1.083051,
    "is_left_foot": -0.020066,
    "is_other_body": -0.801764,
    "is_fast_break": 0.640877,
    "is_set_piece": -0.143727,
    "is_from_corner": -0.260871,
    "is_free_kick": 0.079573,
    "is_swerve_left": 0.28518,
    "is_swerve_right": 0.38015,
    "is_swerve_moving": 1.147793,
    "is_swerve_inward": 0.166092,
    "is_swerve_outward": 0.328425,
    "swerve_x_dist_30": 0.469136,
    "is_volley": -0.175556,
    "is_half_volley": -0.085855,
    "is_overhead": 0.580291,
    "is_lob": 1.325283,
    "is_deflected": 0.659096,
}


def score_postshot_xgot(
    event: dict[str, Any],
    *,
    coefficients: dict[str, float] | None = None,
) -> float | None:
    """Score one framed non-blocked Opta shot with the post-shot trajectory xGOT model."""
    feat = extract_framed_shot_features(event)
    if feat is None:
        return None
    coeff = coefficients or FROZEN_COEFFICIENTS_V1
    logit = sum(float(coeff[name]) * float(val) for name, val in zip(FULL_FEATURES, feat["full_vec"]))
    logit = max(-20.0, min(20.0, logit))
    return round(1.0 / (1.0 + math.exp(-logit)), 5)


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def season_start_year(season_label: Any) -> int | None:
    """Parse starting year from labels like `'2025-2026'`, `'2025/2026'`, or `'2025'`."""
    if not season_label:
        return None
    text = str(season_label).strip()
    if len(text) >= 4 and text[:4].isdigit():
        return int(text[:4])
    return None


def extract_framed_shot_features(event: dict[str, Any]) -> dict[str, Any] | None:
    """Extract post-shot xGOT feature vectors for one framed, non-blocked, non-penalty shot.

    Returns None when the event is not a framed non-blocked open/FK shot with valid
    `(x_m, y_m, goal_y_m, goal_z_m)` coordinates.
    """
    tc = event.get("type_id")
    if tc is None:
        tc = event.get("type_code")
    try:
        tc_int = int(tc)
    except (TypeError, ValueError):
        return None
    # Framed shots are Attempt Saved (15) or Goal (16).
    if tc_int not in (15, 16):
        return None

    raw_q = event.get("qualifier_json")
    if raw_q is None:
        raw_q = event.get("qualifiers")
    cls = classify_opta_trajectory(raw_q)
    if cls["is_own_goal"] or cls["is_penalty"] or cls["is_blocked"]:
        return None

    anchors = shot_anchors_meters(_safe_float(event.get("x")), _safe_float(event.get("y")), raw_q)
    x_m, y_m = anchors["x_m"], anchors["y_m"]
    gy_m, gz_m = anchors["goal_y_m"], anchors["goal_z_m"]
    if x_m is None or y_m is None or gy_m is None or gz_m is None:
        return None

    # Keep physically framed goal-line crossings (small tolerance for Opta quantization).
    lat_norm = min(1.35, abs(gy_m - PITCH_WIDTH / 2.0) / HALF_GOAL_W)
    z_norm = min(1.35, max(0.0, gz_m) / GOAL_HEIGHT)
    if lat_norm > 1.25 or z_norm > 1.25:
        return None

    dx = max(0.2, PITCH_LENGTH - x_m)
    dy = y_m - (PITCH_WIDTH / 2.0)
    dist = math.hypot(dx, dy)
    angle = abs(math.atan2(HALF_GOAL_W - dy, dx) - math.atan2(-HALF_GOAL_W - dy, dx))
    corner_dist = math.hypot(lat_norm, z_norm)

    body = cls["body_part"]
    sit = cls["situation"]
    curve = cls["curve_label"]
    tech = cls["technique"]

    is_sw_left = 1.0 if curve == "swerve_left" else 0.0
    is_sw_right = 1.0 if curve == "swerve_right" else 0.0
    is_sw_moving = 1.0 if curve == "swerve_moving" else 0.0
    is_any_swerve = 1.0 if curve in ("swerve_left", "swerve_right", "swerve_moving") else 0.0

    # Magnus inside-foot curler vs outside-foot trivela interaction.
    is_inward = 1.0 if (
        (body == "right_foot" and curve == "swerve_left")
        or (body == "left_foot" and curve == "swerve_right")
    ) else 0.0
    is_outward = 1.0 if (
        (body == "right_foot" and curve == "swerve_right")
        or (body == "left_foot" and curve == "swerve_left")
    ) else 0.0

    base_vec = [
        1.0,
        dist / 30.0,
        math.log1p(dist),
        angle,
        abs(dy) / 20.0,
        lat_norm,
        lat_norm * lat_norm,
        z_norm,
        z_norm * z_norm,
        corner_dist,
        1.0 if body == "header" else 0.0,
        1.0 if body == "left_foot" else 0.0,
        1.0 if body == "other" else 0.0,
        1.0 if sit == "fast_break" else 0.0,
        1.0 if sit == "set_piece" else 0.0,
        1.0 if sit == "from_corner" else 0.0,
        1.0 if sit == "free_kick" else 0.0,
    ]
    traj_vec = [
        is_sw_left,
        is_sw_right,
        is_sw_moving,
        is_inward,
        is_outward,
        is_any_swerve * (dist / 30.0),
        1.0 if tech == "volley" else 0.0,
        1.0 if tech == "half_volley" else 0.0,
        1.0 if tech == "overhead" else 0.0,
        1.0 if cls["vertical_label"] == "lob" else 0.0,
        1.0 if cls["is_deflected"] else 0.0,
    ]

    return {
        "y_goal": 1 if tc_int == 16 else 0,
        "season": event.get("season"),
        "season_year": season_start_year(event.get("season")),
        "competition": event.get("competition") or "unknown",
        "player_id": str(event.get("player_id") or ""),
        "player_name": event.get("player_name") or "",
        "curve_label": curve,
        "vertical_label": cls["vertical_label"],
        "technique": tech,
        "is_deflected": cls["is_deflected"],
        "distance_m": round(dist, 3),
        "base_vec": base_vec,
        "full_vec": base_vec + traj_vec,
    }


def fit_logistic_irls(
    X: np.ndarray,
    y: np.ndarray,
    *,
    l2: float = 10.0,
    max_iter: int = 25,
    tol: float = 1e-7,
) -> np.ndarray:
    """Fit L2-regularized binary logistic regression via Newton-Raphson / IRLS."""
    X = np.asarray(X, dtype=np.float64)
    y = np.asarray(y, dtype=np.float64)
    n, d = X.shape
    if n == 0:
        raise ValueError("Cannot fit logistic model on empty dataset")
    w = np.zeros(d, dtype=np.float64)
    p0 = float(np.clip(y.mean(), 1e-4, 1.0 - 1e-4))
    w[0] = math.log(p0 / (1.0 - p0))
    reg = np.eye(d, dtype=np.float64) * float(l2)
    reg[0, 0] = 1e-6  # Unpenalized intercept.

    for _ in range(max_iter):
        z = np.clip(X @ w, -20.0, 20.0)
        p = 1.0 / (1.0 + np.exp(-z))
        wt = np.maximum(p * (1.0 - p), 1e-6)
        hess = (X.T * wt) @ X + reg
        grad = X.T @ (p - y) + reg @ w
        step = np.linalg.solve(hess, grad)
        w -= step
        if float(np.max(np.abs(step))) < tol:
            break
    return w


def predict_proba(X: np.ndarray, weights: np.ndarray) -> np.ndarray:
    z = np.clip(np.asarray(X, dtype=np.float64) @ np.asarray(weights, dtype=np.float64), -20.0, 20.0)
    return np.clip(1.0 / (1.0 + np.exp(-z)), 1e-6, 1.0 - 1e-6)


def binary_log_loss(y: np.ndarray, p: np.ndarray) -> np.ndarray:
    p_c = np.clip(p, 1e-12, 1.0 - 1e-12)
    return -(y * np.log(p_c) + (1.0 - y) * np.log(1.0 - p_c))


def binary_brier(y: np.ndarray, p: np.ndarray) -> np.ndarray:
    return (p - y) ** 2


def roc_auc_score(y: np.ndarray, p: np.ndarray) -> float:
    """Fast rank-based ROC AUC without scipy/sklearn dependency."""
    y_arr = np.asarray(y, dtype=np.int64)
    p_arr = np.asarray(p, dtype=np.float64)
    pos = int(np.sum(y_arr == 1))
    neg = int(np.sum(y_arr == 0))
    if pos == 0 or neg == 0:
        return 0.5
    order = np.argsort(p_arr, kind="mergesort")
    sorted_p = p_arr[order]
    sorted_y = y_arr[order]
    # Average ranks for ties.
    n = len(sorted_p)
    ranks = np.empty(n, dtype=np.float64)
    i = 0
    while i < n:
        j = i + 1
        while j < n and sorted_p[j] == sorted_p[i]:
            j += 1
        avg_rank = 0.5 * (i + 1 + j)
        ranks[i:j] = avg_rank
        i = j
    sum_pos_ranks = float(np.sum(ranks[sorted_y == 1]))
    return (sum_pos_ranks - pos * (pos + 1) / 2.0) / (pos * neg)


def calibration_ece(y: np.ndarray, p: np.ndarray, *, bins: int = 10) -> float:
    edges = np.linspace(0.0, 1.0, bins + 1)
    n = len(y)
    if n == 0:
        return 0.0
    ece = 0.0
    for b in range(bins):
        lo, hi = edges[b], edges[b + 1]
        mask = (p >= lo) & (p <= hi if b == bins - 1 else p < hi)
        cnt = int(np.sum(mask))
        if cnt == 0:
            continue
        ece += (cnt / n) * abs(float(np.mean(y[mask])) - float(np.mean(p[mask])))
    return float(ece)


def paired_bootstrap_delta(
    loss_candidate: np.ndarray,
    loss_baseline: np.ndarray,
    *,
    resamples: int = 1000,
    seed: int = 20261217,
) -> dict[str, float]:
    """Paired bootstrap 95% CI on `mean(candidate - baseline)` (negative = candidate better)."""
    diff = np.asarray(loss_candidate, dtype=np.float64) - np.asarray(loss_baseline, dtype=np.float64)
    n = len(diff)
    if n == 0:
        return {"mean_delta": 0.0, "ci95_low": 0.0, "ci95_high": 0.0}
    mean_delta = float(np.mean(diff))
    rng = np.random.default_rng(seed)
    # Chunked vectorized bootstrap to keep memory tiny even for 100k+ test shots.
    chunk = 100
    boots = []
    for start in range(0, resamples, chunk):
        k = min(chunk, resamples - start)
        idx = rng.integers(0, n, size=(k, n))
        boots.append(np.mean(diff[idx], axis=1))
    samples = np.concatenate(boots)
    lo, hi = np.percentile(samples, [2.5, 97.5])
    return {
        "mean_delta": round(mean_delta, 6),
        "ci95_low": round(float(lo), 6),
        "ci95_high": round(float(hi), 6),
    }


@dataclass(frozen=True)
class PostShotEvaluation:
    train_shots: int
    test_shots: int
    split_season_year: int
    base_metrics: dict[str, float]
    full_metrics: dict[str, float]
    logloss_delta_ci95: dict[str, float]
    brier_delta_ci95: dict[str, float]
    swerve_subset_delta: dict[str, float]
    coefficients_full: dict[str, float]
    top_curlers: list[dict[str, Any]]
    trajectory_conversion_summary: dict[str, dict[str, Any]]


def evaluate_walkforward_xgot(
    rows: Iterable[dict[str, Any]],
    *,
    test_min_season_year: int = 2024,
    l2: float = 10.0,
    bootstrap_resamples: int = 1000,
    min_player_curls: int = 12,
    eb_prior_shots: float = 20.0,
) -> PostShotEvaluation:
    """Train strictly on `< test_min_season_year` and evaluate out-of-sample on `>= test_min_season_year`."""
    train_base, train_full, train_y = [], [], []
    test_base, test_full, test_y = [], [], []
    test_meta: list[dict[str, Any]] = []

    for r in rows:
        sy = r.get("season_year")
        if sy is None:
            continue
        if sy < test_min_season_year:
            train_base.append(r["base_vec"])
            train_full.append(r["full_vec"])
            train_y.append(r["y_goal"])
        else:
            test_base.append(r["base_vec"])
            test_full.append(r["full_vec"])
            test_y.append(r["y_goal"])
            test_meta.append(r)

    if len(train_y) < 100 or len(test_y) < 50:
        raise ValueError(f"Insufficient walk-forward sample (train={len(train_y)}, test={len(test_y)})")

    Xb_tr, Xf_tr, y_tr = np.asarray(train_base), np.asarray(train_full), np.asarray(train_y, dtype=np.float64)
    Xb_te, Xf_te, y_te = np.asarray(test_base), np.asarray(test_full), np.asarray(test_y, dtype=np.float64)

    w_base = fit_logistic_irls(Xb_tr, y_tr, l2=l2)
    w_full = fit_logistic_irls(Xf_tr, y_tr, l2=l2)

    p_base = predict_proba(Xb_te, w_base)
    p_full = predict_proba(Xf_te, w_full)

    ll_base = binary_log_loss(y_te, p_base)
    ll_full = binary_log_loss(y_te, p_full)
    br_base = binary_brier(y_te, p_base)
    br_full = binary_brier(y_te, p_full)

    def _metrics(p: np.ndarray, ll: np.ndarray, br: np.ndarray) -> dict[str, float]:
        return {
            "log_loss": round(float(np.mean(ll)), 6),
            "brier": round(float(np.mean(br)), 6),
            "roc_auc": round(roc_auc_score(y_te, p), 5),
            "ece": round(calibration_ece(y_te, p), 5),
            "mean_pred": round(float(np.mean(p)), 5),
            "goal_rate": round(float(np.mean(y_te)), 5),
        }

    # Evaluate specifically on curled / trajectory-tagged test shots to isolate signal.
    sw_mask = np.array(
        [m["curve_label"] in ("swerve_left", "swerve_right", "swerve_moving") for m in test_meta],
        dtype=bool,
    )
    sw_subset = {
        "n_shots": int(np.sum(sw_mask)),
        "base_log_loss": round(float(np.mean(ll_base[sw_mask])), 6) if np.any(sw_mask) else 0.0,
        "full_log_loss": round(float(np.mean(ll_full[sw_mask])), 6) if np.any(sw_mask) else 0.0,
        "delta_ci95": (
            paired_bootstrap_delta(ll_full[sw_mask], ll_base[sw_mask], resamples=bootstrap_resamples)
            if np.any(sw_mask)
            else {"mean_delta": 0.0, "ci95_low": 0.0, "ci95_high": 0.0}
        ),
    }

    # Conversion & xGOT summary by trajectory class on the out-of-sample window.
    by_curve: dict[str, list[int]] = defaultdict(list)
    for idx, m in enumerate(test_meta):
        key = "deflected" if m["is_deflected"] else m["curve_label"]
        by_curve[key].append(idx)
    traj_summary: dict[str, dict[str, Any]] = {}
    for key, idxs in sorted(by_curve.items()):
        arr = np.asarray(idxs, dtype=np.int64)
        traj_summary[key] = {
            "framed_shots": int(len(arr)),
            "goals": int(np.sum(y_te[arr])),
            "goal_rate": round(float(np.mean(y_te[arr])), 4),
            "mean_xgot_base": round(float(np.mean(p_base[arr])), 4),
            "mean_xgot_full": round(float(np.mean(p_full[arr])), 4),
            "mean_distance_m": round(float(np.mean([test_meta[i]["distance_m"] for i in idxs])), 2),
        }

    # Empirical-Bayes « Spécialistes de l'enroulé » player leaderboard on the test window.
    player_stats: dict[str, dict[str, Any]] = {}
    for idx, m in enumerate(test_meta):
        pid = m["player_id"]
        if not pid:
            continue
        rec = player_stats.get(pid)
        if rec is None:
            rec = {
                "player_id": pid,
                "player_name": m["player_name"] or pid,
                "framed_shots": 0,
                "curled_framed": 0,
                "curled_goals": 0,
                "curled_xgot_base": 0.0,
                "curled_xgot_full": 0.0,
                "swerve_left": 0,
                "swerve_right": 0,
            }
            player_stats[pid] = rec
        elif m["player_name"] and rec["player_name"] == pid:
            rec["player_name"] = m["player_name"]
        rec["framed_shots"] += 1
        if m["curve_label"] in ("swerve_left", "swerve_right", "swerve_moving"):
            rec["curled_framed"] += 1
            rec["curled_goals"] += int(y_te[idx])
            rec["curled_xgot_base"] += float(p_base[idx])
            rec["curled_xgot_full"] += float(p_full[idx])
            if m["curve_label"] == "swerve_left":
                rec["swerve_left"] += 1
            elif m["curve_label"] == "swerve_right":
                rec["swerve_right"] += 1

    global_curl_overperf = (
        (float(np.sum(y_te[sw_mask])) - float(np.sum(p_base[sw_mask]))) / max(1, int(np.sum(sw_mask)))
        if np.any(sw_mask)
        else 0.0
    )
    top_curlers = []
    for rec in player_stats.values():
        n_c = rec["curled_framed"]
        if n_c < min_player_curls:
            continue
        raw_overperf = (rec["curled_goals"] - rec["curled_xgot_base"]) / n_c
        eb_overperf = (
            (rec["curled_goals"] - rec["curled_xgot_base"]) + eb_prior_shots * global_curl_overperf
        ) / (n_c + eb_prior_shots)
        top_curlers.append(
            {
                "player_id": rec["player_id"],
                "player_name": rec["player_name"],
                "framed_shots": rec["framed_shots"],
                "curled_framed": n_c,
                "curl_share": round(n_c / max(1, rec["framed_shots"]), 3),
                "curled_goals": rec["curled_goals"],
                "curled_xgot_base": round(rec["curled_xgot_base"], 2),
                "curled_xgot_full": round(rec["curled_xgot_full"], 2),
                "goals_minus_base_xgot": round(rec["curled_goals"] - rec["curled_xgot_base"], 2),
                "raw_overperf_per_shot": round(raw_overperf, 4),
                "eb_overperf_per_shot": round(eb_overperf, 4),
                "dominant_swerve": "swerve_left" if rec["swerve_left"] >= rec["swerve_right"] else "swerve_right",
            }
        )
    top_curlers.sort(key=lambda r: (-r["eb_overperf_per_shot"], -r["curled_goals"], r["player_name"]))

    coeffs = {name: round(float(val), 6) for name, val in zip(FULL_FEATURES, w_full)}

    return PostShotEvaluation(
        train_shots=int(len(y_tr)),
        test_shots=int(len(y_te)),
        split_season_year=test_min_season_year,
        base_metrics=_metrics(p_base, ll_base, br_base),
        full_metrics=_metrics(p_full, ll_full, br_full),
        logloss_delta_ci95=paired_bootstrap_delta(ll_full, ll_base, resamples=bootstrap_resamples),
        brier_delta_ci95=paired_bootstrap_delta(br_full, br_base, resamples=bootstrap_resamples),
        swerve_subset_delta=sw_subset,
        coefficients_full=coeffs,
        top_curlers=top_curlers[:25],
        trajectory_conversion_summary=traj_summary,
    )


# ---------------------------------------------------------------------------
# Guardrail-compliant SQL Refresher for agg.shot_trajectories (W2 + W3)
# ---------------------------------------------------------------------------

# Partition-pruned (`season_id = %(sid)s::smallint`), idempotent (`IS DISTINCT FROM`) upsert
# from Opta `core.match_actions` joined onto `core.shots` by `(season_id, match_id, provider_shot_key)`.
# Computes `agonetic_xgot` with the exact same bounded-logit formula as `score_postshot_xgot()`.
# Key-only POSIX regex matching Opta qualifier IDs in both JSON (`{"120": null}`) and
# delimited (`120:1,22:1` / `120,22`) strings while NEVER matching numeric values after `:`
# (such as related event IDs `"55": "120"` or `"233": "120"`).
def _qkey_pattern(qid: str) -> str:
    return f'(^|[{{,;])\\s*"?{qid}"?\\s*([:,;]|$)'


def _qkey_sql(qid: str) -> str:
    return f"(a.qualifiers ~ '{_qkey_pattern(qid)}')"


REFRESH_SEASON_TRAJECTORIES_SQL = f"""
WITH opta_shots AS (
  SELECT
    a.season_id,
    a.match_id,
    a.event_id::text AS provider_shot_key,
    CASE
      WHEN {_qkey_sql("122")}
        OR ({_qkey_sql("120")} AND {_qkey_sql("121")})
        THEN 'swerve_moving'
      WHEN {_qkey_sql("120")} THEN 'swerve_left'
      WHEN {_qkey_sql("121")} THEN 'swerve_right'
      ELSE 'straight'
    END AS curve_label,
    CASE
      WHEN {_qkey_sql("117")} THEN 'lob'
      WHEN {_qkey_sql("116")} THEN 'dipping'
      WHEN {_qkey_sql("115")} THEN 'rising'
      ELSE 'flat'
    END AS vertical_label,
    CASE
      WHEN {_qkey_sql("109")} THEN 'overhead'
      WHEN {_qkey_sql("111")} THEN 'diving_header'
      WHEN {_qkey_sql("108")} THEN 'volley'
      WHEN {_qkey_sql("110")} THEN 'half_volley'
      ELSE 'standard'
    END AS technique,
    {_qkey_sql("133")} AS is_deflected
  FROM core.match_actions a
  WHERE a.season_id = %(sid)s::smallint
    AND a.type_code IN (13, 14, 15, 16)
    AND a.event_id IS NOT NULL
    AND a.qualifiers IS NOT NULL
),
matched AS (
  SELECT DISTINCT ON (s.season_id, s.match_id, s.shot_no)
    s.season_id,
    s.match_id,
    s.shot_no,
    o.curve_label,
    o.vertical_label,
    o.technique,
    o.is_deflected,
    s.outcome::text AS outcome,
    s.body_part::text AS body_part,
    s.situation::text AS situation,
    s.period::text AS period,
    s.is_own_goal,
    s.is_blocked,
    s.x::float8 AS x_m,
    s.y::float8 AS y_m,
    s.goal_crossed_y::float8 AS gy_m,
    s.goal_crossed_z::float8 AS gz_m
  FROM core.shots s
  JOIN opta_shots o
    ON o.season_id = s.season_id
   AND o.match_id = s.match_id
   AND o.provider_shot_key = s.provider_shot_key
  WHERE s.season_id = %(sid)s::smallint
    AND s.provider_shot_key IS NOT NULL
  ORDER BY s.season_id, s.match_id, s.shot_no
),
features AS (
  SELECT
    m.season_id,
    m.match_id,
    m.shot_no,
    m.curve_label,
    m.vertical_label,
    m.technique,
    m.is_deflected,
    (
      m.outcome IN ('goal', 'saved')
      AND m.is_own_goal IS NOT TRUE
      AND m.is_blocked IS NOT TRUE
      AND m.situation IS DISTINCT FROM 'penalty'
      AND m.period IS DISTINCT FROM 'penalties'
      AND m.x_m BETWEEN 0.0 AND 105.0
      AND m.y_m BETWEEN 0.0 AND 68.0
      AND NOT (m.x_m = 0.0 AND m.y_m = 0.0)
      AND m.gy_m IS NOT NULL
      AND m.gz_m IS NOT NULL
      AND abs(m.gy_m - 34.0) / 3.66 <= 1.25
      AND greatest(0.0::float8, m.gz_m) / 2.44 <= 1.25
    ) AS eligible,
    greatest(0.2::float8, 105.0 - coalesce(m.x_m, 94.0)) AS dx,
    coalesce(m.y_m, 34.0) - 34.0 AS dy,
    least(1.35::float8, abs(coalesce(m.gy_m, 34.0) - 34.0) / 3.66) AS lat_norm,
    least(1.35::float8, greatest(0.0::float8, coalesce(m.gz_m, 0.0)) / 2.44) AS z_norm,
    m.body_part,
    m.situation
  FROM matched m
),
scored AS (
  SELECT
    f.season_id,
    f.match_id,
    f.shot_no,
    f.curve_label,
    f.vertical_label,
    f.technique,
    f.is_deflected,
    CASE
      WHEN NOT f.eligible THEN NULL::real
      ELSE (
        1.0 / (
          1.0 + exp(
            -greatest(
              -20.0::float8,
              least(
                20.0::float8,
                %(c_intercept)s::float8
                + %(c_distance_30)s::float8 * (sqrt(f.dx * f.dx + f.dy * f.dy) / 30.0)
                + %(c_log_distance)s::float8 * ln(1.0 + sqrt(f.dx * f.dx + f.dy * f.dy))
                + %(c_goal_angle)s::float8 * abs(atan2(3.66 - f.dy, f.dx) - atan2(-3.66 - f.dy, f.dx))
                + %(c_abs_y_offset_20)s::float8 * (abs(f.dy) / 20.0)
                + %(c_goal_lat_norm)s::float8 * f.lat_norm
                + %(c_goal_lat_norm_sq)s::float8 * (f.lat_norm * f.lat_norm)
                + %(c_goal_z_norm)s::float8 * f.z_norm
                + %(c_goal_z_norm_sq)s::float8 * (f.z_norm * f.z_norm)
                + %(c_goal_corner_dist)s::float8 * sqrt(f.lat_norm * f.lat_norm + f.z_norm * f.z_norm)
                + CASE WHEN f.body_part = 'header' THEN %(c_is_header)s::float8 ELSE 0.0 END
                + CASE WHEN f.body_part = 'left_foot' THEN %(c_is_left_foot)s::float8 ELSE 0.0 END
                + CASE WHEN f.body_part = 'other' THEN %(c_is_other_body)s::float8 ELSE 0.0 END
                + CASE WHEN f.situation = 'fast_break' THEN %(c_is_fast_break)s::float8 ELSE 0.0 END
                + CASE WHEN f.situation = 'set_piece' THEN %(c_is_set_piece)s::float8 ELSE 0.0 END
                + CASE WHEN f.situation = 'from_corner' THEN %(c_is_from_corner)s::float8 ELSE 0.0 END
                + CASE WHEN f.situation = 'free_kick' THEN %(c_is_free_kick)s::float8 ELSE 0.0 END
                + CASE WHEN f.curve_label = 'swerve_left' THEN %(c_is_swerve_left)s::float8 ELSE 0.0 END
                + CASE WHEN f.curve_label = 'swerve_right' THEN %(c_is_swerve_right)s::float8 ELSE 0.0 END
                + CASE WHEN f.curve_label = 'swerve_moving' THEN %(c_is_swerve_moving)s::float8 ELSE 0.0 END
                + CASE WHEN (f.body_part = 'right_foot' AND f.curve_label = 'swerve_left')
                         OR (f.body_part = 'left_foot' AND f.curve_label = 'swerve_right')
                       THEN %(c_is_swerve_inward)s::float8 ELSE 0.0 END
                + CASE WHEN (f.body_part = 'right_foot' AND f.curve_label = 'swerve_right')
                         OR (f.body_part = 'left_foot' AND f.curve_label = 'swerve_left')
                       THEN %(c_is_swerve_outward)s::float8 ELSE 0.0 END
                + CASE WHEN f.curve_label IN ('swerve_left', 'swerve_right', 'swerve_moving')
                       THEN %(c_swerve_x_dist_30)s::float8 * (sqrt(f.dx * f.dx + f.dy * f.dy) / 30.0)
                       ELSE 0.0 END
                + CASE WHEN f.technique = 'volley' THEN %(c_is_volley)s::float8 ELSE 0.0 END
                + CASE WHEN f.technique = 'half_volley' THEN %(c_is_half_volley)s::float8 ELSE 0.0 END
                + CASE WHEN f.technique = 'overhead' THEN %(c_is_overhead)s::float8 ELSE 0.0 END
                + CASE WHEN f.vertical_label = 'lob' THEN %(c_is_lob)s::float8 ELSE 0.0 END
                + CASE WHEN f.is_deflected THEN %(c_is_deflected)s::float8 ELSE 0.0 END
              )
            )
          )
        )
      )::real
    END AS agonetic_xgot
  FROM features f
)
INSERT INTO agg.shot_trajectories (
  season_id, match_id, shot_no, curve_label, vertical_label, technique, is_deflected,
  agonetic_xgot, source, model_version
)
SELECT
  sc.season_id, sc.match_id, sc.shot_no,
  sc.curve_label, sc.vertical_label, sc.technique, sc.is_deflected,
  sc.agonetic_xgot, 'opta_qualifiers', %(model_version)s
FROM scored sc
ON CONFLICT (season_id, match_id, shot_no) DO UPDATE SET
  curve_label = EXCLUDED.curve_label,
  vertical_label = EXCLUDED.vertical_label,
  technique = EXCLUDED.technique,
  is_deflected = EXCLUDED.is_deflected,
  agonetic_xgot = EXCLUDED.agonetic_xgot,
  source = EXCLUDED.source,
  model_version = EXCLUDED.model_version,
  updated_at = now()
WHERE agg.shot_trajectories.source = 'opta_qualifiers'
  AND (
    agg.shot_trajectories.curve_label,
    agg.shot_trajectories.vertical_label,
    agg.shot_trajectories.technique,
    agg.shot_trajectories.is_deflected,
    agg.shot_trajectories.agonetic_xgot,
    agg.shot_trajectories.model_version
  ) IS DISTINCT FROM (
    EXCLUDED.curve_label,
    EXCLUDED.vertical_label,
    EXCLUDED.technique,
    EXCLUDED.is_deflected,
    EXCLUDED.agonetic_xgot,
    EXCLUDED.model_version
  );
"""

PRUNE_SEASON_ORPHAN_TRAJECTORIES_SQL = """
DELETE FROM agg.shot_trajectories t
WHERE t.season_id = %(sid)s::smallint
  AND NOT EXISTS (
    SELECT 1 FROM core.shots s
    WHERE s.season_id = %(sid)s::smallint
      AND s.match_id = t.match_id
      AND s.shot_no = t.shot_no
  );
"""


def sql_params_for_season(
    season: int,
    *,
    coefficients: dict[str, float] | None = None,
    model_version: str = MODEL_VERSION,
) -> dict[str, Any]:
    """Build SQL parameter dict for `REFRESH_SEASON_TRAJECTORIES_SQL`."""
    coeff = coefficients or FROZEN_COEFFICIENTS_V1
    params: dict[str, Any] = {"sid": int(season), "model_version": model_version}
    for name in FULL_FEATURES:
        params[f"c_{name}"] = float(coeff[name])
    return params


def refresh_season_trajectories(
    conn,
    season: int,
    *,
    coefficients: dict[str, float] | None = None,
) -> tuple[int, int]:
    """Populate `agg.shot_trajectories` and prune season orphans in one atomic transaction.

    Returns `(rows_changed, orphans_pruned)`.
    """
    params = sql_params_for_season(season, coefficients=coefficients)
    with conn.transaction():
        upserted = conn.execute(REFRESH_SEASON_TRAJECTORIES_SQL, params).rowcount or 0
        pruned = conn.execute(PRUNE_SEASON_ORPHAN_TRAJECTORIES_SQL, {"sid": int(season)}).rowcount or 0
    return int(upserted), int(pruned)


def refresh(conn, season: int) -> tuple[int, int]:
    """Worker/models daily hook alias matching `xg.refresh(conn, season)`."""
    return refresh_season_trajectories(conn, season)
