"""Post-shot trajectory taxonomy, Opta F24 audit, homography, and Bézier curve fitting.

Strictly POST-SHOT: trajectory qualifiers (`120` swerve_left, `121` swerve_right, `122`
swerve_moving, `115` rising, `116` dipping, `117` lob, `133` deflected) and goalmouth
coordinates (`102`/`103`) describe the ball flight AFTER contact. Never feed these into
pre-shot xG models (`vega.xg.PRESHOT_QUALIFIER_MAP` stays strictly quarantined).

Coordinate convention (matches `vega.xg.opta_to_meters`, `vega.panna.catalog`, and
`MatchShotMap.jsx`):
  - FIFA 105 x 68 m pitch, attacking toward +x (goal line at x = 105.0 m).
  - Facing the attacked goal, y increases from attacker's RIGHT (0 m) to LEFT (68 m):
    right post = 30.34 m, goal centre = 34.0 m, left post = 37.66 m, crossbar = 2.44 m.
  - Along unit chord u = (P1 - P0) / ||P1 - P0||, the unit normal pointing to the
    attacker's LEFT is n_left = (-u_y, +u_x).
  - Physics sign rule (Magnus effect):
      * A `swerve_left` (Opta 120) shot accelerates toward +n_left, so relative to the
        straight chord P0 -> P1 it starts RIGHT of the chord (bulge < 0 along n_left)
        and curves back LEFT onto P1.
      * A `swerve_right` (Opta 121) shot accelerates toward -n_left, so it starts LEFT
        of the chord (bulge > 0 along n_left) and curves back RIGHT onto P1.
    We expose `swerve_signed_m` where POSITIVE = bends LEFT (`swerve_left`, Opta 120)
    and NEGATIVE = bends RIGHT (`swerve_right`, Opta 121), equal to `-chord_bulge_left_m`.
"""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import asdict, dataclass
import gzip
import json
import math
from pathlib import Path
import random
import re
from typing import Any, Iterable

import numpy as np

from .panna.catalog import normalize_opta_shot_coords
from .xg import PITCH_LENGTH, PITCH_WIDTH, _iter_qualifier_items, opta_to_meters

SHOT_TYPE_CODES = frozenset({13, 14, 15, 16})  # Miss, Post, Attempt Saved, Goal
SHOT_OUTCOME_BY_TYPE = {
    13: "miss",
    14: "post",
    15: "saved",
    16: "goal",
}

# Strictly post-shot Opta F24 trajectory & contact qualifiers (never used in pre-shot xG).
POSTSHOT_TRAJECTORY_FLAGS: dict[str, str] = {
    "120": "swerve_left",
    "121": "swerve_right",
    "122": "swerve_moving",
    "115": "rising",
    "116": "dipping",
    "117": "lob",
    "108": "volley",
    "109": "overhead",
    "110": "half_volley",
    "111": "diving_header",
    "133": "deflected",
}

POSTSHOT_NUMERIC_QUALIFIERS: dict[str, str] = {
    "102": "goalmouth_y",
    "103": "goalmouth_z",
    "146": "blocked_x",
    "147": "blocked_y",
}

CONTEXT_FLAGS: dict[str, str] = {
    "9": "penalty",
    "15": "header",
    "20": "right_foot",
    "21": "other_body_part",
    "22": "regular_play",
    "23": "fast_break",
    "24": "set_piece",
    "25": "from_corner",
    "26": "free_kick",
    "28": "own_goal",
    "72": "left_foot",
    "82": "blocked",
}

CURVE_CLASSES = ("swerve_left", "swerve_right", "swerve_moving", "straight")
VERTICAL_CLASSES = ("lob", "dipping", "rising", "flat")


def _flag_truthy(val: Any) -> bool:
    if isinstance(val, bool):
        return val
    if val is None:
        return True
    s = str(val).strip().lower()
    if s in ("0", "false", "no"):
        return False
    return True


def _safe_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    try:
        f = float(val)
    except (TypeError, ValueError):
        return None
    return f if math.isfinite(f) else None


def parse_raw_qualifiers(raw_qualifiers: Any) -> dict[str, Any]:
    """Parse JSON string, dict, or delimited `id:val,id:val` Opta F24 qualifiers."""
    if not raw_qualifiers:
        return {}
    if isinstance(raw_qualifiers, dict):
        return {str(k).strip(): v for k, v in raw_qualifiers.items()}
    if isinstance(raw_qualifiers, str):
        text = raw_qualifiers.strip()
        if not text:
            return {}
        if text.startswith("{"):
            try:
                parsed = json.loads(text)
            except json.JSONDecodeError:
                parsed = None
            if isinstance(parsed, dict):
                return {str(k).strip(): v for k, v in parsed.items()}
    return {qid: val for qid, val in _iter_qualifier_items(raw_qualifiers)}


def extract_postshot_trajectory_qualifiers(raw_qualifiers: Any) -> dict[str, Any]:
    """Extract post-shot trajectory flags and numeric anchors from Opta qualifiers."""
    raw = parse_raw_qualifiers(raw_qualifiers)
    flags: dict[str, bool] = {}
    numbers: dict[str, float] = {}
    context: dict[str, bool] = {}

    for qid, val in raw.items():
        if qid in POSTSHOT_TRAJECTORY_FLAGS:
            flags[POSTSHOT_TRAJECTORY_FLAGS[qid]] = _flag_truthy(val)
        elif qid in POSTSHOT_NUMERIC_QUALIFIERS:
            num = _safe_float(val)
            if num is not None:
                numbers[POSTSHOT_NUMERIC_QUALIFIERS[qid]] = num
        elif qid in CONTEXT_FLAGS:
            context[CONTEXT_FLAGS[qid]] = _flag_truthy(val)

    return {"flags": flags, "numbers": numbers, "context": context, "raw_ids": sorted(raw)}


