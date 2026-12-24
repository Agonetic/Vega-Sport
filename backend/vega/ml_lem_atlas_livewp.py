"""Offline Tactical Atlas comparables and Agonetic-LEM 5.1 LiveWP v2.1 replay.

All three LiveWP arms score supplied checkpoint features. The release's
"primary" arm is the reference for replay, never a live-serving permission.
"""

from __future__ import annotations

from datetime import datetime, timezone
import hashlib
from itertools import groupby
import json
import math
from pathlib import Path
from time import monotonic
from typing import Any, Mapping, Sequence
from uuid import UUID

import numpy as np

from . import ml_registry

LIVEWP_SCHEMA_VERSION = "5.1"
LIVEWP_ARM_DIMS: dict[str, int] = {"1": 27, "4": 43, "5": 52}


class LiveWpContractError(ValueError):
    """Raised when a LiveWP v2.1 serving artifact or checkpoint violates contract invariants."""


# A and B use occupancy, choice, state probabilities and execution, in
# verify51.py order (16 + 8 + 16 + 16). They have different coordinate bases.
# Each club PCA panel is its own 2-D space. Never compare the two projections.
_ATLAS_DIMS = {"A": 56, "B": 56, "embedding_1024": 1024, "club_pca": 2}
_ATLAS_BLOCK = 128
_ATLAS_BATCH = 1024


def combine_lem_embedding(seed42: Sequence[float], seed137: Sequence[float]) -> np.ndarray:
    """Reproduce v3.1's two per-seed norms, concatenation and float32 export."""
    seeds = np.asarray([seed42, seed137], dtype=np.float64)
    if seeds.shape != (2, 512) or not np.isfinite(seeds).all():
        raise ValueError("Expected two finite 512-D player embeddings")
    seeds /= np.maximum(1e-12, np.linalg.norm(seeds, axis=1, keepdims=True))
    vector = seeds.reshape(1024)
    return (vector / max(1e-12, np.linalg.norm(vector, axis=0))).astype(np.float32)


def _dev2_comparable(item):
    """Top-five domestic non-warm actions, excluding UCL. Primary league alone is insufficient."""
    n = item.get("n_actions")
    if not isinstance(n, (int, np.integer)) or n < 0:
        raise ValueError("Missing or invalid dev2 action count")
    if "top5_dom_actions" in item:
        count = item["top5_dom_actions"]
        if not isinstance(count, (int, np.integer)) or not 0 <= count <= n:
            raise ValueError("Invalid domestic action count")
        domestic = count >= 250 and count >= 0.5 * n
    elif isinstance(item.get("is_top5_dom"), (bool, np.bool_)):
        domestic = item["is_top5_dom"]
    elif "mean_top5_cos_sim" in item:
        # The frozen v3.1 Parquet omits p_t5_cnt and exports this value only
        # for members of t5_400_rows. Never use its magnitude in scoring.
        marker = item["mean_top5_cos_sim"]
        domestic = marker is not None and math.isfinite(marker)
    else:
        raise ValueError("Missing v3.1 domestic cohort membership")
    return n >= 400 and domestic


