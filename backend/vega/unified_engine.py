"""Pieces shared by Score Agonetic v11 (level.py), Ballon d'Or v3 (award.py) and the evaluation tools:
the 9 positions and their block weights, the time window, the award's stakes, the softcap, the keepers'
defaults, the club prior and the covariance-normalised blend.

Specifications: docs/calculs/08-modeles-agonetic/01-score-agonetic.md and 02-ballon-dor.md.
"""

from __future__ import annotations

from math import cos, pi, sqrt, tanh
import re

import numpy as np

from .elo_v2 import league_translation  # noqa: F401 — re-exported for unified engine callers

# ---------------------------------------------------------------------------
# 1. Unified 9 Positions & Block Weight Grid (01 §3.B–C, 02 §2.E)
# ---------------------------------------------------------------------------

CENTRE_FORWARD = "centre_forward"
ATTACKING_MIDFIELDER = "attacking_midfielder"
WINGER = "winger"
WIDE_MIDFIELDER = "wide_midfielder"
CENTRAL_MIDFIELDER = "central_midfielder"
DEFENSIVE_MIDFIELDER = "defensive_midfielder"
FULL_BACK = "full_back"
CENTRE_BACK = "centre_back"
GOALKEEPER = "goalkeeper"

OUTFIELD_9 = (
    CENTRE_FORWARD,
    ATTACKING_MIDFIELDER,
    WINGER,
    WIDE_MIDFIELDER,
    CENTRAL_MIDFIELDER,
    DEFENSIVE_MIDFIELDER,
    FULL_BACK,
    CENTRE_BACK,
)
POSITIONS_9 = OUTFIELD_9 + (GOALKEEPER,)

ROLE_BLOCK_WEIGHTS: dict[str, dict[str, float]] = {
    CENTRE_FORWARD:       {"ledger": 0.80, "progression": 0.10, "defence": 0.05,  "retention": 0.05},
    WINGER:               {"ledger": 0.80, "progression": 0.10, "defence": 0.05,  "retention": 0.05},
    ATTACKING_MIDFIELDER: {"ledger": 0.55, "progression": 0.25, "defence": 0.10,  "retention": 0.10},
    WIDE_MIDFIELDER:      {"ledger": 0.55, "progression": 0.20, "defence": 0.125, "retention": 0.125},
    FULL_BACK:            {"ledger": 0.35, "progression": 0.30, "defence": 0.25,  "retention": 0.10},
    CENTRAL_MIDFIELDER:   {"ledger": 0.35, "progression": 0.25, "defence": 0.20,  "retention": 0.20},
    DEFENSIVE_MIDFIELDER: {"ledger": 0.20, "progression": 0.20, "defence": 0.40,  "retention": 0.20},
    CENTRE_BACK:          {"ledger": 0.10, "progression": 0.15, "defence": 0.55,  "retention": 0.20},
    GOALKEEPER:           {"ledger": 0.60, "distribution": 0.20, "aerial": 0.10,  "depth": 0.10},
}


# ---------------------------------------------------------------------------
# 2. Continuous Temporal Window (H = 240 d, cosine taper 545-730 d) (01 §1)
# ---------------------------------------------------------------------------

HALF_LIFE_DAYS = 240.0
TAPER_START_DAYS = 545.0
TAPER_END_DAYS = 730.0


def time_weight(age_days: float) -> float:
    """Smooth 24-month exponential decay with C1 cosine taper on (545, 730) days (01 §1)."""
    d = max(0.0, float(age_days))
    if d >= TAPER_END_DAYS:
        return 0.0
    base = 2.0 ** (-d / HALF_LIFE_DAYS)
    if d <= TAPER_START_DAYS:
        return base
    taper = 0.5 * (1.0 + cos(pi * (d - TAPER_START_DAYS) / (TAPER_END_DAYS - TAPER_START_DAYS)))
    return base * taper