def classify_opta_trajectory(raw_qualifiers: Any) -> dict[str, Any]:
    """Derive canonical trajectory labels from Opta F24 post-shot qualifiers."""
    parsed = extract_postshot_trajectory_qualifiers(raw_qualifiers)
    flags = parsed["flags"]
    ctx = parsed["context"]

    # Lateral swerve class (mutually exclusive priority when Opta emits multiple flags).
    swerve_flags = [
        name for name in ("swerve_left", "swerve_right", "swerve_moving") if flags.get(name)
    ]
    if len(swerve_flags) == 1:
        curve_label = swerve_flags[0]
    elif "swerve_moving" in swerve_flags or len(swerve_flags) > 1:
        curve_label = "swerve_moving"
    else:
        curve_label = "straight"

    # Vertical profile class.
    if flags.get("lob"):
        vertical_label = "lob"
    elif flags.get("dipping"):
        vertical_label = "dipping"
    elif flags.get("rising"):
        vertical_label = "rising"
    else:
        vertical_label = "flat"

    # Contact technique.
    technique = "standard"
    for name in ("overhead", "diving_header", "volley", "half_volley"):
        if flags.get(name):
            technique = name
            break

    # Body part & situation (pre-shot context for cross-tab sanity & null baseline).
    if ctx.get("header"):
        body_part = "header"
    elif ctx.get("right_foot"):
        body_part = "right_foot"
    elif ctx.get("left_foot"):
        body_part = "left_foot"
    elif ctx.get("other_body_part"):
        body_part = "other"
    else:
        body_part = None

    situation = "regular_play"
    for name in ("penalty", "free_kick", "from_corner", "set_piece", "fast_break"):
        if ctx.get(name):
            situation = name
            break

    return {
        "curve_label": curve_label,
        "vertical_label": vertical_label,
        "technique": technique,
        "is_deflected": bool(flags.get("deflected")),
        "is_blocked": bool(ctx.get("blocked")),
        "is_own_goal": bool(ctx.get("own_goal")),
        "is_penalty": bool(ctx.get("penalty")),
        "body_part": body_part,
        "situation": situation,
        "numbers": parsed["numbers"],
        "active_trajectory_flags": sorted(k for k, v in flags.items() if v),
    }


def shot_anchors_meters(
    raw_x: float | None,
    raw_y: float | None,
    raw_qualifiers: Any = None,
    *,
    raw_goalmouth_y: float | None = None,
    raw_goalmouth_z: float | None = None,
) -> dict[str, float | None]:
    """Convert Opta [0..100] shot start & end coordinates into FIFA 105x68m anchors."""
    parsed = extract_postshot_trajectory_qualifiers(raw_qualifiers) if raw_qualifiers else {"numbers": {}}
    nums = parsed["numbers"]
    gy_in = raw_goalmouth_y if raw_goalmouth_y is not None else nums.get("goalmouth_y")
    gz_in = raw_goalmouth_z if raw_goalmouth_z is not None else nums.get("goalmouth_z")
    x_m, y_m, goal_y_m, goal_z_m = normalize_opta_shot_coords(raw_x, raw_y, gy_in, gz_in)

    bx_m = by_m = None
    raw_bx, raw_by = nums.get("blocked_x"), nums.get("blocked_y")
    if (
        raw_bx is not None
        and raw_by is not None
        and not (raw_bx == 0.0 and raw_by == 0.0)
        and 0.0 <= raw_bx <= 100.0
        and 0.0 <= raw_by <= 100.0
    ):
        bx_m, by_m = (round(v, 4) for v in opta_to_meters(raw_bx, raw_by))

    end_x_m = end_y_m = None
    end_kind = None
    if goal_y_m is not None:
        end_x_m, end_y_m, end_kind = PITCH_LENGTH, goal_y_m, "goal_line"
    elif bx_m is not None and by_m is not None:
        end_x_m, end_y_m, end_kind = bx_m, by_m, "blocked"

    distance_m = None
    if x_m is not None and y_m is not None:
        tx = end_x_m if end_x_m is not None else PITCH_LENGTH
        ty = end_y_m if end_y_m is not None else PITCH_WIDTH / 2.0
        distance_m = round(math.hypot(tx - x_m, ty - y_m), 3)

    return {
        "x_m": x_m,
        "y_m": y_m,
        "goal_y_m": goal_y_m,
        "goal_z_m": goal_z_m,
        "blocked_x_m": bx_m,
        "blocked_y_m": by_m,
        "end_x_m": end_x_m,
        "end_y_m": end_y_m,
        "end_kind": end_kind,
        "distance_m": distance_m,
    }


def geometric_prior_predict(
    x_m: float | None,
    y_m: float | None,
    body_part: str | None,
    *,
    goal_y_m: float | None = None,
    situation: str | None = None,
    min_distance_m: float = 11.0,
    side_margin_m: float = 3.5,
) -> str:
    """Zero-video tabular baseline: foot + half-space Magnus prior.

    Used as the mandatory null benchmark on the Golden Set so any video model
    (VLM or ball tracking) must prove real lift beyond posture/location priors:
      - Right-footed curler (inside of foot) bends LEFT (`swerve_left`), most common
        from the left half-space (`y_m > 34 + side_margin_m`) or direct free kicks.
      - Left-footed curler (inside of foot) bends RIGHT (`swerve_right`), most common
        from the right half-space (`y_m < 34 - side_margin_m`) or direct free kicks.
    """
    if body_part not in ("right_foot", "left_foot") or x_m is None or y_m is None:
        return "straight"
    tx = PITCH_LENGTH
    ty = goal_y_m if goal_y_m is not None else PITCH_WIDTH / 2.0
    dist = math.hypot(tx - x_m, ty - y_m)
    if dist < min_distance_m:
        return "straight"
    if situation == "free_kick":
        return "swerve_left" if body_part == "right_foot" else "swerve_right"
    if body_part == "right_foot" and y_m > (PITCH_WIDTH / 2.0 + side_margin_m):
        return "swerve_left"
    if body_part == "left_foot" and y_m < (PITCH_WIDTH / 2.0 - side_margin_m):
        return "swerve_right"
    return "straight"