def _atlas_pool(items, family, kind, same_role_only):
    neural = family == "embedding_1024"
    if family not in _ATLAS_DIMS or kind not in ("player", "club_role", "club"):
        raise ValueError("Unknown Atlas family or entity kind")
    if (family == "club_pca") != (kind == "club") or (neural and kind != "player"):
        raise ValueError("Incompatible Atlas family and entity kind")

    # Sort once by canonical ID, including excluded rows. Duplicate detection
    # requires no second ID set. Stable grouping preserves this order for ties.
    ordered = sorted(items, key=lambda x: int(x["entity_id"]))
    dim = _ATLAS_DIMS[family]
    rows = []
    previous = None
    for item in ordered:
        eid = int(item["entity_id"])
        if eid == previous or not 0 < eid <= 2147483647:
            raise ValueError(f"Duplicate or invalid canonical entity_id={eid}")
        previous = eid
        if item.get("family") != family or item.get("entity_type", kind) != kind:
            raise ValueError(f"Mixed or missing representation family or kind for entity_id={eid}")
        role = item.get("role_group")
        if neural and not role:
            role = item.get("role7") or item.get("pos4")
        if not isinstance(role, str) or not role.strip():
            raise ValueError(f"Missing role_group for entity_id={eid}")
        role = role.strip()
        raw = item.get("vector", item.get("emb_unit_1024") if neural else None)
        vec = np.asarray(raw, dtype=np.float64)
        if vec.shape != (dim,) or not np.isfinite(vec).all():
            raise ValueError(f"Expected a finite {dim}-D {family} vector for entity_id={eid}")
        if neural:
            if not _dev2_comparable(item):
                continue
            # Analysis 3 uses all positions. Role standardization and the GK
            # exclusions in the published outfield quantiles occur AFTER search.
            cohort = "dev2"
        else:
            if kind == "club" and (role not in ("attack", "defense") or (rows and role != rows[0][2])):
                raise ValueError("Expected one club PCA panel")
            cohort = role if same_role_only else role.casefold() in ("gk", "keeper", "goalkeeper")
            if np.linalg.norm(vec) <= 1e-12:
                continue
        coverage = str(item.get("coverage_tier") or item.get("coverage_status") or "standard").strip()
        if not coverage:
            raise ValueError(f"Empty coverage tier for entity_id={eid}")
        # Retain only the original reference. Holding every upcast ndarray
        # here would duplicate the full float64 matrix for float32 exports.
        rows.append((cohort, eid, role, coverage, raw))

    rows.sort(key=lambda r: r[0])
    matrix = np.empty((len(rows), dim), dtype=np.float64)
    for i, row in enumerate(rows):
        matrix[i] = row[-1]
    # np.linalg.norm(axis=1) can allocate another copy of its entire input.
    for start in range(0, len(rows), _ATLAS_BLOCK):
        part = matrix[start : start + _ATLAS_BLOCK]
        norms = np.linalg.norm(part, axis=1, keepdims=True)
        if not np.isfinite(norms).all():
            raise ValueError("Non-finite Atlas norm")
        # v3.1 keeps zero rows. The floor is a divisor, not an exclusion rule.
        part /= np.maximum(1e-12, norms)
    return rows, matrix


def _top_indices(scores, k):
    """Choose the lowest IDs at the partition boundary, then order just the retained K."""
    threshold = np.partition(scores, len(scores) - k)[-k]
    better = np.flatnonzero(scores > threshold)
    tied = np.flatnonzero(scores == threshold)[: k - len(better)]
    indices = np.concatenate((better, tied))
    return indices[np.argsort(-scores[indices], kind="stable")]


def _neighbors(items, family, kind, top_k, same_role_only):
    if top_k is None:
        top_k = 5 if family == "embedding_1024" else 10
    if type(top_k) is not int or not 1 <= top_k <= 32767:
        raise ValueError("top_k must fit a positive smallint rank")
    rows, matrix = _atlas_pool(items, family, kind, same_role_only)
    # One reusable block, even while the consumer is writing the previous
    # batch. Cohort slices are views, so no dense reference copy is needed.
    scratch = np.empty((min(_ATLAS_BLOCK, len(rows)), len(rows)), dtype=np.float64)
    offset = 0
    for _, group in groupby(rows, key=lambda row: row[0]):
        members = list(group)
        n = len(members)
        ref = matrix[offset : offset + n]
        offset += n
        k = min(top_k, n - 1)
        for start in range(0, n, _ATLAS_BLOCK):
            block = ref[start : start + _ATLAS_BLOCK]
            scores = scratch[: len(block), :n]
            np.matmul(block, ref.T, out=scores)
            if family != "embedding_1024":
                np.clip(scores, -1.0, 1.0, out=scores)
            for i, values in enumerate(scores, start):
                _, eid, role, _, _ = members[i]
                values[i] = -np.inf
                neighbors = []
                for rank, j in enumerate(_top_indices(values, k) if k else (), 1):
                    _, other_id, other_role, coverage, _ = members[j]
                    neighbors.append(
                        dict(
                            neighbor_rank=rank,
                            neighbor_entity_id=other_id,
                            cosine_similarity=float(values[j]),
                            role_compatible=role == other_role,
                            coverage_tier=coverage,
                        )
                    )
                yield eid, role, neighbors