# ---------------------------------------------------------------------------
# 3. Match Stakes Table (Ballon d'Or) & KO Playoff Parsing
# ---------------------------------------------------------------------------

AWARD_STAKES: dict[str, dict[str, float]] = {
    "world_cup":            {"round_of_32": 1.15, "round_of_16": 1.40, "quarter_final": 1.75, "semi_final": 2.15, "final": 2.75},
    "champions_league":     {"round_of_32": 1.15, "round_of_16": 1.35, "quarter_final": 1.65, "semi_final": 2.00, "final": 2.50},
    "euro":                 {"round_of_16": 1.25, "quarter_final": 1.55, "semi_final": 1.85, "final": 2.30},
    "copa_america":         {"round_of_16": 1.25, "quarter_final": 1.55, "semi_final": 1.85, "final": 2.30},
    "europa_league":        {"round_of_32": 1.05, "round_of_16": 1.10, "quarter_final": 1.25, "semi_final": 1.45, "final": 1.75},
    "copa_libertadores":    {"round_of_32": 1.05, "round_of_16": 1.10, "quarter_final": 1.25, "semi_final": 1.45, "final": 1.75},
    "club_world_cup":       {"round_of_32": 1.05, "round_of_16": 1.10, "quarter_final": 1.25, "semi_final": 1.45, "final": 1.75},
    "conference_league":    {"round_of_16": 1.05, "quarter_final": 1.10, "semi_final": 1.25, "final": 1.45},
    "nations_league":       {"round_of_16": 1.05, "quarter_final": 1.10, "semi_final": 1.25, "final": 1.45},
    "afcon":                {"round_of_16": 1.05, "quarter_final": 1.10, "semi_final": 1.25, "final": 1.45},
    "asian_cup":            {"round_of_16": 1.05, "quarter_final": 1.10, "semi_final": 1.25, "final": 1.45},
    "gold_cup":             {"round_of_16": 1.05, "quarter_final": 1.10, "semi_final": 1.25, "final": 1.45},
    "national_cup":         {"semi_final": 1.05, "final": 1.15},
}

_QUAL_RE = re.compile(r"qualif|prelim|group|league\s+phase|3rd\s+place|third\s+place|petite\s+finale", re.I)
_FINAL_RE = re.compile(r"(?:^|[^a-z])final(?:e)?(?:$|[^a-z])", re.I)
_SEMI_RE = re.compile(r"semi|demi|1/2", re.I)
_QUARTER_RE = re.compile(r"quarter|quart|1/4", re.I)
_R16_RE = re.compile(r"round\s+of\s+16|last\s+16|huiti[eè]me|1/8", re.I)
_R32_RE = re.compile(r"round\s+of\s+32|last\s+32|seizi[eè]me|1/16|knockout\s+round\s+play[- ]?offs?|barrages?\s+ko", re.I)


def stake_round_key(stage: str | None, round_name: str | None) -> str | None:
    """Map `(stage, round_name)` to canonical KO stake tier, recognizing KO round play-offs as `round_of_32`
    while strictly excluding preliminary qualifying rounds and 3rd-place matches (01 §2.B, 02 §2.A)."""
    st = (stage or "").strip().lower()
    nm = (round_name or "").strip()
    if st in ("qualifying", "group", "regular") or (nm and _QUAL_RE.search(nm)):
        return None
    if st in ("final", "semi_final", "quarter_final", "round_of_16", "round_of_32"):
        return st
    if nm:
        if _SEMI_RE.search(nm):
            return "semi_final"
        if _QUARTER_RE.search(nm):
            return "quarter_final"
        if _R16_RE.search(nm):
            return "round_of_16"
        if _R32_RE.search(nm):
            return "round_of_32"
        if _FINAL_RE.search(nm):
            return "final"
    if st in ("playoff", "playoffs", "knockout_playoff"):
        return "round_of_32"
    return None