# ---------------------------------------------------------------------------
# Homography (Hartley-normalized DLT) & Anchored Bézier Curve Fitting
# ---------------------------------------------------------------------------

def _normalize_2d(pts: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    mean = pts.mean(axis=0)
    shifted = pts - mean
    rms = float(np.sqrt(np.mean(np.sum(shifted ** 2, axis=1))))
    scale = math.sqrt(2.0) / rms if rms > 1e-12 else 1.0
    T = np.array(
        [
            [scale, 0.0, -scale * mean[0]],
            [0.0, scale, -scale * mean[1]],
            [0.0, 0.0, 1.0],
        ],
        dtype=np.float64,
    )
    hom = np.column_stack([pts, np.ones(len(pts), dtype=np.float64)])
    norm = (T @ hom.T).T[:, :2]
    return norm, T


def compute_homography(
    src_uv: Iterable[tuple[float, float]],
    dst_xy: Iterable[tuple[float, float]],
) -> tuple[np.ndarray, float]:
    """Estimate 3x3 homography H mapping image pixels (u, v) -> pitch meters (X, Y).

    Uses Hartley-normalized Direct Linear Transform (requires >= 4 non-collinear pairs).
    Returns `(H, rmse_m)` where `rmse_m` is the reprojection error on `dst_xy` in meters.
    """
    src = np.asarray(list(src_uv), dtype=np.float64)
    dst = np.asarray(list(dst_xy), dtype=np.float64)
    if src.ndim != 2 or dst.ndim != 2 or src.shape != dst.shape or src.shape[1] != 2 or len(src) < 4:
        raise ValueError("compute_homography requires >= 4 matching (u, v) <-> (X, Y) pairs")

    src_n, T_src = _normalize_2d(src)
    dst_n, T_dst = _normalize_2d(dst)

    rows = []
    for (u, v), (x, y) in zip(src_n, dst_n):
        rows.append([-u, -v, -1.0, 0.0, 0.0, 0.0, u * x, v * x, x])
        rows.append([0.0, 0.0, 0.0, -u, -v, -1.0, u * y, v * y, y])
    A = np.asarray(rows, dtype=np.float64)
    _, _, vt = np.linalg.svd(A)
    H_norm = vt[-1].reshape(3, 3)
    H = np.linalg.inv(T_dst) @ H_norm @ T_src
    if abs(H[2, 2]) > 1e-12:
        H = H / H[2, 2]

    proj = project_points(H, src)
    rmse = float(np.sqrt(np.mean(np.sum((proj - dst) ** 2, axis=1))))
    return H, rmse


def project_points(H: np.ndarray, points_uv: Iterable[tuple[float, float]]) -> np.ndarray:
    """Project image pixel points (N, 2) through 3x3 homography H into pitch (N, 2)."""
    pts = np.asarray(list(points_uv), dtype=np.float64)
    if pts.size == 0:
        return np.empty((0, 2), dtype=np.float64)
    if pts.ndim != 2 or pts.shape[1] != 2:
        raise ValueError("points_uv must have shape (N, 2)")
    hom = np.column_stack([pts, np.ones(len(pts), dtype=np.float64)])
    mapped = (H @ hom.T).T
    w = mapped[:, 2:3]
    if np.any(np.abs(w) < 1e-12):
        raise ValueError("degenerate homography projection (w ~= 0)")
    return mapped[:, :2] / w


def bezier_control_point_from_swerve(
    start_m: tuple[float, float],
    end_m: tuple[float, float],
    swerve_signed_m: float,
) -> tuple[float, float]:
    """Compute FIFA 105x68m quadratic Bézier control point C for `<path d="M P0 Q C P1"/>`.

    With `swerve_signed_m > 0` (`swerve_left`, Opta 120), the ball bulges RIGHT of the
    straight chord (`-n_left`) by `swerve_signed_m` at t=0.5, so:
        C = midpoint - 2 * swerve_signed_m * n_left
    """
    x0, y0 = float(start_m[0]), float(start_m[1])
    x1, y1 = float(end_m[0]), float(end_m[1])
    dx, dy = x1 - x0, y1 - y0
    chord = math.hypot(dx, dy)
    mx, my = 0.5 * (x0 + x1), 0.5 * (y0 + y1)
    if chord < 1e-6:
        return (round(mx, 4), round(my, 4))
    n_left_x, n_left_y = -dy / chord, dx / chord
    bulge_left = -float(swerve_signed_m)
    cx = mx + 2.0 * bulge_left * n_left_x
    cy = my + 2.0 * bulge_left * n_left_y
    return (round(cx, 4), round(cy, 4))


@dataclass(frozen=True)
class CurveFitResult:
    curve_label: str
    swerve_signed_m: float | None
    chord_length_m: float
    bend_ratio: float | None
    control_point_m: tuple[float, float]
    confidence: float
    inlier_count: int
    total_points: int
    s_span: float
    rmse_m: float | None
    mean_speed_mps: float | None
    reject_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


def fit_shot_curve(
    start_m: tuple[float, float],
    end_m: tuple[float, float],
    observations_m: Iterable[tuple[float, float, float, float]],
    *,
    min_points: int = 5,
    min_s_span: float = 0.35,
    min_bend_m: float = 0.35,
    min_bend_ratio: float = 0.025,
    max_lateral_outlier_m: float = 6.0,
    huber_delta_m: float = 0.45,
) -> CurveFitResult:
    """Fit an anchored quadratic Bézier lateral swerve model to pitch-projected ball tracks.

    Parameters
    ----------
    start_m : (x0, y0)
        Known shot origin in FIFA 105x68m coordinates (from `core.shots` / Opta).
    end_m : (x1, y1)
        Known shot end in FIFA 105x68m coordinates (goal line `goal_crossed_y` or blocked xy).
    observations_m : iterable of (t_s, x_m, y_m, confidence)
        Pitch-projected ball positions over the flight window.
    """
    x0, y0 = float(start_m[0]), float(start_m[1])
    x1, y1 = float(end_m[0]), float(end_m[1])
    dx, dy = x1 - x0, y1 - y0
    chord = math.hypot(dx, dy)
    midpoint = (round(0.5 * (x0 + x1), 4), round(0.5 * (y0 + y1), 4))

    obs_list = list(observations_m)
    if chord < 3.0:
        return CurveFitResult(
            curve_label="unknown",
            swerve_signed_m=None,
            chord_length_m=round(chord, 4),
            bend_ratio=None,
            control_point_m=midpoint,
            confidence=0.0,
            inlier_count=0,
            total_points=len(obs_list),
            s_span=0.0,
            rmse_m=None,
            mean_speed_mps=None,
            reject_reason="chord_too_short",
        )

    ux, uy = dx / chord, dy / chord
    n_left_x, n_left_y = -uy, ux

    ts, ss, d_lefts, confs = [], [], [], []
    for t_s, ox, oy, conf in obs_list:
        if not all(math.isfinite(v) for v in (t_s, ox, oy, conf)) or conf <= 0.0:
            continue
        rx, ry = ox - x0, oy - y0
        s = (rx * ux + ry * uy) / chord
        d_left = rx * n_left_x + ry * n_left_y
        if 0.04 <= s <= 0.96 and abs(d_left) <= max_lateral_outlier_m:
            ts.append(float(t_s))
            ss.append(s)
            d_lefts.append(d_left)
            confs.append(min(1.0, float(conf)))

    n_valid = len(ss)
    if n_valid < min_points:
        return CurveFitResult(
            curve_label="unknown",
            swerve_signed_m=None,
            chord_length_m=round(chord, 4),
            bend_ratio=None,
            control_point_m=midpoint,
            confidence=0.0,
            inlier_count=n_valid,
            total_points=len(obs_list),
            s_span=round(max(ss) - min(ss), 4) if n_valid >= 2 else 0.0,
            rmse_m=None,
            mean_speed_mps=None,
            reject_reason="insufficient_inliers",
        )

    s_arr = np.asarray(ss, dtype=np.float64)
    y_arr = np.asarray(d_lefts, dtype=np.float64)
    w_base = np.asarray(confs, dtype=np.float64)
    s_span = float(s_arr.max() - s_arr.min())
    if s_span < min_s_span:
        return CurveFitResult(
            curve_label="unknown",
            swerve_signed_m=None,
            chord_length_m=round(chord, 4),
            bend_ratio=None,
            control_point_m=midpoint,
            confidence=0.0,
            inlier_count=n_valid,
            total_points=len(obs_list),
            s_span=round(s_span, 4),
            rmse_m=None,
            mean_speed_mps=None,
            reject_reason="insufficient_chord_span",
        )

    # Model: d_left(s) = bulge_left * phi(s), with phi(s) = 4 * s * (1 - s).
    # IRLS with Huber weights rejects false ball detections cleanly.
    phi = 4.0 * s_arr * (1.0 - s_arr)
    weights = w_base.copy()
    bulge_left = 0.0
    for _ in range(15):
        denom = float(np.sum(weights * phi * phi))
        if denom < 1e-12:
            break
        new_bulge = float(np.sum(weights * phi * y_arr)) / denom
        resid = np.abs(y_arr - new_bulge * phi)
        huber = np.where(resid <= huber_delta_m, 1.0, huber_delta_m / np.maximum(resid, 1e-9))
        weights = w_base * huber
        if abs(new_bulge - bulge_left) < 1e-6:
            bulge_left = new_bulge
            break
        bulge_left = new_bulge

    residuals = y_arr - bulge_left * phi
    inlier_mask = np.abs(residuals) <= max(1.2, 2.5 * huber_delta_m)
    inliers = int(np.sum(inlier_mask))
    if inliers < min_points:
        return CurveFitResult(
            curve_label="unknown",
            swerve_signed_m=None,
            chord_length_m=round(chord, 4),
            bend_ratio=None,
            control_point_m=midpoint,
            confidence=0.0,
            inlier_count=inliers,
            total_points=len(obs_list),
            s_span=round(s_span, 4),
            rmse_m=round(float(np.sqrt(np.mean(residuals ** 2))), 4),
            mean_speed_mps=None,
            reject_reason="high_residual_noise",
        )

    rmse_m = float(np.sqrt(np.average(residuals[inlier_mask] ** 2, weights=w_base[inlier_mask])))
    swerve_signed = -bulge_left
    bend_ratio = abs(swerve_signed) / chord
    ctrl = bezier_control_point_from_swerve(start_m, end_m, swerve_signed)

    # Speed estimate along chord from earliest to latest inlier.
    t_in = np.asarray(ts, dtype=np.float64)[inlier_mask]
    s_in = s_arr[inlier_mask]
    order = np.argsort(t_in)
    dt = float(t_in[order[-1]] - t_in[order[0]])
    ds = float(s_in[order[-1]] - s_in[order[0]])
    mean_speed = round((ds * chord) / dt, 2) if dt >= 0.08 and ds > 0.05 else None

    if abs(swerve_signed) >= min_bend_m and bend_ratio >= min_bend_ratio:
        curve_label = "swerve_left" if swerve_signed > 0.0 else "swerve_right"
    else:
        curve_label = "straight"

    # Confidence in [0, 1] combining coverage, inlier ratio, and noise floor.
    cov_score = min(1.0, s_span / 0.75)
    inlier_score = min(1.0, inliers / 12.0)
    noise_score = max(0.0, 1.0 - rmse_m / 1.5)
    confidence = round(cov_score * 0.4 + inlier_score * 0.3 + noise_score * 0.3, 4)

    return CurveFitResult(
        curve_label=curve_label,
        swerve_signed_m=round(swerve_signed, 4),
        chord_length_m=round(chord, 4),
        bend_ratio=round(bend_ratio, 4),
        control_point_m=ctrl,
        confidence=confidence,
        inlier_count=inliers,
        total_points=len(obs_list),
        s_span=round(s_span, 4),
        rmse_m=round(rmse_m, 4),
        mean_speed_mps=mean_speed,
        reject_reason=None,
    )


# ---------------------------------------------------------------------------
# Opta Audit & Stratified Golden Set Selection
# ---------------------------------------------------------------------------

def _empty_bucket() -> dict[str, Any]:
    return {
        "shots_total": 0,
        "shots_open_or_fk": 0,
        "own_goals_excluded": 0,
        "penalties": 0,
        "goals": 0,
        "on_target": 0,
        "with_goalmouth_coords": 0,
        "with_blocked_coords": 0,
        "curve_counts": Counter(),
        "vertical_counts": Counter(),
        "technique_counts": Counter(),
        "flag_counts": Counter(),
        "deflected": 0,
        "goal_curve_counts": Counter(),
    }


def _finalize_bucket(b: dict[str, Any]) -> dict[str, Any]:
    n = max(1, b["shots_total"])
    n_goals = max(1, b["goals"])
    return {
        "shots_total": b["shots_total"],
        "shots_open_or_fk": b["shots_open_or_fk"],
        "own_goals_excluded": b["own_goals_excluded"],
        "penalties": b["penalties"],
        "goals": b["goals"],
        "on_target": b["on_target"],
        "goalmouth_coord_rate": round(b["with_goalmouth_coords"] / n, 4),
        "blocked_coord_rate": round(b["with_blocked_coords"] / n, 4),
        "curve_counts": dict(sorted(b["curve_counts"].items())),
        "curve_rates": {k: round(v / n, 4) for k, v in sorted(b["curve_counts"].items())},
        "goal_curve_counts": dict(sorted(b["goal_curve_counts"].items())),
        "goal_curve_rates": {k: round(v / n_goals, 4) for k, v in sorted(b["goal_curve_counts"].items())},
        "vertical_counts": dict(sorted(b["vertical_counts"].items())),
        "technique_counts": dict(sorted(b["technique_counts"].items())),
        "flag_counts": dict(sorted(b["flag_counts"].items())),
        "deflected_count": b["deflected"],
        "deflected_rate": round(b["deflected"] / n, 4),
    }


def audit_shot_records(
    records: Iterable[dict[str, Any]],
    *,
    fixture_index: dict[str, dict[str, Any]] | None = None,
    collect_candidates: bool = True,
    max_candidates_per_stratum: int = 250,
    min_candidate_date: str | None = None,
) -> tuple[dict[str, Any], list[dict[str, Any]]]:
    """Audit Opta shot events (`type_id` / `type_code` in 13..16) and collect Golden Set candidates."""
    overall = _empty_bucket()
    by_comp: dict[str, dict[str, Any]] = defaultdict(_empty_bucket)
    foot_side_crosstab: dict[str, Counter] = defaultdict(Counter)
    prior_gold: list[str] = []
    prior_pred: list[str] = []
    strata_pool: dict[str, list[dict[str, Any]]] = defaultdict(list)

    fixture_index = fixture_index or {}
    for ev in records:
        tc = ev.get("type_id")
        if tc is None:
            tc = ev.get("type_code")
        try:
            tc_int = int(tc)
        except (TypeError, ValueError):
            continue
        if tc_int not in SHOT_TYPE_CODES:
            continue

        mid = str(ev.get("match_id") or "")
        fx = fixture_index.get(mid, {})
        comp = str(ev.get("competition") or fx.get("competition") or "unknown")
        raw_q = ev.get("qualifier_json")
        if raw_q is None:
            raw_q = ev.get("qualifiers")

        cls = classify_opta_trajectory(raw_q)
        if cls["is_own_goal"]:
            overall["own_goals_excluded"] += 1
            by_comp[comp]["own_goals_excluded"] += 1
            continue

        anchors = shot_anchors_meters(
            _safe_float(ev.get("x")),
            _safe_float(ev.get("y")),
            raw_q,
        )
        outcome = SHOT_OUTCOME_BY_TYPE[tc_int]
        is_goal = tc_int == 16
        is_on_target = tc_int in (15, 16) and not cls["is_blocked"]

        for bucket in (overall, by_comp[comp]):
            bucket["shots_total"] += 1
            if cls["is_penalty"]:
                bucket["penalties"] += 1
            else:
                bucket["shots_open_or_fk"] += 1
            if is_goal:
                bucket["goals"] += 1
                bucket["goal_curve_counts"][cls["curve_label"]] += 1
            if is_on_target:
                bucket["on_target"] += 1
            if anchors["goal_y_m"] is not None:
                bucket["with_goalmouth_coords"] += 1
            if anchors["blocked_x_m"] is not None:
                bucket["with_blocked_coords"] += 1
            bucket["curve_counts"][cls["curve_label"]] += 1
            bucket["vertical_counts"][cls["vertical_label"]] += 1
            bucket["technique_counts"][cls["technique"]] += 1
            if cls["is_deflected"]:
                bucket["deflected"] += 1
            for fl in cls["active_trajectory_flags"]:
                bucket["flag_counts"][fl] += 1

        # Physical Magnus sanity check & tabular prior benchmark (non-penalty shots).
        y_m = anchors["y_m"]
        x_m = anchors["x_m"]
        if not cls["is_penalty"] and y_m is not None and cls["body_part"] in ("right_foot", "left_foot"):
            if y_m > PITCH_WIDTH / 2.0 + 3.5:
                side = "left_channel"
            elif y_m < PITCH_WIDTH / 2.0 - 3.5:
                side = "right_channel"
            else:
                side = "central"
            foot_side_crosstab[f"{cls['body_part']}:{side}"][cls["curve_label"]] += 1

            if cls["curve_label"] in ("swerve_left", "swerve_right", "straight"):
                prior_gold.append(cls["curve_label"])
                prior_pred.append(
                    geometric_prior_predict(
                        x_m,
                        y_m,
                        cls["body_part"],
                        goal_y_m=anchors["goal_y_m"],
                        situation=cls["situation"],
                    )
                )

        if collect_candidates and not cls["is_penalty"] and anchors["x_m"] is not None and anchors["y_m"] is not None:
            cand_date = str(fx.get("match_date") or ev.get("match_date") or "").removesuffix("Z")
            if min_candidate_date and (not cand_date or cand_date < min_candidate_date):
                continue
            stratum = "lob" if cls["vertical_label"] == "lob" else cls["curve_label"]
            dist = anchors["distance_m"] or 0.0
            # Prefer visible highlight events: goals/on-target shots from >= 10m with goalmouth coords.
            visibility_score = (
                (4 if is_goal else 2 if tc_int == 14 else 1 if is_on_target else 0)
                + (2 if anchors["goal_y_m"] is not None else 0)
                + (2 if dist >= 14.0 else 1 if dist >= 10.0 else 0)
                + (0 if cls["is_deflected"] else 1)
            )
            pool = strata_pool[stratum]
            if len(pool) < max_candidates_per_stratum or visibility_score >= 6:
                pool.append(
                    {
                        "event_id": str(ev.get("event_id") or ""),
                        "match_id": mid,
                        "competition": comp,
                        "season": fx.get("season") or ev.get("season"),
                        "match_date": fx.get("match_date") or ev.get("match_date"),
                        "home_team": fx.get("home_team"),
                        "away_team": fx.get("away_team"),
                        "home_score": fx.get("home_score"),
                        "away_score": fx.get("away_score"),
                        "team_id": str(ev.get("team_id") or ""),
                        "player_id": str(ev.get("player_id") or ""),
                        "player_name": ev.get("player_name"),
                        "period_id": ev.get("period_id") if ev.get("period_id") is not None else ev.get("period_code"),
                        "minute": ev.get("minute"),
                        "second": ev.get("second"),
                        "outcome": outcome,
                        "body_part": cls["body_part"],
                        "situation": cls["situation"],
                        "opta_curve_label": cls["curve_label"],
                        "opta_vertical_label": cls["vertical_label"],
                        "opta_technique": cls["technique"],
                        "is_deflected": cls["is_deflected"],
                        "opta_flags": cls["active_trajectory_flags"],
                        "anchors_m": anchors,
                        "prior_curve_pred": geometric_prior_predict(
                            x_m,
                            y_m,
                            cls["body_part"],
                            goal_y_m=anchors["goal_y_m"],
                            situation=cls["situation"],
                        ),
                        "visibility_score": visibility_score,
                    }
                )
                if len(pool) > max_candidates_per_stratum * 2:
                    pool.sort(key=lambda r: (-r["visibility_score"], r["match_id"], r["event_id"]))
                    del pool[max_candidates_per_stratum:]

    candidates = [item for pool in strata_pool.values() for item in pool]
    report = {
        "overall": _finalize_bucket(overall),
        "by_competition": {c: _finalize_bucket(b) for c, b in sorted(by_comp.items())},
        "magnus_sanity_crosstab": {
            k: dict(sorted(v.items())) for k, v in sorted(foot_side_crosstab.items())
        },
        "geometric_prior_benchmark": (
            evaluate_predictions(
                prior_gold,
                prior_pred,
                classes=("swerve_left", "swerve_right", "straight"),
            )
            if prior_gold
            else None
        ),
    }
    return report, candidates


def select_golden_set(
    candidates: Iterable[dict[str, Any]],
    *,
    target_size: int = 40,
    seed: int = 20261217,
    max_per_match: int = 2,
    min_date: str | None = None,
) -> list[dict[str, Any]]:
    """Deterministically build a balanced 30-50 shot Golden Set for video POC evaluation."""
    if target_size <= 0:
        return []
    by_stratum: dict[str, list[dict[str, Any]]] = defaultdict(list)
    for item in candidates:
        mdate = str(item.get("match_date") or "").removesuffix("Z")
        if min_date and (not mdate or mdate < min_date):
            continue
        stratum = "lob" if item.get("opta_vertical_label") == "lob" else item.get("opta_curve_label", "straight")
        by_stratum[stratum].append(item)

    rng = random.Random(seed)
    for pool in by_stratum.values():
        # Rank by highlight visibility + fixture metadata presence, then deterministic shuffle.
        pool.sort(
            key=lambda r: (
                -int(bool(r.get("home_team") and r.get("away_team"))),
                -int(r.get("visibility_score", 0)),
                rng.random(),
                str(r.get("match_id", "")),
                str(r.get("event_id", "")),
            )
        )

    # Target mix: ~30% swerve_left, ~30% swerve_right, ~25% straight, ~10% lob, ~5% swerve_moving.
    weights = [
        ("swerve_left", 0.30),
        ("swerve_right", 0.30),
        ("straight", 0.25),
        ("lob", 0.10),
        ("swerve_moving", 0.05),
    ]
    quotas = {name: max(1, int(round(target_size * w))) for name, w in weights if by_stratum.get(name)}
    selected: list[dict[str, Any]] = []
    seen_ids: set[tuple[str, str]] = set()
    per_match: Counter = Counter()

    def _try_take(stratum: str, limit: int) -> None:
        taken = 0
        for item in by_stratum.get(stratum, []):
            if len(selected) >= target_size or taken >= limit:
                break
            key = (str(item.get("match_id", "")), str(item.get("event_id", "")))
            mid = key[0]
            if key in seen_ids or (mid and per_match[mid] >= max_per_match):
                continue
            seen_ids.add(key)
            if mid:
                per_match[mid] += 1
            selected.append(item)
            taken += 1

    for stratum, q in quotas.items():
        _try_take(stratum, q)

    # Backfill remaining slots round-robin across available strata if any class was scarce.
    if len(selected) < target_size:
        for stratum in ("swerve_left", "swerve_right", "straight", "lob", "swerve_moving"):
            _try_take(stratum, target_size - len(selected))

    # Assign stable sequential shot_uid for video clip annotation / comparison.
    out = []
    for idx, item in enumerate(selected[:target_size], start=1):
        row = dict(item)
        row["golden_id"] = f"gs_{idx:03d}"
        out.append(row)
    return out


def iter_feed_volume_events(feed_root: Path) -> tuple[dict[str, dict[str, Any]], Iterable[dict[str, Any]]]:
    """Read fixtures and cached gzipped Opta event packets from Modal's `vega-sport-feed` volume."""
    current = feed_root / "current.json"
    if not current.is_file():
        raise FileNotFoundError(f"Missing feed state file: {current}")
    state = json.loads(current.read_text())
    fixtures = {str(k): v for k, v in state.get("fixtures", {}).items()}
    event_keys = state.get("events", {})

    def _gen():
        for mid, digest in sorted(event_keys.items()):
            gz_path = feed_root / f"{digest}.gz"
            if not gz_path.is_file():
                continue
            events = json.loads(gzip.decompress(gz_path.read_bytes()))
            for ev in events:
                if "match_id" not in ev:
                    ev["match_id"] = mid
                yield ev

    return fixtures, _gen()


def iter_parquet_dir_events(parquet_dir: Path) -> tuple[dict[str, dict[str, Any]], Iterable[dict[str, Any]]]:
    """Stream Opta fixtures & `events_*.parquet` shot events from a local or downloaded directory."""
    import pyarrow.dataset as ds

    fixtures: dict[str, dict[str, Any]] = {}
    fx_path = parquet_dir / "opta_fixtures.parquet"
    if fx_path.is_file():
        fx_cols = [
            "match_id",
            "match_date",
            "match_status",
            "competition",
            "season",
            "home_team",
            "away_team",
            "home_score",
            "away_score",
        ]
        dataset = ds.dataset(fx_path, format="parquet")
        present = [c for c in fx_cols if c in dataset.schema.names]
        for batch in dataset.to_batches(columns=present, batch_size=32768):
            for r in batch.to_pylist():
                mid = str(r.get("match_id") or "")
                if mid:
                    fixtures[mid] = r

    event_files = sorted(parquet_dir.glob("events_*.parquet"))
    if not event_files:
        single = parquet_dir / "opta_events.parquet"
        if single.is_file():
            event_files = [single]

    def _gen():
        want_cols = [
            "event_id",
            "match_id",
            "team_id",
            "player_id",
            "player_name",
            "season",
            "type_id",
            "period_id",
            "minute",
            "second",
            "x",
            "y",
            "qualifier_json",
            "qualifiers",
        ]
        for path in event_files:
            comp_guess = path.stem.removeprefix("events_") if path.stem.startswith("events_") else None
            dataset = ds.dataset(path, format="parquet")
            names = set(dataset.schema.names)
            cols = [c for c in want_cols if c in names]
            filt = ds.field("type_id").isin(list(SHOT_TYPE_CODES)) if "type_id" in names else None
            for batch in dataset.to_batches(columns=cols, filter=filt, batch_size=32768):
                for row in batch.to_pylist():
                    if comp_guess and "competition" not in row:
                        row["competition"] = comp_guess
                    yield row

    return fixtures, _gen()


# ---------------------------------------------------------------------------
# Evaluation Metrics & VLM Prompt / Response Contract
# ---------------------------------------------------------------------------

def evaluate_predictions(
    gold: Iterable[str],
    pred: Iterable[str],
    *,
    classes: tuple[str, ...] = ("swerve_left", "swerve_right", "straight"),
    unknown_label: str = "unknown",
) -> dict[str, Any]:
    """Evaluate trajectory classifier predictions against ground truth (Opta or human)."""
    gold_list = list(gold)
    pred_list = list(pred)
    if len(gold_list) != len(pred_list):
        raise ValueError("gold and pred must have equal length")
    total = len(gold_list)
    if total == 0:
        return {"total": 0, "covered": 0, "coverage": 0.0, "accuracy": 0.0, "macro_f1": 0.0, "cohen_kappa": 0.0}

    covered_pairs = [(g, p) for g, p in zip(gold_list, pred_list) if p != unknown_label and g in classes]
    eligible = sum(1 for g in gold_list if g in classes)
    covered = len(covered_pairs)
    coverage = covered / eligible if eligible else 0.0

    confusion: dict[str, dict[str, int]] = {c: {c2: 0 for c2 in classes} for c in classes}
    for g, p in covered_pairs:
        if p in confusion[g]:
            confusion[g][p] += 1

    per_class: dict[str, dict[str, float | int]] = {}
    f1s: list[float] = []
    weighted_f1_num = 0.0
    correct = 0
    for c in classes:
        tp = confusion[c][c]
        correct += tp
        fp = sum(confusion[other][c] for other in classes if other != c)
        fn = sum(confusion[c][other] for other in classes if other != c)
        support = tp + fn
        prec = tp / (tp + fp) if (tp + fp) else 0.0
        rec = tp / (tp + fn) if (tp + fn) else 0.0
        f1 = (2.0 * prec * rec / (prec + rec)) if (prec + rec) else 0.0
        per_class[c] = {
            "support": support,
            "precision": round(prec, 4),
            "recall": round(rec, 4),
            "f1": round(f1, 4),
        }
        if support > 0:
            f1s.append(f1)
            weighted_f1_num += f1 * support

    acc = correct / covered if covered else 0.0
    macro_f1 = sum(f1s) / len(f1s) if f1s else 0.0
    weighted_f1 = weighted_f1_num / covered if covered else 0.0

    # Cohen's kappa on covered samples.
    pe = 0.0
    if covered > 0:
        for c in classes:
            row_sum = sum(confusion[c].values())
            col_sum = sum(confusion[r][c] for r in classes)
            pe += (row_sum / covered) * (col_sum / covered)
    kappa = (acc - pe) / (1.0 - pe) if (1.0 - pe) > 1e-12 else 0.0

    return {
        "total": total,
        "eligible": eligible,
        "covered": covered,
        "coverage": round(coverage, 4),
        "accuracy": round(acc, 4),
        "macro_f1": round(macro_f1, 4),
        "weighted_f1": round(weighted_f1, 4),
        "cohen_kappa": round(kappa, 4),
        "per_class": per_class,
        "confusion_matrix": confusion,
    }


def build_vlm_prompt(shot_meta: dict[str, Any]) -> str:
    """Build a strict, leakage-free VLM prompt for classifying shot flight from extracted frames."""
    minute = shot_meta.get("minute")
    body = shot_meta.get("body_part") or "unknown"
    situation = shot_meta.get("situation") or "regular_play"
    return (
        "You are a football biomechanics analyst inspecting chronological frames of ONE football shot "
        "(ordered left-to-right, top-to-bottom from ball contact through flight to the goal/save).\n"
        f"Context: minute={minute}, body_part={body}, situation={situation}.\n"
        "Judge ONLY from the visible ball trajectory in the frames (do NOT guess solely from the kicker's foot).\n"
        "From the ATTACKER'S perspective facing the goal:\n"
        "- swerve_left: ball bends clearly to the attacker's LEFT in flight (typical right-foot inside curler).\n"
        "- swerve_right: ball bends clearly to the attacker's RIGHT in flight (typical left-foot inside curler).\n"
        "- swerve_moving: knuckleball / wobbling multi-directional flight.\n"
        "- straight: driven / flat / no noticeable lateral curve.\n"
        "- unknown: ball flight is not clearly visible in these frames.\n"
        "Return ONLY valid JSON with keys:\n"
        '{"curve_label": "swerve_left|swerve_right|swerve_moving|straight|unknown", '
        '"vertical_label": "lob|dipping|rising|flat|unknown", '
        '"camera_view": "broadcast_wide|behind_goal|behind_shooter|closeup|unknown", '
        '"confidence": 0.0, "evidence": "short visual reason"}'
    )


_JSON_OBJ_RE = re.compile(r"\{.*\}", re.DOTALL)
_ALLOWED_CURVE = frozenset(CURVE_CLASSES) | {"unknown"}
_ALLOWED_VERTICAL = frozenset(VERTICAL_CLASSES) | {"unknown"}


def parse_vlm_response(raw_text: str) -> dict[str, Any]:
    """Parse and validate a VLM JSON response defensively."""
    match = _JSON_OBJ_RE.search(raw_text or "")
    if not match:
        return {"curve_label": "unknown", "vertical_label": "unknown", "camera_view": "unknown", "confidence": 0.0, "evidence": "unparseable"}
    try:
        obj = json.loads(match.group(0))
    except json.JSONDecodeError:
        return {"curve_label": "unknown", "vertical_label": "unknown", "camera_view": "unknown", "confidence": 0.0, "evidence": "invalid_json"}
    if not isinstance(obj, dict):
        return {"curve_label": "unknown", "vertical_label": "unknown", "camera_view": "unknown", "confidence": 0.0, "evidence": "non_dict"}

    curve = str(obj.get("curve_label") or "unknown").strip().lower()
    vertical = str(obj.get("vertical_label") or "unknown").strip().lower()
    conf = _safe_float(obj.get("confidence"))
    return {
        "curve_label": curve if curve in _ALLOWED_CURVE else "unknown",
        "vertical_label": vertical if vertical in _ALLOWED_VERTICAL else "unknown",
        "camera_view": str(obj.get("camera_view") or "unknown").strip().lower()[:32],
        "confidence": round(max(0.0, min(1.0, conf if conf is not None else 0.0)), 4),
        "evidence": str(obj.get("evidence") or "").strip()[:240],
    }