def compute_exact_cosine_neighbors(
    items: Sequence[Mapping[str, Any]],
    *,
    top_k: int | None = None,
    same_role_only: bool = True,
    family: str | None = None,
    anchor_entity_kind: str | None = None,
) -> dict[int, list[dict[str, Any]]]:
    """Collect top-K for offline callers. Each row must declare its family.

    A/B separate keepers even with cross-role search. For embedding_1024 pass
    exported emb_unit_1024 or the result of combine_lem_embedding and dev2
    cohort metadata. The frozen search uses five peers across all positions.
    """
    if not items:
        return {}
    family = family or items[0].get("family")
    kind = anchor_entity_kind or items[0].get("entity_type", "club" if family == "club_pca" else "player")
    return {eid: neighbors for eid, _, neighbors in _neighbors(items, family, kind, top_k, same_role_only)}


_EDGE_ROWS = """
    SELECT %s::uuid AS release_id,%s::uuid AS snapshot_id,%s::text AS family,%s::text AS anchor_entity_kind,
           e.*,%s::bytea AS source_embedding_sha256
    FROM unnest(%s::integer[],%s::text[],%s::smallint[],%s::integer[],%s::float8[],%s::boolean[],%s::text[])
         AS e(anchor_entity_id,role_group,neighbor_rank,neighbor_entity_id,cosine_similarity,role_compatible,coverage_tier)"""
_INSERT_EDGES = (
    """INSERT INTO ml_shadow.similarity_neighbors (
    release_id,snapshot_id,family,anchor_entity_kind,anchor_entity_id,role_group,neighbor_rank,
    neighbor_entity_id,cosine_similarity,role_compatible,coverage_tier,source_embedding_sha256)
    """
    + _EDGE_ROWS
    + " ON CONFLICT DO NOTHING"
)
_CHECK_EDGES = f"""
    SELECT 1 FROM ({_EDGE_ROWS}) e LEFT JOIN LATERAL (
        SELECT p.neighbor_entity_id,p.cosine_similarity,p.role_compatible,p.coverage_tier,p.source_embedding_sha256
        FROM ml_shadow.similarity_neighbors p
        WHERE p.release_id=e.release_id AND p.snapshot_id=e.snapshot_id AND p.family=e.family
          AND p.anchor_entity_kind=e.anchor_entity_kind AND p.anchor_entity_id=e.anchor_entity_id
          AND p.role_group=e.role_group AND p.neighbor_rank=e.neighbor_rank LIMIT 1
    ) s ON true
    WHERE (s.neighbor_entity_id,s.cosine_similarity,s.role_compatible,s.coverage_tier,s.source_embedding_sha256)
       IS DISTINCT FROM (e.neighbor_entity_id,e.cosine_similarity,e.role_compatible,e.coverage_tier,e.source_embedding_sha256)
    LIMIT 1"""


def persist_similarity_neighbors(
    conn,
    *,
    release_id: UUID | str,
    snapshot_id: UUID | str,
    family: str,
    anchor_entity_kind: str,
    items: Sequence[Mapping[str, Any]],
    source_embedding_sha256: bytes | str,
    top_k: int | None = None,
    same_role_only: bool = True,
    batch_size: int = _ATLAS_BATCH,
) -> dict[str, Any]:
    """Stream immutable edges on a dedicated autocommit writer. Retry from the same frozen source."""
    if type(batch_size) is not int or not 1 <= batch_size <= _ATLAS_BATCH:
        raise ValueError(f"Expected 1..{_ATLAS_BATCH} edges per batch")
    if not conn.autocommit or conn.info.transaction_status != 0:
        raise ValueError("Use an idle autocommit Atlas writer")
    rid = ml_registry.parse_uuid(release_id, field_name="release_id")
    sid = ml_registry.parse_uuid(snapshot_id, field_name="snapshot_id")
    digest = ml_registry.parse_sha256(source_embedding_sha256, field_name="source_embedding_sha256")
    header = (rid, sid, family, anchor_entity_kind, digest)
    anchors = inserted = batches = 0
    longest = 0.0
    pending = []

    def flush():
        nonlocal inserted, batches, longest
        params = (*header, *map(list, zip(*pending)))
        started = monotonic()
        with conn.transaction():
            ml_registry.verify_release_permitted(conn, rid, "historical_asof")
            added = conn.execute(_INSERT_EDGES, params).rowcount
            if added != len(pending) and conn.execute(_CHECK_EDGES, params).fetchone():
                raise ml_registry.ReleaseConflictError("Conflicting immutable Atlas edge")
        longest = max(longest, monotonic() - started)
        inserted += added
        batches += 1
        pending.clear()

    for eid, role, neighbors in _neighbors(items, family, anchor_entity_kind, top_k, same_role_only):
        anchors += 1
        for edge in neighbors:
            pending.append(
                (
                    eid,
                    role,
                    edge["neighbor_rank"],
                    edge["neighbor_entity_id"],
                    edge["cosine_similarity"],
                    edge["role_compatible"],
                    edge["coverage_tier"],
                )
            )
            if len(pending) == batch_size:
                flush()
    if pending:
        flush()
    return dict(
        anchors_processed=anchors,
        neighbors_inserted=inserted,
        batches_processed=batches,
        max_batch_transaction_ms=round(longest * 1000, 3),
    )