def award_match_stake(family: str | None, stage: str | None, round_name: str | None) -> float:
    """Full Ballon d'Or KO stake multiplier a_m (02 §2.A)."""
    if not family or family not in AWARD_STAKES:
        return 1.0
    rk = stake_round_key(stage, round_name)
    return AWARD_STAKES[family].get(rk, 1.0) if rk else 1.0


# ---------------------------------------------------------------------------
# 4. Symmetric C1-Smooth Softcap (01 §3.B)
# ---------------------------------------------------------------------------

SOFTCAP_THRESHOLD = 2.5
SOFTCAP_LIMIT = 4.0


def softcap(x: float, *, t: float = SOFTCAP_THRESHOLD, limit: float = SOFTCAP_LIMIT) -> float:
    """Symmetric C1-smooth tail compression: 1:1 on [-t, +t], smooth tanh approach to +-limit beyond."""
    val = float(x)
    ax = abs(val)
    if ax <= t:
        return val
    span = limit - t
    comp = t + span * tanh((ax - t) / span)
    return comp if val >= 0.0 else -comp


# ---------------------------------------------------------------------------
# 5. Goalkeeper Defaults & Club Prior (01 §3.A, §4.2)
# ---------------------------------------------------------------------------

GK_DEFAULT_V90_REF = 0.56
GK_DEFAULT_V0 = 55.0


def club_prior_v11(
    league_c: float,
    dom_c: float,
    league_elo: float,
    club_minute_share: float = 1.0,
    *,
    psi: float = 5.0,
) -> float:
    """Score Agonetic v11 light club context prior (PSI = 5.0, league-gated positive dominance 0.25..0.85) (01 §4.2)."""
    if dom_c > 0.0:
        frac = max(0.0, min(1.0, (float(league_elo) - 1400.0) / 300.0))
        w_dom = 0.25 + 0.60 * frac
    else:
        w_dom = 0.85
    return float(club_minute_share) * float(psi) * (float(league_c) + w_dom * float(dom_c))


# ---------------------------------------------------------------------------
# 6. Lot 5 Quantitative Upgrades (PAdj Defence, Covariance Parity, EB GK v0, Transfer FE)
# ---------------------------------------------------------------------------


def possession_adjusted_defence(
    count: float,
    team_possession: float | None,
    *,
    beta: float = 0.60,
    ref_possession: float = 0.50,
    min_poss: float = 0.25,
    max_poss: float = 0.78,
) -> float:
    """Possession-adjusted defensive action count (PAdj): corrects opportunity bias against
    CB/DM in dominant high-possession teams without exploding at extreme possession shares.

      count_adj = count * ((1 - ref_possession) / (1 - clip(team_possession, min_poss, max_poss))) ** beta
    """
    val = float(count)
    if team_possession is None:
        return val
    p = max(float(min_poss), min(float(max_poss), float(team_possession)))
    ratio = (1.0 - float(ref_possession)) / max(1e-6, 1.0 - p)
    return val * (ratio ** float(beta))


def covariance_normalized_blend(
    block_z,
    weights,
    cov_matrix=None,
) -> float:
    """Combine standardized block scores with exact inter-block variance normalization:
      score = (w^T z) / sqrt(w^T Sigma w)
    Eliminates variance inflation on correlated hybrid roles (AM/W/FB) vs orthogonal roles (CB).
    Falls back cleanly to Euclidean weight norm sqrt(sum w_i^2) when cov_matrix is None or non-PSD.
    """
    z = np.asarray(block_z, dtype=float)
    w = np.asarray(weights, dtype=float)
    if z.shape != w.shape or z.size == 0:
        return 0.0
    num = float(np.dot(w, z))
    denom_sq = float(np.dot(w, w))
    if cov_matrix is not None:
        sigma = np.asarray(cov_matrix, dtype=float)
        if sigma.shape == (w.size, w.size):
            quad = float(w @ sigma @ w)
            if quad > 1e-12:
                denom_sq = quad
    return num / sqrt(max(1e-12, denom_sq))