def load_livewp_serving_bundle(
    path: Path | str,
    *,
    expected_sha256: bytes | str | None = None,
) -> dict[str, Any]:
    """Accept the two replay receipts. An explicit digest can only narrow the pins."""
    fp = Path(path)
    if not fp.is_file():
        raise LiveWpContractError(f"LiveWP serving file not found: {fp}")
    try:
        raw = fp.read_bytes()
        digest = hashlib.sha256(raw).digest()
        if digest not in ml_registry.LIVEWP_V21_PINS or (
            expected_sha256 is not None and digest != ml_registry.parse_sha256(expected_sha256)
        ):
            raise LiveWpContractError(f"LiveWP artifact SHA-256 mismatch for {fp}")
        model = json.loads(raw)
    except (OSError, ml_registry.GateAValidationError, json.JSONDecodeError) as exc:
        raise LiveWpContractError(str(exc)) from exc
    return validate_livewp_bundle(model)


def validate_livewp_bundle(model: dict[str, Any]) -> dict[str, Any]:
    """Shape validation only. Admission requires load_livewp_serving_bundle."""
    if str(model.get("schema_version", "")).strip() != LIVEWP_SCHEMA_VERSION:
        raise LiveWpContractError(
            f"Unsupported LiveWP schema_version={model.get('schema_version')!r}; expected {LIVEWP_SCHEMA_VERSION!r}"
        )
    if any("pca" in str(k).lower() for k in model.keys()):
        raise LiveWpContractError("PCA parameters are permanently banned from LiveWP v2.1 serving")
    arms = model.get("arms")
    if not isinstance(arms, dict):
        raise LiveWpContractError("LiveWP serving bundle missing 'arms'")
    for arm, expected_dim in LIVEWP_ARM_DIMS.items():
        if arm not in arms:
            raise LiveWpContractError(f"LiveWP serving bundle missing required arm {arm!r}")
        p = arms[arm]
        if len(p["mean"]) != expected_dim or len(p["scale"]) != expected_dim:
            raise LiveWpContractError(f"LiveWP arm {arm!r} dimension mismatch (expected {expected_dim})")
        if len(p["weights"]) != 2 or len(p["weights"][0]) != expected_dim or len(p["weights"][1]) != expected_dim:
            raise LiveWpContractError(f"LiveWP arm {arm!r} weights shape mismatch (expected 2x{expected_dim})")
    return model


def eval_expected_remaining_fraction(
    period_id: int,
    minute: float,
    surv: Mapping[str, Any],
    *,
    is_halftime: bool = False,
) -> tuple[float, float]:
    """Exact survival-table expected remaining time `(R_t_minutes, tau)` with kickoff pinning."""
    if period_id not in (1, 2):
        raise LiveWpContractError(f"LiveWP regulation period_id must be 1 or 2 (got {period_id!r})")
    m = float(minute)
    if period_id == 1 and m <= 1e-6:
        r_t = float(surv["r0"])
    elif is_halftime:
        r_t = float(surv["mean_t2_dur"])
    elif period_id == 1:
        e1 = float(np.interp(min(max(m, 0.0), 62.0), surv["m1_grid"], surv["rem1"]))
        r_t = e1 + float(surv["mean_t2_dur"])
    else:
        r_t = float(np.interp(min(max(m, 45.0), 112.0), surv["m2_grid"], surv["rem2"]))
    tau = min(max(r_t / max(1e-6, float(surv["r0"])), 0.0), 1.0)
    return r_t, tau