def estimate_gk_eb_v0(
    gk_observations,
    *,
    min_v0: float = 20.0,
    max_v0: float = 120.0,
    default_v0: float = GK_DEFAULT_V0,
) -> dict[str, float]:
    """Empirical Bayes (DerSimonian-Laird moment) estimator for the goalkeeper Fisher prior v_0.

    `gk_observations`: iterable of `(goals_prevented_sum, fisher_variance_sum)` where under the
    two-level model `gp_i | theta_i ~ N(V_i * theta_i, V_i)` and `theta_i ~ N(mu, tau^2)`,
    the Bayes-optimal shrinkage prior is `v_0 = 1 / tau^2`.
    """
    valid = [(float(gp), float(v)) for gp, v in gk_observations if v is not None and float(v) > 0.5]
    k = len(valid)
    if k < 5:
        return {"v0": float(default_v0), "tau_sq": 1.0 / float(default_v0), "n": float(k), "fallback": 1.0}
    thetas = np.asarray([gp / v for gp, v in valid], dtype=float)
    ws = np.asarray([v for _, v in valid], dtype=float)
    w_sum = float(np.sum(ws))
    w_sq_sum = float(np.sum(ws * ws))
    mu_hat = float(np.dot(ws, thetas)) / w_sum
    q_stat = float(np.dot(ws, (thetas - mu_hat) ** 2))
    c_denom = w_sum - (w_sq_sum / w_sum)
    if c_denom <= 1e-9:
        return {"v0": float(default_v0), "tau_sq": 1.0 / float(default_v0), "n": float(k), "fallback": 1.0}
    # Expected Q under tau^2 = 0 is (k - 1) because Var(theta_i | true) = 1 / V_i => w_i * Var = 1
    tau_sq = max(1e-6, (q_stat - (k - 1)) / c_denom)
    v0_raw = 1.0 / tau_sq
    v0_clamped = max(float(min_v0), min(float(max_v0), v0_raw))
    return {"v0": float(v0_clamped), "v0_raw": float(v0_raw), "tau_sq": float(tau_sq), "n": float(k), "fallback": 0.0}


def estimate_transfer_psi_tau(movers) -> dict[str, float]:
    """Within-player fixed-effects OLS on inter-club/inter-league transfers:
      delta_y = alpha + beta_league * delta_league_c + beta_dom * delta_dom_c + eps
    Identifies league-difficulty attenuation and club-context spillover free of player-selection bias.
    """
    rows = [
        (float(m["delta_y"]), float(m["delta_league_c"]), float(m["delta_dom_c"]))
        for m in movers
        if m.get("delta_y") is not None and m.get("delta_league_c") is not None and m.get("delta_dom_c") is not None
    ]
    n = len(rows)
    if n < 5:
        return {"n": n, "intercept": 0.0, "beta_league": 0.0, "beta_dom": 0.0, "se_league": 0.0, "se_dom": 0.0, "r2": 0.0}
    y = np.asarray([r[0] for r in rows], dtype=float)
    X = np.asarray([[1.0, r[1], r[2]] for r in rows], dtype=float)
    xtx = X.T @ X
    reg = np.diag([1e-9, 1e-9, 1e-9])
    xtx_inv = np.linalg.inv(xtx + reg)
    coef = xtx_inv @ (X.T @ y)
    resid = y - X @ coef
    dof = max(1, n - 3)
    s2 = float(np.dot(resid, resid)) / dof
    cov = s2 * xtx_inv
    ss_tot = float(np.sum((y - float(np.mean(y))) ** 2))
    r2 = 1.0 - float(np.dot(resid, resid)) / ss_tot if ss_tot > 1e-12 else 0.0
    return {
        "n": n,
        "intercept": float(coef[0]),
        "beta_league": float(coef[1]),
        "beta_dom": float(coef[2]),
        "se_league": float(sqrt(max(0.0, cov[1, 1]))),
        "se_dom": float(sqrt(max(0.0, cov[2, 2]))),
        "r2": float(r2),
    }