def dixon_coles_remaining_wp(
    *,
    mu_h: float,
    mu_a: float,
    lam_h_pre: float,
    lam_a_pre: float,
    rho: float,
    home_score: int,
    away_score: int,
    max_rem_goals: int = 10,
) -> tuple[float, float, float]:
    """Exact pure-NumPy final-score Dixon-Coles remaining-time Win Probability `(pH, pD, pA)`."""
    mh = min(max(float(mu_h), 0.0), 12.0)
    ma = min(max(float(mu_a), 0.0), 12.0)
    lh = min(max(float(lam_h_pre), 1e-4), 12.0)
    la = min(max(float(lam_a_pre), 1e-4), 12.0)
    rh = min(max(float(rho), -0.35), 0.35)
    sh, sa = int(home_score), int(away_score)
    if sh < 0 or sa < 0:
        raise LiveWpContractError("Scores must be nonnegative integers")

    k = max_rem_goals + 1
    g = np.arange(k, dtype=np.float64)
    # Exact small factorials avoid the platform lgamma rounding at 2!, 4!, ...
    # and reproduce the research gammaln grid without a SciPy dependency.
    log_fact = np.array([math.log(math.factorial(x)) for x in range(k)], dtype=np.float64)

    ph = np.zeros(k, dtype=np.float64)
    pa = np.zeros(k, dtype=np.float64)
    if mh > 1e-12:
        ph = np.exp(g * np.log(mh) - mh - log_fact)
    else:
        ph[0] = 1.0
    if ma > 1e-12:
        pa = np.exp(g * np.log(ma) - ma - log_fact)
    else:
        pa[0] = 1.0

    mat = ph[:, None] * pa[None, :]
    if sh <= 1 and sa <= 1:
        if sh == 0 and sa == 0:
            mat[0, 0] *= max(1e-6, 1.0 - lh * la * rh)
        u10, v10 = 1 - sh, 0 - sa
        if 0 <= u10 < k and 0 <= v10 < k:
            mat[u10, v10] *= max(1e-6, 1.0 + la * rh)
        u01, v01 = 0 - sh, 1 - sa
        if 0 <= u01 < k and 0 <= v01 < k:
            mat[u01, v01] *= max(1e-6, 1.0 + lh * rh)
        u11, v11 = 1 - sh, 1 - sa
        if 0 <= u11 < k and 0 <= v11 < k:
            mat[u11, v11] *= max(1e-6, 1.0 - rh)

    tot = max(1e-15, float(np.sum(mat)))
    mat /= tot

    idx = np.arange(k, dtype=np.int32)
    final_d = (sh - sa) + (idx[:, None] - idx[None, :])
    # Keep masked zeros in the same reduction order as the reference grid.
    p_h = float(np.sum(mat * (final_d > 0)))
    p_d = float(np.sum(mat * (final_d == 0)))
    p_a = float(np.sum(mat * (final_d < 0)))
    probs = np.clip(np.array([p_h, p_d, p_a], dtype=np.float64), 1e-7, 1.0 - 1e-7)
    probs /= float(np.sum(probs))
    return float(probs[0]), float(probs[1]), float(probs[2])


def _as_utc(value: datetime | str) -> datetime:
    if isinstance(value, str):
        value = datetime.fromisoformat(value)
    if not isinstance(value, datetime) or value.utcoffset() is None:
        raise LiveWpContractError("A timezone-aware LiveWP timestamp is required")
    return value.astimezone(timezone.utc)


def _state_json(value):
    """Preserve every nested qualifier and encoder input. Never stringify unknown types."""
    if isinstance(value, datetime):
        return _as_utc(value).isoformat()
    if isinstance(value, np.ndarray):
        return value.tolist()
    if isinstance(value, np.generic):
        return value.item()
    if isinstance(value, Mapping):
        if not all(isinstance(k, str) for k in value):
            raise LiveWpContractError("LiveWP object keys must be strings")
        return {k: _state_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [_state_json(v) for v in value]
    return value


def _event_prefix(events, period, *, last_seq=None, received_by=None):
    """Sequence is authoritative. Reject ambiguous identities and any event past the supplied cutoff."""
    if not isinstance(events, (list, tuple)):
        raise LiveWpContractError("Expected an ordered list of LiveWP events")
    ordered = sorted(events, key=lambda ev: ev["seq"])
    previous = -1
    previous_period = 1
    for i, ev in enumerate(ordered):
        seq = ev["seq"]
        if (
            not isinstance(seq, (int, np.integer))
            or seq <= previous
            or (last_seq is not None and seq > last_seq)
            or ev["period_id"] not in (1, 2)
            or not previous_period <= ev["period_id"] <= period
        ):
            raise LiveWpContractError("Invalid or non-causal LiveWP event sequence")
        previous = seq
        previous_period = ev["period_id"]
        if "received_at" in ev:
            receipt = _as_utc(ev["received_at"])
            if received_by is not None and receipt > received_by:
                raise LiveWpContractError("Late LiveWP event receipt")
            ordered[i] = dict(ev, received_at=receipt)
    return ordered


def compute_first_half_state_digest(events: Sequence[Mapping[str, Any]], **state) -> bytes:
    """Retain the complete first-half events and any first-half context, independent of later appends."""
    p1 = [ev for ev in events if ev["period_id"] == 1]
    return ml_registry.compute_manifest_sha256(_state_json(dict(period_1_events=_event_prefix(p1, 1), state=state)))


_REPLAY_FIELDS = frozenset(
    {
        "events",
        "active_xi_home",
        "active_xi_away",
        "players_home",
        "players_away",
        "yellow_cards_home",
        "yellow_cards_away",
        "elapsed_seconds",
        "is_halftime",
        "lam_h_pre",
        "lam_a_pre",
        "rho",
        "features",
    }
)


def compute_livewp_state_digest(
    *,
    input_state: Mapping[str, Any],
    season_id: int,
    match_id: int,
    arm: str,
    checkpoint_id: str,
    event_revision: int,
    period_id: int,
    checkpoint_at: datetime,
    requested_match_minute: float,
    last_event_seq: int,
    latest_event_received_at: datetime,
    home_score: int,
    away_score: int,
    red_cards_home: int,
    red_cards_away: int,
    active_xi_hash: bytes | str,
    prematch_issue_id: UUID | str | None = None,
) -> bytes:
    """Commit to the checkpoint, supplied design row, prematch context, active XI and full causal prefix.

    The caller supplies the events available at this checkpoint, including all
    shot attributes, goals, cards, substitutions, receipts and encoder inputs.
    Hash extensions as well as required fields so new inputs cannot silently disappear.
    """
    try:
        if not isinstance(input_state, Mapping) or any(input_state.get(k) is None for k in _REPLAY_FIELDS):
            raise LiveWpContractError("Incomplete LiveWP replay state")
        state = dict(input_state)
        checkpoint_at = _as_utc(checkpoint_at)
        received = _as_utc(latest_event_received_at)
        if received > checkpoint_at or period_id not in (1, 2) or last_event_seq < 0:
            raise LiveWpContractError("Invalid LiveWP checkpoint cutoff")
        features = np.asarray(state["features"], dtype=np.float64)
        if arm not in LIVEWP_ARM_DIMS or features.shape != (LIVEWP_ARM_DIMS[arm],) or not np.isfinite(features).all():
            raise LiveWpContractError("Invalid replay arm or feature dimensions")
        state["features"] = features
        state["events"] = _event_prefix(state["events"], period_id, last_seq=last_event_seq, received_by=received)
        xi = ml_registry.parse_sha256(active_xi_hash, field_name="active_xi_hash")
        issue = ml_registry.parse_uuid(prematch_issue_id) if prematch_issue_id is not None else None
        payload = dict(
            schema="livewp_v2_1",
            season_id=season_id,
            match_id=match_id,
            arm=arm,
            checkpoint_id=checkpoint_id.strip(),
            event_revision=event_revision,
            period_id=period_id,
            checkpoint_at=checkpoint_at,
            requested_match_minute=float(requested_match_minute),
            latest_event_received_at=received,
            last_event_seq=last_event_seq,
            home_score=home_score,
            away_score=away_score,
            red_cards_home=red_cards_home,
            red_cards_away=red_cards_away,
            active_xi_hash=xi.hex(),
            prematch_issue_id=str(issue) if issue else None,
            input_state=state,
        )
        return ml_registry.compute_manifest_sha256(_state_json(payload))
    except LiveWpContractError:
        raise
    except (ValueError, TypeError, KeyError) as exc:
        raise LiveWpContractError("Invalid LiveWP replay state") from exc


def predict_livewp_checkpoint(
    *,
    model: Mapping[str, Any],
    arm: str,
    period_id: int,
    minute: float,
    home_score: int,
    away_score: int,
    red_cards_home: int,
    red_cards_away: int,
    lam_h_pre: float,
    lam_a_pre: float,
    rho: float,
    features: Sequence[float],
    is_halftime: bool = False,
) -> dict[str, float]:
    """Replay one LiveWP v2.1 checkpoint from a frozen feature vector."""
    if arm not in LIVEWP_ARM_DIMS:
        raise LiveWpContractError(f"Unsupported LiveWP arm {arm!r}; expected one of {sorted(LIVEWP_ARM_DIMS)}")
    x = np.asarray(features, dtype=np.float64)
    expected_dim = LIVEWP_ARM_DIMS[arm]
    if x.shape != (expected_dim,) or not np.all(np.isfinite(x)):
        raise LiveWpContractError(f"Arm {arm!r} requires {expected_dim} finite features (got shape {x.shape})")

    r_t, tau = eval_expected_remaining_fraction(period_id, minute, model["survival"], is_halftime=is_halftime)
    an = model["analytical"]
    sd = max(-2, min(2, int(home_score) - int(away_score)))
    lut = {-2: float(an["a_m2"]), -1: float(an["a_m1"]), 0: 0.0, 1: float(an["a_p1"]), 2: float(an["a_p2"])}
    rh = min(max(float(red_cards_home), 0.0), 2.0)
    ra = min(max(float(red_cards_away), 0.0), 2.0)

    base_h = float(lam_h_pre) * tau * np.exp(lut[sd] + float(an["delta_own"]) * rh + float(an["delta_opp"]) * ra)
    base_a = float(lam_a_pre) * tau * np.exp(lut[-sd] + float(an["delta_own"]) * ra + float(an["delta_opp"]) * rh)

    arm_p = model["arms"][arm]
    z = (x - np.asarray(arm_p["mean"], dtype=np.float64)) / np.asarray(arm_p["scale"], dtype=np.float64)
    w_h = np.asarray(arm_p["weights"][0], dtype=np.float64)
    w_a = np.asarray(arm_p["weights"][1], dtype=np.float64)

    gate = math.sqrt(min(max(tau * (1.0 - tau), 0.0), 0.25))
    eta_h = min(max(gate * float(z @ w_h), -2.5), 2.5)
    eta_a = min(max(gate * float(z @ w_a), -2.5), 2.5)
    rem_h = float(base_h * np.exp(eta_h))
    rem_a = float(base_a * np.exp(eta_a))

    p_h, p_d, p_a = dixon_coles_remaining_wp(
        mu_h=rem_h,
        mu_a=rem_a,
        lam_h_pre=lam_h_pre,
        lam_a_pre=lam_a_pre,
        rho=rho,
        home_score=home_score,
        away_score=away_score,
    )
    return {
        "remaining_minutes": r_t,
        "tau": tau,
        "remaining_home_rate": rem_h,
        "remaining_away_rate": rem_a,
        "p_home": p_h,
        "p_draw": p_d,
        "p_away": p_a,
    }


def persist_livewp_checkpoint(
    conn,
    *,
    release_id: UUID | str,
    season_id: int,
    match_id: int,
    arm: str,
    checkpoint_id: str,
    event_revision: int,
    period_id: int,
    checkpoint_at: datetime,
    requested_match_minute: float,
    last_event_seq: int,
    latest_event_received_at: datetime,
    input_state: Mapping[str, Any] | None = None,
    input_state_sha256: bytes | str | None = None,
    home_score: int,
    away_score: int,
    red_cards_home: int,
    red_cards_away: int,
    active_xi_hash: bytes | str,
    prediction: Mapping[str, float],
    serving_status: str = "replay_only",
    prematch_issue_id: UUID | str | None = None,
    coverage_status: str = "ok",
    fallback_reason: str | None = None,
) -> dict[str, Any]:
    """Persist replay/shadow only. A supplied hash is a pin, never a substitute for the inputs."""
    if serving_status not in ("replay_only", "shadow") or arm not in LIVEWP_ARM_DIMS:
        raise LiveWpContractError("Agonetic-LEM v5.1 LiveWP is REPLAY_ONLY for every arm")
    if input_state is None:
        raise LiveWpContractError("LiveWP persistence requires the complete replay state")
    rid = ml_registry.parse_uuid(release_id, field_name="release_id")
    xi_sha = ml_registry.parse_sha256(active_xi_hash, field_name="active_xi_hash")
    pm_id = (
        ml_registry.parse_uuid(prematch_issue_id, field_name="prematch_issue_id")
        if prematch_issue_id is not None
        else None
    )
    cp_ts, ev_ts = _as_utc(checkpoint_at), _as_utc(latest_event_received_at)
    state_sha = compute_livewp_state_digest(
        input_state=input_state,
        season_id=season_id,
        match_id=match_id,
        arm=arm,
        checkpoint_id=checkpoint_id,
        event_revision=event_revision,
        period_id=period_id,
        checkpoint_at=cp_ts,
        requested_match_minute=requested_match_minute,
        last_event_seq=last_event_seq,
        latest_event_received_at=ev_ts,
        home_score=home_score,
        away_score=away_score,
        red_cards_home=red_cards_home,
        red_cards_away=red_cards_away,
        active_xi_hash=xi_sha,
        prematch_issue_id=pm_id,
    )
    if input_state_sha256 is not None and ml_registry.parse_sha256(input_state_sha256) != state_sha:
        raise LiveWpContractError("LiveWP input_state_sha256 mismatch")

    key = (rid, season_id, match_id, arm, checkpoint_id.strip(), event_revision)
    values = (
        serving_status,
        period_id,
        cp_ts,
        float(requested_match_minute),
        last_event_seq,
        ev_ts,
        state_sha,
        pm_id,
        home_score,
        away_score,
        red_cards_home,
        red_cards_away,
        xi_sha,
        float(prediction["p_home"]),
        float(prediction["p_draw"]),
        float(prediction["p_away"]),
        float(prediction["remaining_home_rate"]),
        float(prediction["remaining_away_rate"]),
        coverage_status,
        fallback_reason,
    )
    with conn.transaction():
        release = ml_registry.verify_release_permitted(conn, rid, "retrospective_research")
        if (
            release["program"] != "m1_lem"
            or release["model_version"] != "vega-lem-v5.1"
            or release["git_sha"] != ml_registry.LEM_V51_GIT_SHA
        ):
            raise LiveWpContractError("Unapproved Agonetic-LEM v5.1 replay release")
        inserted = conn.execute(
            """INSERT INTO ml_shadow.live_probability_checkpoints (
                 release_id, season_id, match_id, arm, checkpoint_id, event_revision,
                 serving_status, period_id, checkpoint_at, requested_match_minute,
                 last_event_seq, latest_event_received_at, input_state_sha256,
                 prematch_issue_id, home_score, away_score, red_cards_home, red_cards_away,
                 active_xi_hash, p_home, p_draw, p_away, remaining_home_rate, remaining_away_rate,
                 coverage_status, fallback_reason
               ) VALUES (
                 %s, %s, %s, %s, %s, %s,
                 %s, %s, %s, %s,
                 %s, %s, %s,
                 %s, %s, %s, %s, %s,
                 %s, %s, %s, %s, %s, %s,
                 %s, %s
               ) ON CONFLICT (release_id, season_id, match_id, arm, checkpoint_id, event_revision)
               DO NOTHING""",
            key + values,
        ).rowcount
        if not inserted:
            existing = conn.execute(
                """SELECT serving_status,period_id,checkpoint_at,requested_match_minute,
                    last_event_seq,latest_event_received_at,input_state_sha256,
                    prematch_issue_id,home_score,away_score,red_cards_home,red_cards_away,
                    active_xi_hash,p_home,p_draw,p_away,remaining_home_rate,remaining_away_rate,
                    coverage_status,fallback_reason
                    FROM ml_shadow.live_probability_checkpoints
                    WHERE release_id=%s AND season_id=%s::smallint AND match_id=%s AND arm=%s
                      AND checkpoint_id=%s AND event_revision=%s""",
                key,
            ).fetchone()
            if existing != values:
                raise ml_registry.ReleaseConflictError("Conflicting immutable LiveWP checkpoint")
    return dict(inserted=bool(inserted), checkpoint_id=checkpoint_id.strip(), arm=arm, serving_status=serving_status)
