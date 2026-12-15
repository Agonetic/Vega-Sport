"""Prospective J-2 and T-60 issuance, archival replay and evaluator-only settlement.

Ordinary publication uses PostgreSQL's clock. For independent publication,
commit prepare_forecast after inference, hand the candidate to the trusted
publisher and mirror the authenticated receipt with the isolated verifier.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import hashlib
import json
import logging
from typing import Any, Mapping, Sequence
from uuid import NAMESPACE_URL, UUID, uuid5

from . import forecast, ml_grid, ml_matchnet_inputs, ml_observations, ml_registry
from .ml_evaluation import (
    CalendarBlocks, EVALUATION_PAGE_SQL as EVALUATION_PAGE_SQL,
    DuplicateConflictError as DuplicateConflictError,
    paired_block_bootstrap as paired_block_bootstrap, settle,
)
from .ml_archive import (
    ArchiveIntegrityError, ExternalReceiptArchive, LocalReceiptArchive as LocalReceiptArchive, archive_input,
    lookup_receipt_key, put_verified, read_receipt, write_daily_digest, write_receipt,
)

log = logging.getLogger(__name__)

HORIZON_OFFSETS: dict[str, timedelta] = {
    "J2": timedelta(hours=48),
    "T60": timedelta(minutes=60),
}
DEFAULT_EARLY_TOLERANCE = timedelta(seconds=60)
WRITER_VERSION = "vega-ml-ledger-v2"
CHALLENGER_SYSTEM_ID = "matchnet_v51"
INCUMBENT_SYSTEM_ID = "incumbent_forecast_v4"
FORECAST_SYSTEMS = (CHALLENGER_SYSTEM_ID, INCUMBENT_SYSTEM_ID)
NATIVE_SUPPORT = {
    CHALLENGER_SYSTEM_ID: (17, "truncate_and_renormalize"),
    INCUMBENT_SYSTEM_ID: (11, "tail_bin_lumped"),
}
MISSING_CONFIRMED_XI_FALLBACK = "MISSING_CONFIRMED_XI"
EXCLUDED_J2_LINEUP_HASH = hashlib.sha256(b"vega:j2:target_xi_physically_excluded").digest()
SCHEDULE_EXCLUSIONS = ("postponed", "cancelled", "superseded_schedule", "replaced_by", "non_exact_kickoff_excluded")

FALLBACK_SQL = """
    SELECT i.issue_id, i.record_sha256
    FROM ml_shadow.forecast_opportunities t
    JOIN ml_shadow.forecast_issues i ON i.experiment_id=t.experiment_id AND i.season_id=t.season_id
        AND i.match_id=t.match_id AND i.horizon='J2' AND i.is_canonical_primary
        AND i.system_id=%(system)s AND i.fallback_code IS NULL AND i.fallback_model_id IS NULL
    JOIN ml_shadow.forecast_opportunities j ON j.opportunity_id=i.opportunity_id
        AND j.schedule_revision=t.schedule_revision AND j.schedule_snapshot_sha256=t.schedule_snapshot_sha256
        AND j.scheduled_kickoff_at=t.scheduled_kickoff_at
    WHERE t.opportunity_id=%(oid)s AND t.horizon='T60' AND t.opportunity_kind='primary'
      AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                      WHERE ev.opportunity_id=j.opportunity_id AND ev.event_type=ANY(%(exclude)s))
"""


class LedgerValidationError(ValueError):
    """Raised when an opportunity, issue, or evaluation violates prospective ledger invariants."""


# The explicit RAISE sites in 234/238 have no named constraint. Match both
# the originating function and its exact primary diagnostic. In particular,
# 23514 also covers the session isolation guard and receipt authentication
# (clock skew or unavailable key), neither of which condemns signed bytes.
_RECEIPT_CHECKS = {
    "apply_forecast_scope()": {
        "Missing, changed, withdrawn or late confirmed XI": "XI_CHANGED",
        "Invalid MatchNet XI identity binding": "XI_IDENTITY",
        "Invalid MatchNet XI source or squad": "XI_SOURCE",
        "Overlapping or unmapped MatchNet XI squads": "XI_SQUADS",
        "MatchNet requires both confirmed XIs": "XI_INCOMPLETE",
        "Supplemental forecast requires both confirmed XIs": "XI_SUPPLEMENTAL",
        "Confirmed XI evidence digest mismatch": "XI_DIGEST_MISMATCH",
        "Unequal evidence cutoffs for paired primary issues": "UNEQUAL_EVIDENCE_CUTOFFS",
        "Outside forecast issuance window": "DEADLINE_EXCEEDED",
    },
    "admit_forecast_issue(bytea)": {
        "Invalid frozen receipt scope or issuance window": "INVALID_SCOPE_OR_WINDOW",
        "Unexpected native support or tail policy": "INVALID_NATIVE_SUPPORT",
        "Closed forecast opportunity": "CLOSED_OPPORTUNITY",
        "Stale forecast schedule": "STALE_SCHEDULE",
        "Stale or unbound forecast input": "INVALID_INPUT_BINDING",
        "Restored forecast digest mismatch": "RESTORED_DIGEST_MISMATCH",
    },
    "require_forecast_releases(uuid[])": {
        "Inadmissible prospective release": "INADMISSIBLE_RELEASE",
    },
}


class ReceiptRejected(RuntimeError):
    """A verified publication failed a definitive SQL admission check."""

    PREFIX = "RECEIPT_REJECTED:23514:"

    def __init__(self, reason, receipt_sha256):
        super().__init__(reason)
        self.reason = reason
        self.receipt_sha256 = receipt_sha256

    @property
    def attempt_code(self):
        # 234's failed attempts have one immutable error field. Keep the
        # signed-envelope digest here so the miss can still pin the J2 hash.
        return f"{self.PREFIX}{self.reason}:{self.receipt_sha256.hex()}"

    @classmethod
    def from_attempt(cls, code):
        reason, _, digest = code.removeprefix(cls.PREFIX).partition(":")
        if not any(reason in checks.values() for checks in _RECEIPT_CHECKS.values()):
            raise ArchiveIntegrityError("Unknown receipt rejection")
        return cls(reason, ml_registry.parse_sha256(digest))

    def miss_reason(self, horizon):
        if horizon == "T60" and self.reason in ("XI_CHANGED", "XI_IDENTITY", "XI_SOURCE", "XI_SQUADS", "XI_INCOMPLETE"):
            return MISSING_CONFIRMED_XI_FALLBACK
        return self.reason


def _receipt_rejection(diag):
    frames = (diag.context or "").splitlines()
    if (diag.sqlstate != "23514" or diag.constraint_name or not frames
            or "ml_shadow.admit_forecast_issue(bytea)" not in frames[-1]):
        return None
    for function, checks in _RECEIPT_CHECKS.items():
        if "ml_shadow." + function in frames[0]:
            return checks.get(diag.message_primary)
    return None


class ReplayMismatchError(RuntimeError):
    """Raised when deterministic replay disagrees with a persisted immutable forecast issue."""


def _require_utc(dt: datetime, field_name: str) -> datetime:
    if not isinstance(dt, datetime) or dt.tzinfo is None or dt.utcoffset() is None:
        raise LedgerValidationError(f"{field_name} must be a timezone-aware datetime")
    return dt.astimezone(timezone.utc)


def _canonical_sha256(payload: Mapping[str, Any] | list[str]) -> bytes:
    return ml_registry.compute_manifest_sha256(payload)


def deterministic_opportunity_id(
    *,
    experiment_id: UUID,
    season_id: int,
    match_id: int,
    schedule_revision: int,
    horizon: str,
    opportunity_kind: str = "primary",
) -> UUID:
    return uuid5(
        NAMESPACE_URL,
        f"vega-ml-opp:{experiment_id}:{int(season_id)}:{int(match_id)}:{int(schedule_revision)}:{horizon}:{opportunity_kind}",
    )


def deterministic_issue_id(*, opportunity_id: UUID, system_id: str) -> UUID:
    return uuid5(NAMESPACE_URL, f"vega-ml-issue:{opportunity_id}:{system_id}")


def deterministic_snapshot_id(opportunity_id: UUID, system_id: str, latest: str) -> UUID:
    """Reconstruct the committed input binding after a publication crash."""
    return uuid5(opportunity_id, system_id + "/" + latest)


def register_experiment(
    conn, *, experiment_id: UUID | str, eligible_universe_sha256: bytes | str,
    protocol_sha256: bytes | str, challenger_release_id: UUID | str, incumbent_release_id: UUID | str,
    first_eligible_kickoff: datetime, last_eligible_kickoff_exclusive: datetime,
    eligibility_rule_sha256: bytes | str, issuance_tolerance: timedelta = DEFAULT_EARLY_TOLERANCE,
    challenger_system_id: str = CHALLENGER_SYSTEM_ID, incumbent_system_id: str = INCUMBENT_SYSTEM_ID,
) -> UUID:
    """Freeze the protocol under vega_ml_release_admin. Both releases must pass all required gates."""
    if (challenger_system_id, incumbent_system_id) != FORECAST_SYSTEMS:
        raise LedgerValidationError("Expected the frozen MatchNet and Forecast-v4 system IDs")
    return conn.execute(
        """SELECT ml_shadow.register_forecast_experiment(
               %s,%s,%s,%s,%s,%s,%s,'{"J2_hours":48,"T60_minutes":60}'::jsonb,%s,%s,%s,%s)""",
        (ml_registry.parse_uuid(experiment_id), ml_registry.parse_sha256(eligible_universe_sha256),
         ml_registry.parse_sha256(protocol_sha256), ml_registry.parse_uuid(challenger_release_id),
         ml_registry.parse_uuid(incumbent_release_id), _require_utc(first_eligible_kickoff, "first_eligible_kickoff"),
         _require_utc(last_eligible_kickoff_exclusive, "last_eligible_kickoff_exclusive"), issuance_tolerance,
         ml_registry.parse_sha256(eligibility_rule_sha256), challenger_system_id, incumbent_system_id),
    ).fetchone()[0]


def register_opportunity(
    conn,
    *,
    experiment_id: UUID | str,
    season_id: int,
    match_id: int,
    competition_id: int,
    universe: str,
    schedule_revision: int,
    scheduled_kickoff_at: datetime | None,
    kickoff_precision: str,
    horizon: str,
    eligibility_rule_sha256: bytes | str,
    schedule_snapshot_sha256: bytes | str,
    early_tolerance: timedelta | None = None,
    opportunity_kind: str = "primary",
    parent_opportunity_id: UUID | str | None = None,
    target_issue_at: datetime | None = None,
    window_open_at: datetime | None = None,
) -> dict[str, Any]:
    """Register an immutable forecast opportunity for an eligible fixture (rejects non-exact kickoffs)."""
    exp_id = ml_registry.parse_uuid(experiment_id, field_name="experiment_id")
    if horizon not in HORIZON_OFFSETS:
        raise LedgerValidationError(f"Unsupported horizon {horizon!r}; expected one of {sorted(HORIZON_OFFSETS)}")
    if opportunity_kind not in ("primary", "supplemental_confirmed_xi"):
        raise LedgerValidationError(f"Unsupported opportunity_kind {opportunity_kind!r}")
    if kickoff_precision != "exact" or scheduled_kickoff_at is None:
        raise LedgerValidationError(
            f"Cannot register prospective opportunity with kickoff_precision={kickoff_precision!r} "
            "(never invent midnight UTC for non-exact kickoffs)"
        )
    ko = _require_utc(scheduled_kickoff_at, "scheduled_kickoff_at")
    if opportunity_kind == "primary":
        if target_issue_at is not None or window_open_at is not None or early_tolerance is not None:
            raise LedgerValidationError("Primary windows are fixed by the registered experiment")
        frozen = conn.execute("""SELECT horizon_offsets,issuance_tolerance FROM ml_shadow.forecast_experiments
                                 WHERE experiment_id=%s""", (exp_id,)).fetchone()
        if frozen is None:
            raise LookupError(f"Unknown experiment {exp_id}")
        offsets, tolerance = frozen
        offset = (timedelta(hours=offsets["J2_hours"]) if horizon == "J2"
                  else timedelta(minutes=offsets["T60_minutes"]))
        target_ts = ko - offset
        open_ts = target_ts - tolerance
    else:
        target_ts = _require_utc(target_issue_at, "target_issue_at")
        open_ts = _require_utc(window_open_at, "window_open_at")
    if open_ts > target_ts or target_ts > ko:
        raise LedgerValidationError("Expected window_open_at <= target_issue_at <= scheduled_kickoff_at")

    elig_sha = ml_registry.parse_sha256(eligibility_rule_sha256, field_name="eligibility_rule_sha256")
    sched_sha = ml_registry.parse_sha256(schedule_snapshot_sha256, field_name="schedule_snapshot_sha256")
    parent_id = ml_registry.parse_uuid(parent_opportunity_id, field_name="parent_opportunity_id") if parent_opportunity_id else None

    opp_id = deterministic_opportunity_id(
        experiment_id=exp_id,
        season_id=int(season_id),
        match_id=int(match_id),
        schedule_revision=int(schedule_revision),
        horizon=horizon,
        opportunity_kind=opportunity_kind,
    )

    payload = (opp_id, exp_id, int(season_id), int(match_id), int(competition_id), universe,
               int(schedule_revision), ko, horizon, opportunity_kind, target_ts, open_ts, elig_sha, sched_sha, parent_id)
    # Compare an existing key before the BEFORE INSERT trigger can reject a
    # changed protocol field. ON CONFLICT still handles concurrent first writes.
    inserted = conn.execute(
        """WITH candidate AS (SELECT %s::uuid AS id)
           INSERT INTO ml_shadow.forecast_opportunities (
             opportunity_id, experiment_id, season_id, match_id, competition_id,
             universe, schedule_revision, scheduled_kickoff_at, horizon, opportunity_kind,
             target_issue_at, window_open_at, eligibility_rule_sha256,
             schedule_snapshot_sha256, parent_opportunity_id
           )
           SELECT c.id, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s
           FROM candidate c
           WHERE NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunities o WHERE o.opportunity_id=c.id)
           ON CONFLICT (experiment_id, season_id, match_id, schedule_revision, horizon, opportunity_kind)
           DO NOTHING
           RETURNING opportunity_id""",
        payload,
    ).fetchone()

    if inserted is not None:
        conn.execute(
            """INSERT INTO ml_shadow.forecast_opportunity_events (
                 opportunity_id, event_type, reason_code, evidence_sha256
               ) VALUES (%s, 'registered', %s, %s)""",
            (opp_id, f"REGISTERED_{horizon}_{opportunity_kind.upper()}", sched_sha),
        )
    else:
        # A separate statement sees a concurrent winner after ON CONFLICT waited.
        existing = conn.execute(
            """SELECT opportunity_id, experiment_id, season_id, match_id, competition_id,
                      universe, schedule_revision, scheduled_kickoff_at, horizon, opportunity_kind,
                      target_issue_at, window_open_at, eligibility_rule_sha256,
                      schedule_snapshot_sha256, parent_opportunity_id
               FROM ml_shadow.forecast_opportunities
               WHERE experiment_id = %s AND season_id = %s AND match_id = %s
                 AND schedule_revision = %s AND horizon = %s AND opportunity_kind = %s""",
            (exp_id, int(season_id), int(match_id), int(schedule_revision), horizon, opportunity_kind),
        ).fetchone()
        if existing != payload:
            raise DuplicateConflictError(f"Divergent forecast opportunity {opp_id}")
    return dict(status="registered" if inserted else "already_registered", inserted=inserted is not None,
                opportunity_id=opp_id, target_issue_at=target_ts, window_open_at=open_ts)


def record_opportunity_event(
    conn,
    *,
    opportunity_id: UUID | str,
    event_type: str,
    reason_code: str,
    evidence_sha256: bytes | str,
    replacement_opportunity_id: UUID | str | None = None,
    system_id: str | None = None,
) -> int:
    if event_type == "missed" and not system_id:
        raise LedgerValidationError("A missed forecast requires a system_id")
    opp_id = ml_registry.parse_uuid(opportunity_id, field_name="opportunity_id")
    rep_id = (
        ml_registry.parse_uuid(replacement_opportunity_id, field_name="replacement_opportunity_id")
        if replacement_opportunity_id is not None
        else None
    )
    ev_sha = ml_registry.parse_sha256(evidence_sha256, field_name="evidence_sha256")
    row = conn.execute(
        """INSERT INTO ml_shadow.forecast_opportunity_events (
             opportunity_id, event_type, replacement_opportunity_id, reason_code, evidence_sha256, system_id
           ) VALUES (%s, %s, %s, %s, %s, %s)
           RETURNING event_id""",
        (opp_id, event_type, rep_id, reason_code.strip(), ev_sha, system_id),
    ).fetchone()
    return int(row[0])


def forecast_miss(conn, opp, system, reason, *, recorded_evidence=None, rejected_receipt_sha256=None):
    """Append once under the opportunity lock, or read back an already recorded miss.

    Only the original J2 record checksum links a miss to settlement. On replay
    never attach a J2 issue that was absent when the miss was recorded.
    Without a fallback, pin the rejected receipt itself when available.
    """
    oid = opp["opportunity_id"]
    previous = None
    if reason == MISSING_CONFIRMED_XI_FALLBACK and opp["horizon"] == "T60":
        previous = conn.execute(FALLBACK_SQL, dict(oid=oid, system=system, exclude=list(SCHEDULE_EXCLUSIONS))).fetchone()
        if recorded_evidence is not None and previous and previous[1] != recorded_evidence:
            previous = None
    if recorded_evidence is None:
        if previous:
            evidence = previous[1]
        elif rejected_receipt_sha256 is not None:
            evidence = ml_registry.parse_sha256(rejected_receipt_sha256)
        else:
            evidence = _canonical_sha256([str(oid), system, reason, opp["schedule_snapshot_sha256"].hex()])
        record_opportunity_event(conn, opportunity_id=oid, system_id=system, event_type="missed",
                                 reason_code=reason, evidence_sha256=evidence)
    return dict(status="missed", reason_code=reason, opportunity_id=oid,
                operational_fallback_issue_id=previous[0] if previous else None,
                operational_fallback_horizon="J2" if previous else None)


def register_postponement_replacement(
    conn,
    *,
    old_opportunity_id: UUID | str,
    new_schedule_revision: int,
    new_kickoff_at: datetime,
    new_schedule_snapshot_sha256: bytes | str,
    reason_code: str = "KICKOFF_POSTPONED",
    early_tolerance: timedelta | None = None,
) -> dict[str, Any]:
    """Preserve original opportunity history, log postponement, and create linked replacement opportunity."""
    old_id = ml_registry.parse_uuid(old_opportunity_id, field_name="old_opportunity_id")
    old = conn.execute(
        """SELECT experiment_id, season_id, match_id, competition_id, universe,
                  schedule_revision, horizon, opportunity_kind, eligibility_rule_sha256
           FROM ml_shadow.forecast_opportunities
           WHERE opportunity_id = %s""",
        (old_id,),
    ).fetchone()
    if old is None:
        raise LookupError(f"Unknown opportunity_id {old_id}")
    if int(new_schedule_revision) <= int(old[5]):
        raise LedgerValidationError(
            f"new_schedule_revision ({new_schedule_revision}) must exceed old revision ({old[5]})"
        )
    sched_sha = ml_registry.parse_sha256(new_schedule_snapshot_sha256, field_name="new_schedule_snapshot_sha256")

    replacement = register_opportunity(
        conn,
        experiment_id=old[0],
        season_id=int(old[1]),
        match_id=int(old[2]),
        competition_id=int(old[3]),
        universe=old[4],
        schedule_revision=int(new_schedule_revision),
        scheduled_kickoff_at=new_kickoff_at,
        kickoff_precision="exact",
        horizon=old[6],
        opportunity_kind=old[7],
        eligibility_rule_sha256=bytes(old[8]),
        schedule_snapshot_sha256=sched_sha,
        early_tolerance=early_tolerance,
        parent_opportunity_id=old_id,
    )
    record_opportunity_event(
        conn,
        opportunity_id=old_id,
        event_type="postponed",
        replacement_opportunity_id=replacement["opportunity_id"],
        reason_code=reason_code,
        evidence_sha256=sched_sha,
    )
    record_opportunity_event(
        conn,
        opportunity_id=old_id,
        event_type="replaced_by",
        replacement_opportunity_id=replacement["opportunity_id"],
        reason_code=f"REPLACED_BY_REV_{new_schedule_revision}",
        evidence_sha256=sched_sha,
    )
    return replacement


def register_supplemental_confirmed_xi_opportunity(
    conn,
    *,
    primary_t60_opportunity_id: UUID | str,
    confirmed_xi_received_at: datetime,
    evidence_sha256: bytes | str,
) -> dict[str, Any]:
    """Register a separate supplemental confirmed-XI opportunity when official XI arrives after T-60."""
    prim_id = ml_registry.parse_uuid(primary_t60_opportunity_id, field_name="primary_t60_opportunity_id")
    prim = conn.execute(
        """SELECT experiment_id, season_id, match_id, competition_id, universe,
                  schedule_revision, scheduled_kickoff_at, horizon, opportunity_kind,
                  eligibility_rule_sha256, schedule_snapshot_sha256
           FROM ml_shadow.forecast_opportunities
           WHERE opportunity_id = %s""",
        (prim_id,),
    ).fetchone()
    if prim is None:
        raise LookupError(f"Unknown primary opportunity_id {prim_id}")
    if prim[7] != "T60" or prim[8] != "primary":
        raise LedgerValidationError("Supplemental confirmed-XI opportunity must link to a primary T60 opportunity")

    ko = prim[6].astimezone(timezone.utc)
    rec_ts = _require_utc(confirmed_xi_received_at, "confirmed_xi_received_at")
    if rec_ts <= ko - HORIZON_OFFSETS["T60"]:
        raise LedgerValidationError("Supplemental XI must arrive after the primary deadline")
    if rec_ts > ko:
        raise LedgerValidationError("Late confirmed XI received after kickoff cannot open a prematch supplemental opportunity")
    ev_sha = ml_registry.parse_sha256(evidence_sha256, field_name="evidence_sha256")

    supp = register_opportunity(
        conn,
        experiment_id=prim[0],
        season_id=int(prim[1]),
        match_id=int(prim[2]),
        competition_id=int(prim[3]),
        universe=prim[4],
        schedule_revision=int(prim[5]),
        scheduled_kickoff_at=ko,
        kickoff_precision="exact",
        horizon="T60",
        opportunity_kind="supplemental_confirmed_xi",
        eligibility_rule_sha256=bytes(prim[9]),
        schedule_snapshot_sha256=bytes(prim[10]),
        parent_opportunity_id=prim_id,
        target_issue_at=rec_ts,
        window_open_at=rec_ts,
    )
    record_opportunity_event(
        conn,
        opportunity_id=prim_id,
        event_type="late_confirmed_xi_received",
        replacement_opportunity_id=supp["opportunity_id"],
        reason_code="LATE_CONFIRMED_XI_SUPPLEMENTAL",
        evidence_sha256=ev_sha,
    )
    return supp


def confirmed_lineup_digest(cutoff, home, away):
    """Same ordered UTF-8 bytes as apply_forecast_scope. A missing side has no claim."""
    stamp = _require_utc(cutoff, "deadline_at").strftime("%Y-%m-%dT%H:%M:%S.%fZ")
    parts = ["vega:xi:v1", stamp]
    for obs in (home, away):
        parts.append(f"{obs['observation_id']}:{obs['payload_sha256'].hex()}" if obs["admissible"] else "-")
    return hashlib.sha256("|".join(parts).encode("utf-8")).digest()


def resolve_horizon_lineups(
    conn,
    *,
    horizon: str,
    season_id: int,
    match_id: int,
    home_team_id: int,
    away_team_id: int,
    deadline_at: datetime,
    require_published_at: bool = True,
) -> dict[str, Any]:
    """Resolve lineup availability for J-2 (physically excluded) or T-60 (strict dual-side gate)."""
    if horizon == "J2":
        # Physically exclude target-fixture confirmed XI at J-2 — never query lineup_observations.
        return {
            "xi_complete": False,
            "sheets_disjoint": False,
            "home_xi_status": "excluded_j2",
            "away_xi_status": "excluded_j2",
            "home_xi_observation_id": None,
            "away_xi_observation_id": None,
            "home_xi_published_at": None,
            "away_xi_published_at": None,
            "home_xi_received_at": None,
            "away_xi_received_at": None,
            "lineup_snapshot_sha256": EXCLUDED_J2_LINEUP_HASH,
            "fallback_code": None,
            "missing_sources": [],
            "home_starters": (),
            "away_starters": (),
        }
    if horizon != "T60":
        raise LedgerValidationError(f"Unsupported horizon {horizon!r}")

    if not require_published_at:
        raise LedgerValidationError("A confirmed T60 XI requires provider publication evidence")

    home_obs = ml_observations.get_admissible_lineup_as_of(
        conn,
        season_id=season_id,
        match_id=match_id,
        team_id=home_team_id,
        deadline_at=deadline_at,
        require_published_at=require_published_at,
    )
    away_obs = ml_observations.get_admissible_lineup_as_of(
        conn,
        season_id=season_id,
        match_id=match_id,
        team_id=away_team_id,
        deadline_at=deadline_at,
        require_published_at=require_published_at,
    )
    both_ok = bool(home_obs["admissible"] and away_obs["admissible"])
    missing: list[str] = []
    if not home_obs["admissible"]:
        missing.append(f"home_xi:{home_obs['reason']}")
    if not away_obs["admissible"]:
        missing.append(f"away_xi:{away_obs['reason']}")

    snap_sha = confirmed_lineup_digest(deadline_at, home_obs, away_obs)
    return {
        "xi_complete": both_ok,
        # TacticRL requires uniquely assigned substitutes as well as starters.
        # Reuse the two observations whose hashes are bound into this issue.
        "sheets_disjoint": both_ok and set(home_obs["starter_ids"] + home_obs["bench_ids"]).isdisjoint(
            away_obs["starter_ids"] + away_obs["bench_ids"]),
        "home_xi_status": "confirmed" if home_obs["admissible"] else "fallback_missing",
        "away_xi_status": "confirmed" if away_obs["admissible"] else "fallback_missing",
        "home_xi_observation_id": home_obs["observation_id"] if home_obs["admissible"] else None,
        "away_xi_observation_id": away_obs["observation_id"] if away_obs["admissible"] else None,
        "home_xi_published_at": home_obs["provider_published_at"] if home_obs["admissible"] else None,
        "away_xi_published_at": away_obs["provider_published_at"] if away_obs["admissible"] else None,
        "home_xi_received_at": home_obs["collector_received_at"] if home_obs["admissible"] else None,
        "away_xi_received_at": away_obs["collector_received_at"] if away_obs["admissible"] else None,
        "lineup_snapshot_sha256": snap_sha,
        "fallback_code": None if both_ok else MISSING_CONFIRMED_XI_FALLBACK,
        "missing_sources": missing,
        "home_starters": home_obs["starter_ids"] if home_obs["admissible"] else (),
        "away_starters": away_obs["starter_ids"] if away_obs["admissible"] else (),
        # Carry the exact revisions used for the hash. Re-reading player mappings
        # separately could combine evidence from two different provider updates.
        "home_observation": home_obs if home_obs["admissible"] else None,
        "away_observation": away_obs if away_obs["admissible"] else None,
    }


def valid_matchnet_squads(conn, lineup, *, cutoff=None, identity=None, retry=None, inputs=None):
    """Check both sheets, including substitutes, against independent dated links.

    Inference reads the current registry. A writer supplying an identity digest
    also pins the links before publication. A retry may only use prior pins.
    """
    players = []
    sheets = []
    for side in ("home", "away"):
        obs = lineup[side + "_observation"]
        if obs is None:
            continue
        if obs["source"] not in ("opta", "opta_f9") or obs["side"] != side:
            return False
        players.extend(obs["starter_ids"] + obs["bench_ids"])
        sheets.append(obs)
    native = inputs is not None and ("h_starters" in inputs or "a_starters" in inputs)
    if native and len(sheets) != 2:
        return False
    if not players:
        return True  # Explicit missing-XI fallback with no confirmed side.
    if len(set(players)) != len(players):
        return False
    if retry is None:
        mapping = ml_observations.current_opta_players(conn, players)
    else:
        mapping = ml_observations.bound_opta_players(conn, players, identity, retry)
    try:
        for obs in sheets:
            received = obs["collector_received_at"]
            ml_matchnet_inputs.validate_opta_squad(obs, mapping, min(cutoff, received) if cutoff else received)
            if native:
                # The generic ledger may receive an already projected CLI payload.
                starters = inputs.get(obs["side"][0] + "_starters")
                if (not isinstance(starters, (list, tuple)) or len(starters) != 11
                        or any(not isinstance(slot, (list, tuple)) or not slot or slot[0] != mapping[pid][0]
                               for pid, slot in zip(obs["starter_ids"], starters))):
                    return False
        if len({key for key, _ in mapping.values()}) != len(players):
            return False
        if identity is not None and retry is None:
            # Roll back the entire set on a concurrent change or a conflict
            # under this digest, even when the caller returns a pending XI.
            with conn.transaction():
                conn.execute("SELECT ml_shadow.bind_opta_players(%s,%s::integer[])", (identity, players))
                ml_matchnet_inputs.require(ml_observations.bound_opta_players(conn, players, identity) == mapping,
                                           "Conflicting MatchNet XI identity binding")
    except ml_matchnet_inputs.MatchNetFiltrationError:
        return False
    return True


def _json_field(value):
    if isinstance(value, bytes):
        return "\\x" + value.hex()
    if isinstance(value, datetime):
        return _require_utc(value, "timestamp").isoformat()
    if isinstance(value, UUID):
        return str(value)
    return value


def _native_markets(grid):
    markets = ml_grid.derive_grid_markets(grid, asian_handicap_lines=())
    if len(grid) == 11:
        # Preserve Forecast-v4's summation order and its away probability
        # computed by subtraction, down to the last bit.
        markets["p_home"], markets["p_draw"], markets["p_away"] = forecast.outcome(grid)
    return markets


def _require_native_support(candidate):
    if (candidate["grid_rows"] != candidate["grid_cols"]
            or NATIVE_SUPPORT.get(candidate["system_id"]) != (candidate["grid_rows"], candidate["tail_policy"])):
        raise LedgerValidationError("Wrong native grid or tail policy for frozen system")


def _candidate(
    *, opportunity_id: UUID | str, system_id: str, release_id: UUID | str, input_snapshot_id: UUID | str,
    grid: Sequence[Sequence[float]], tail_policy: str, computed_at: datetime,
    latest_observation_at: datetime, latest_available_at: datetime, filter_state_sha256: bytes | str,
    filter_state_uri: str, calibration_sha256: bytes | str, feature_vector_sha256: bytes | str,
    input_manifest_sha256: bytes | str, lineup_info: Mapping[str, Any],
    fallback_code: str | None = None, fallback_model_id: str | None = None, coverage_flags: int = 0,
    missing_sources: Sequence[str] = (), writer_version: str = WRITER_VERSION,
) -> dict:
    """The candidate has no authority over issued_at, scope or the final record digest."""
    oid = ml_registry.parse_uuid(opportunity_id)
    system = system_id.strip()
    payload, grid_hash, n = ml_grid.encode_score_grid(grid)
    markets = _native_markets(grid)
    data = dict(
        issue_id=deterministic_issue_id(opportunity_id=oid, system_id=system),
        opportunity_id=oid, system_id=system, release_id=ml_registry.parse_uuid(release_id),
        input_snapshot_id=ml_registry.parse_uuid(input_snapshot_id),
        computed_at=_require_utc(computed_at, "computed_at"),
        latest_observation_at=_require_utc(latest_observation_at, "latest_observation_at"),
        latest_available_at=_require_utc(latest_available_at, "latest_available_at"),
        filter_state_sha256=ml_registry.parse_sha256(filter_state_sha256), filter_state_uri=filter_state_uri,
        calibration_sha256=ml_registry.parse_sha256(calibration_sha256),
        feature_vector_sha256=ml_registry.parse_sha256(feature_vector_sha256),
        input_manifest_sha256=ml_registry.parse_sha256(input_manifest_sha256),
        lineup_snapshot_sha256=ml_registry.parse_sha256(lineup_info["lineup_snapshot_sha256"]),
        fallback_code=fallback_code if fallback_code is not None else lineup_info.get("fallback_code"),
        fallback_model_id=fallback_model_id, coverage_flags=int(coverage_flags),
        missing_sources=list(missing_sources or lineup_info.get("missing_sources", ())),
        grid_payload=payload, grid_sha256=grid_hash, grid_format=ml_grid.GRID_FORMAT, grid_rows=n,
        grid_cols=n, tail_policy=tail_policy, axis_order=ml_grid.AXIS_ORDER,
        idempotency_key=f"{oid}:{system}", writer_version=writer_version,
    )
    _require_native_support(data)
    for side in ("home", "away"):
        data[side + "_xi_status"] = lineup_info[side + "_xi_status"]
        for field in ("_xi_published_at", "_xi_received_at", "_xi_observation_id"):
            data[side + field] = lineup_info.get(side + field)
        if (data[side + "_xi_status"] == "confirmed") != (data[side + "_xi_observation_id"] is not None):
            raise LedgerValidationError(f"Invalid confirmed lineup evidence: {side}_xi_observation_id")
    for field in ("p_home", "p_draw", "p_away", "p_over_25", "p_btts", "expected_home_goals", "expected_away_goals"):
        data[field] = markets[field]
    return data


def _opportunity(conn, candidate):
    from psycopg.rows import dict_row

    oid = candidate["opportunity_id"]
    # Same lock order as migration 234. A waiting worker must see the winner
    # before snapshot registration or attempting publication.
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s::text,234))", (oid,))
    with conn.cursor(row_factory=dict_row) as cur:
        opp = cur.execute(
            """SELECT o.*, e.challenger_system_id,e.incumbent_system_id,
                      e.challenger_release_id,e.incumbent_release_id,
                      CASE WHEN o.opportunity_kind='primary' THEN o.target_issue_at
                           ELSE o.scheduled_kickoff_at END deadline,
                      EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                        WHERE ev.opportunity_id=o.opportunity_id AND (ev.system_id IS NULL OR ev.system_id=%s)
                          AND ev.event_type NOT IN ('registered','late_confirmed_xi_received')) AS closed
               FROM ml_shadow.forecast_opportunities o JOIN ml_shadow.forecast_experiments e USING(experiment_id)
               WHERE o.opportunity_id=%s""", (candidate["system_id"], oid)).fetchone()
    if not opp:
        raise LookupError(f"Unknown forecast opportunity {oid}")
    return opp


def _existing(conn, opp, candidate):
    from psycopg.rows import dict_row

    with conn.cursor(row_factory=dict_row) as cur:
        return cur.execute(
            """SELECT i.*, s.identity_map_sha256, s.source_manifest_sha256, s.source_manifest_uri
               FROM ml_shadow.forecast_issues i JOIN ml_shadow.input_snapshots s ON s.snapshot_id=i.input_snapshot_id
               WHERE i.system_id=%s AND (i.opportunity_id=%s OR
                   (%s AND i.is_canonical_primary AND i.experiment_id=%s AND i.season_id=%s
                    AND i.match_id=%s AND i.horizon=%s))""",
            (candidate["system_id"], opp["opportunity_id"], opp["opportunity_kind"] == "primary",
             opp["experiment_id"], opp["season_id"], opp["match_id"], opp["horizon"]),
        ).fetchone()


def _check_window(window, stamp):
    if stamp < window["window_open_at"]:
        raise LedgerValidationError("Forecast precedes window_open_at")
    if stamp > window["deadline"]:
        raise LedgerValidationError("Forecast completed after the issuance deadline")


def _scope(opp):
    # Preserve the original wire format and path on revision one.
    extra = {"replacement_id": str(opp["opportunity_id"])} if opp["schedule_revision"] > 1 else {}
    return dict(**extra, experiment_id=str(opp["experiment_id"]), fixture=f"{opp['season_id']}-{opp['match_id']}",
                horizon=opp["horizon"], opportunity_kind=opp["opportunity_kind"])


def _bind(conn, opp, data, inputs, identity, archive, lineup_info):
    system = data["system_id"]
    challenger = system == opp["challenger_system_id"]
    if system not in (opp["challenger_system_id"], opp["incumbent_system_id"]) or data["release_id"] != (
        opp["challenger_release_id"] if challenger else opp["incumbent_release_id"]
    ):
        raise LedgerValidationError("Release and system do not match frozen experiment")
    if challenger != (system == CHALLENGER_SYSTEM_ID):
        raise LedgerValidationError("System does not match frozen challenger or incumbent role")
    if opp["closed"]:
        raise LedgerValidationError("Opportunity closed for this system")
    if not data["filter_state_uri"].strip() or data["filter_state_uri"].lower().startswith("inline:"):
        raise LedgerValidationError("A durable filter state URI is required")
    release = ml_registry.verify_release_permitted(conn, data["release_id"], "prospective_shadow")
    observed = data["latest_observation_at"]
    available = data["latest_available_at"]
    if max(observed, available) > data["computed_at"] or data["computed_at"] > datetime.now(timezone.utc):
        raise LedgerValidationError("Inputs must be available by computation, before issuance")
    schedule = ml_observations.get_latest_schedule_as_of(
        conn, season_id=opp["season_id"], match_id=opp["match_id"], as_of=datetime.now(timezone.utc))
    if (not schedule or schedule["schedule_hash"] != opp["schedule_snapshot_sha256"]
            or schedule["schedule_revision"] != opp["schedule_revision"] or schedule["status"] != "not_started"
            or schedule["scheduled_kickoff_at"] != opp["scheduled_kickoff_at"]):
        raise LedgerValidationError("Inactive or superseded fixture")
    for field in ("match_id", "season_id", "horizon", "home_team_id", "away_team_id"):
        expected = opp[field] if field in opp else schedule[field]
        if field in inputs and str(inputs[field]) != str(expected):
            raise LedgerValidationError(f"Input {field} disagrees with the frozen fixture")
    if "kickoff" in inputs:
        try:
            kickoff = datetime.fromisoformat(inputs["kickoff"])
        except (ValueError, TypeError) as exc:
            raise LedgerValidationError("Invalid input kickoff") from exc
        if _require_utc(kickoff, "kickoff") != opp["scheduled_kickoff_at"]:
            raise LedgerValidationError("Input kickoff disagrees with the frozen fixture")
    # Re-resolve the actual evidence, including missing publication, withdrawal
    # and player identity checks. A caller-provided 'confirmed' label is insufficient.
    lineup = resolve_horizon_lineups(
        conn, horizon=opp["horizon"], season_id=opp["season_id"], match_id=opp["match_id"],
        home_team_id=schedule["home_team_id"], away_team_id=schedule["away_team_id"], deadline_at=available)
    if opp["horizon"] == "T60" and (challenger or release["program"] == "m2_matchnet"):
        if not valid_matchnet_squads(conn, lineup, cutoff=min(observed, available), identity=identity, inputs=inputs):
            raise LedgerValidationError("MatchNet requires disjoint, fully mapped Opta squads")
        if (not lineup["xi_complete"] and (lineup["home_observation"] or lineup["away_observation"])
                and data["fallback_code"] != MISSING_CONFIRMED_XI_FALLBACK):
            raise LedgerValidationError("Partial MatchNet XI requires the missing-XI fallback")
    for field in ("lineup_snapshot_sha256", "home_xi_observation_id", "away_xi_observation_id",
                  "home_xi_status", "away_xi_status", "home_xi_received_at",
                  "away_xi_received_at", "home_xi_published_at", "away_xi_published_at"):
        if lineup[field] != data[field]:
            raise LedgerValidationError(f"Invalid confirmed lineup evidence: {field}")
    for side in ("home", "away"):
        observation = side + "_observation"
        if observation in lineup_info and lineup_info[observation] != lineup.get(observation):
            raise LedgerValidationError(f"Invalid confirmed lineup evidence: {observation}")
        starters = side + "_starters"
        if starters in inputs and (not isinstance(inputs[starters], (list, tuple))
                                   or tuple(inputs[starters]) != tuple(lineup[starters])):
            raise LedgerValidationError(f"Invalid confirmed lineup evidence: {starters}")
    if opp["opportunity_kind"] != "primary" and not lineup["xi_complete"]:
        raise LedgerValidationError("Supplemental issuance requires both XIs")
    if lineup["fallback_code"] and not data["fallback_code"]:
        raise LedgerValidationError("Missing XI requires explicit operational fallback")
    if opp["horizon"] == "J2" and any(k in inputs for k in (
            "h_starters", "a_starters", "home_starters", "away_starters", "xi_published")):
        raise LedgerValidationError("Target XI forbidden at J2")
    if _canonical_sha256(inputs) != data["input_manifest_sha256"]:
        raise LedgerValidationError("Input manifest checksum mismatch")
    binding = register_forecast_input(
        conn, archive=archive, inputs=inputs, identity=identity, opportunity=opp,
        release_id=data["release_id"], input_snapshot_id=data["input_snapshot_id"],
        observed=observed, available=available, lineup_info=lineup)
    return dict(binding, candidate={k: _json_field(v) for k, v in data.items()})


def register_forecast_input(conn, *, archive, inputs, identity, opportunity, release_id,
                            input_snapshot_id, observed, available, lineup_info):
    """Precommit the same immutable source binding for a runner that publishes during inference.

    Receipt recovery (238) requires the snapshot to exist at publication time.
    Return its immutable binding so the publisher can sign even if the mirror
    connection is lost during inference. The verifier checks it on admission.
    """
    digest, uri = archive_input(archive, inputs)
    revision = f"{opportunity['opportunity_id']}/{release_id}"
    published = max((t for t in (lineup_info["home_xi_published_at"], lineup_info["away_xi_published_at"]) if t),
                    default=None)
    inventory = dict(forecast_input=dict(source_revision=revision, content_sha256=digest.hex(), uri=uri,
                                         latest_event_at=_json_field(observed), latest_received_at=_json_field(available),
                                         latest_published_at=_json_field(published)), identity_map_sha256=identity.hex())
    source_hash, source_uri = archive_input(archive, inventory)
    ml_registry.register_input_snapshot(conn, ml_registry.InputSnapshotSpec(
        snapshot_id=input_snapshot_id, as_of=max(observed, available), observation_cutoff=observed,
        identity_map_sha256=identity, source_manifest_sha256=source_hash, source_manifest_uri=source_uri,
        sources=(ml_registry.SnapshotSourceSpec("forecast_input", revision, digest, latest_event_at=observed,
                                               latest_published_at=published, latest_received_at=available),)))
    return dict(**_scope(opportunity), window_open_at=opportunity["window_open_at"], deadline=opportunity["deadline"],
                identity_map_sha256=identity.hex(), source_manifest_sha256=source_hash.hex(), source_manifest_uri=source_uri)


def prepare_forecast(conn, *, archive: ExternalReceiptArchive, input_manifest: Mapping[str, Any],
                     identity_map_sha256: bytes | str, **prediction) -> dict:
    """Bind immutable input evidence before the external publisher takes over."""
    data = _candidate(**prediction)
    identity = ml_registry.parse_sha256(identity_map_sha256)
    with conn.transaction():
        opp = _opportunity(conn, data)
        if stored := _existing(conn, opp, data):
            try:
                _duplicate(archive, opp, data, input_manifest, identity, stored)
            except DuplicateConflictError:
                log.error("Conflicting preparation for %s", data["idempotency_key"])
                raise
            return dict(**_scope(opp), window_open_at=opp["window_open_at"], deadline=opp["deadline"],
                        identity_map_sha256=identity.hex(), source_manifest_sha256=stored["source_manifest_sha256"].hex(),
                        source_manifest_uri=stored["source_manifest_uri"],
                        candidate={k: _json_field(v) for k, v in data.items()})
        return _bind(conn, opp, data, input_manifest, identity, archive, prediction["lineup_info"])


def _publish(prepared, archive, stamp, record_sha=None):
    _require_native_support(prepared["candidate"])
    _check_window(prepared, stamp)
    record = {k: v for k, v in prepared.items() if k not in ("window_open_at", "deadline")}
    record.update(issued_at=_json_field(stamp), record_sha256=record_sha.hex() if record_sha else None)
    return write_receipt(archive, record)


def _archived_retry(archive, prepared):
    """Only absence of the receipt itself authorizes first publication."""
    key = lookup_receipt_key(archive, prepared)
    try:
        record, raw = read_receipt(archive, key)
    except FileNotFoundError:
        return None
    changed = _changed_fields(prepared["candidate"], record["candidate"])
    for field in ("identity_map_sha256", "source_manifest_sha256", "source_manifest_uri"):
        if field in prepared and prepared[field] != record[field]:
            changed.append(field)
    if changed:
        log.error("Conflicting archived forecast %s (%s)", key, ", ".join(changed))
        raise DuplicateConflictError("Divergent archived forecast: " + ", ".join(changed))
    return dict(status="duplicate_noop", issued_at=datetime.fromisoformat(record["issued_at"]),
                receipt_key=key, receipt_sha256=hashlib.sha256(raw).digest(), receipt_uri=archive.uri(key))


def publish_external_forecast(prepared: dict, *, archive: ExternalReceiptArchive) -> dict:
    """Stamp the completed candidate on the trusted publisher, independently of mirror availability."""
    if retry := _archived_retry(archive, prepared):
        return retry
    stamp = datetime.now(timezone.utc)
    if datetime.fromisoformat(prepared["candidate"]["computed_at"]) > stamp:
        raise LedgerValidationError("Computation cannot follow issuance")
    try:
        return dict(status="archived", issued_at=stamp, **_publish(prepared, archive, stamp))
    except ArchiveIntegrityError:
        # Another publisher may have won the atomic create in the meantime.
        if retry := _archived_retry(archive, prepared):
            return retry
        raise


def reconcile_archived_receipt_to_ledger(conn, *, archive: ExternalReceiptArchive, receipt_key: str,
                                         opportunity_id=None) -> dict:
    """Mirror an authenticated publication under vega_ml_receipt_verifier, even after its deadline."""
    import psycopg

    record, raw = read_receipt(archive, receipt_key)
    # A primary archive key spans schedule revisions. Never attribute a
    # different opportunity's receipt (or its rejection) to this revision.
    if opportunity_id is not None and record["candidate"]["opportunity_id"] != str(opportunity_id):
        raise ArchiveIntegrityError("Receipt belongs to another forecast opportunity")
    try:
        with conn.transaction():
            try:
                row = conn.execute("""SELECT issue_id,issued_at,grid_sha256,record_sha256,inserted
                                      FROM ml_shadow.admit_forecast_issue(%s::bytea)""", (raw,)).fetchone()
            except psycopg.errors.CheckViolation as exc:
                if reason := _receipt_rejection(exc.diag):
                    raise ReceiptRejected(reason, hashlib.sha256(raw).digest()) from exc
                raise
            if (row[1] != datetime.fromisoformat(record["issued_at"])
                    or _json_field(row[2]) != record["candidate"]["grid_sha256"]):
                raise ArchiveIntegrityError("Mirror timestamp or grid checksum mismatch")
    except psycopg.errors.UniqueViolation as exc:
        log.error("Conflicting archived forecast %s", receipt_key)
        raise DuplicateConflictError(receipt_key) from exc
    return dict(status="reconciled" if row[4] else "duplicate_noop", issue_id=row[0], issued_at=row[1],
                grid_sha256=row[2], record_sha256=row[3], receipt_sha256=hashlib.sha256(raw).digest())


def _attempt(conn, data, worker, number, started, outcome, issue_id=None, error=None):
    finished = max(started, datetime.now(timezone.utc))
    conn.execute(
        """INSERT INTO ml_shadow.forecast_attempts(
           opportunity_id,system_id,release_id,worker_id,attempt_no,started_at,finished_at,duration_ms,
           outcome,issue_id,error_code) VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
        (data["opportunity_id"], data["system_id"], data["release_id"] if not error else None,
         worker, number, started, finished, int((finished-started).total_seconds()*1000), outcome, issue_id, error))


def _changed_fields(data, stored):
    # Compute time, build label and worker identity may change on redelivery.
    return [key for key, value in data.items()
            if key not in ("computed_at", "writer_version") and value != stored[key]]


def _duplicate(archive, opp, data, inputs, identity, stored):
    changed = _changed_fields(data, stored)
    if identity != stored["identity_map_sha256"]:
        changed.append("identity_map_sha256")
    if _canonical_sha256(inputs) != stored["input_manifest_sha256"]:
        changed.append("canonical_input")
    if changed:
        raise DuplicateConflictError("Divergent forecast: " + ", ".join(changed))
    key = lookup_receipt_key(archive, dict(**_scope(opp), candidate=data))
    record, raw = read_receipt(archive, key)
    _check_record(record, stored)
    return dict(status="duplicate_noop", receipt_key=key, receipt_sha256=hashlib.sha256(raw).digest(),
                receipt_uri=archive.uri(key), **{k: stored[k] for k in (
                    "issue_id", "issued_at", "record_sha256", "grid_sha256", "input_manifest_sha256", "fallback_code")})


def issue_forecast(
    conn, *, archive: ExternalReceiptArchive, input_manifest: Mapping[str, Any], identity_map_sha256: bytes | str,
    issued_at: datetime | None = None, worker_id: str = "worker-local", attempt_no: int = 1, **prediction,
) -> dict:
    """Publish through 234. A legacy caller clock is only an additional rejection check.

    Log alarms even when an enclosing application transaction will roll back.
    Write the attempt and any miss before raising to an autocommit caller.
    """
    import psycopg

    start = datetime.now(timezone.utc)
    data = _candidate(**prediction)
    identity = ml_registry.parse_sha256(identity_map_sha256)
    failure = None
    with conn.transaction():
        opp = _opportunity(conn, data)
        stored = _existing(conn, opp, data)
        try:
            if stored:
                result = _duplicate(archive, opp, data, input_manifest, identity, stored)
            elif retry := _archived_retry(archive, dict(
                    **_scope(opp), candidate={k: _json_field(v) for k, v in data.items()},
                    identity_map_sha256=identity.hex())):
                if _canonical_sha256(input_manifest) != data["input_manifest_sha256"]:
                    raise DuplicateConflictError("Divergent archived input manifest")
                # The authenticated receipt is already out. A regular writer
                # must neither re-stamp it nor close the key with a miss.
                _attempt(conn, data, worker_id, attempt_no, start, retry["status"])
                return dict(retry, issue_id=data["issue_id"], grid_sha256=data["grid_sha256"],
                            input_manifest_sha256=data["input_manifest_sha256"], mirror_pending=True)
            else:
                _check_window(opp, datetime.now(timezone.utc))
                if data["computed_at"] > opp["deadline"]:
                    raise LedgerValidationError("Computation finished after the issuance deadline")
                if issued_at is not None:
                    _check_window(opp, _require_utc(issued_at, "issued_at"))
                prepared = _bind(conn, opp, data, input_manifest, identity, archive, prediction["lineup_info"])
                _check_window(opp, datetime.now(timezone.utc))
                try:
                    with conn.transaction():
                        issue_id, stamp, record_sha = conn.execute(
                            """SELECT issue_id,issued_at,record_sha256 FROM ml_shadow.admit_forecast_issue(
                                   jsonb_populate_record(NULL::ml_shadow.forecast_issues,%s::jsonb))""",
                            (json.dumps(prepared["candidate"], allow_nan=False),)).fetchone()
                        evidence = _publish(prepared, archive, stamp, record_sha)
                        result = dict(status="fallback_issued" if data["fallback_code"] else "issued",
                                      issue_id=issue_id, issued_at=stamp, record_sha256=record_sha,
                                      grid_sha256=data["grid_sha256"], fallback_code=data["fallback_code"],
                                      input_manifest_sha256=data["input_manifest_sha256"], **evidence)
                except psycopg.errors.UniqueViolation as exc:
                    winner = _existing(conn, opp, data)
                    if not winner:
                        raise DuplicateConflictError("Unrelated issue key collision") from exc
                    result = _duplicate(archive, opp, data, input_manifest, identity, winner)
                except psycopg.errors.CheckViolation as exc:
                    raise LedgerValidationError(exc.diag.message_primary) from exc
            _attempt(conn, data, worker_id, attempt_no, start, result["status"], result["issue_id"])
            return result
        except DuplicateConflictError as exc:
            log.error("Duplicate forecast conflict %s release=%s: %s", data["idempotency_key"], data["release_id"], exc)
            _attempt(conn, data, worker_id, attempt_no, start, "failed", error="DUPLICATE_CONFLICT")
            failure = exc
        except LedgerValidationError as exc:
            late = conn.execute("SELECT clock_timestamp() > %s", (opp["deadline"],)).fetchone()[0]
            if late and not opp["closed"] and not stored and data["system_id"] in (
                    opp["challenger_system_id"], opp["incumbent_system_id"]):
                record_opportunity_event(conn, opportunity_id=data["opportunity_id"], system_id=data["system_id"],
                                         event_type="missed", reason_code="DEADLINE_EXCEEDED",
                                         evidence_sha256=data["grid_sha256"])
            _attempt(conn, data, worker_id, attempt_no, start, "failed",
                     error="DEADLINE_EXCEEDED" if late else "INVALID_FORECAST")
            failure = exc
    raise failure


def compute_frozen_forecast_v4_grid(
    *,
    model: Mapping[str, Any],
    home_elo: float,
    away_elo: float,
    neutral: bool = False,
    home_scale: float = 1.0,
    away_scale: float = 1.0,
    rho: float | None = None,
    lineup_home_delta_elo: float = 0.0,
    lineup_away_delta_elo: float = 0.0,
) -> tuple[tuple[float, ...], ...]:
    """Compute the frozen production `Forecast-v4` native 11x11 score grid (`0..10+` tail lumped)."""
    eff_rho = float(model["rho"]) if rho is None else float(rho)
    _, _, grid = forecast.forecast_grid_with(
        model, (eff_rho, float(home_scale), float(away_scale)),
        float(home_elo) + float(lineup_home_delta_elo),
        float(away_elo) + float(lineup_away_delta_elo),
        neutral,
    )
    return ml_grid.validate_score_grid(grid, expected_size=11)


def issue_frozen_incumbent(
    conn,
    *,
    opportunity_id: UUID | str,
    release_id: UUID | str,
    input_snapshot_id: UUID | str,
    model: Mapping[str, Any],
    home_elo: float,
    away_elo: float,
    home_team_id: int,
    away_team_id: int,
    issued_at: datetime | None = None,
    archive: ExternalReceiptArchive,
    identity_map_sha256: bytes | str,
    latest_observation_at: datetime,
    latest_available_at: datetime,
    neutral: bool = False,
    home_scale: float = 1.0,
    away_scale: float = 1.0,
    rho: float | None = None,
    confirmed_xi_home_delta_elo: float = 0.0,
    confirmed_xi_away_delta_elo: float = 0.0,
    system_id: str = INCUMBENT_SYSTEM_ID,
    worker_id: str = "worker-incumbent",
    attempt_no: int = 1,
    require_published_at: bool = True,
) -> dict[str, Any]:
    """Issue a frozen `Forecast-v4` native 11x11 forecast for a J-2 or T-60 opportunity."""
    opp_id = ml_registry.parse_uuid(opportunity_id, field_name="opportunity_id")
    opp = conn.execute(
        """SELECT season_id, match_id, horizon, target_issue_at
           FROM ml_shadow.forecast_opportunities
           WHERE opportunity_id = %s""",
        (opp_id,),
    ).fetchone()
    if opp is None:
        raise LookupError(f"Unknown opportunity_id {opp_id}")
    season_id, match_id, horizon = int(opp[0]), int(opp[1]), opp[2]

    lineup_info = resolve_horizon_lineups(
        conn,
        horizon=horizon,
        season_id=season_id,
        match_id=match_id,
        home_team_id=home_team_id,
        away_team_id=away_team_id,
        deadline_at=latest_available_at,
        require_published_at=require_published_at,
    )

    use_xi = horizon == "T60" and lineup_info["xi_complete"]
    h_delta = float(confirmed_xi_home_delta_elo) if use_xi else 0.0
    a_delta = float(confirmed_xi_away_delta_elo) if use_xi else 0.0

    grid = compute_frozen_forecast_v4_grid(
        model=model,
        home_elo=home_elo,
        away_elo=away_elo,
        neutral=neutral,
        home_scale=home_scale,
        away_scale=away_scale,
        rho=rho,
        lineup_home_delta_elo=h_delta,
        lineup_away_delta_elo=a_delta,
    )

    state_payload = {
        "model": {
            "home": [float(model["home"][0]), float(model["home"][1])],
            "away": [float(model["away"][0]), float(model["away"][1])],
            "rho": float(model["rho"]) if rho is None else float(rho),
        },
        "home_elo": float(home_elo),
        "away_elo": float(away_elo),
        "neutral": bool(neutral),
        "home_scale": float(home_scale),
        "away_scale": float(away_scale),
        "lineup_home_delta_elo": h_delta,
        "lineup_away_delta_elo": a_delta,
    }
    state_sha, state_uri = archive_input(archive, state_payload)
    cal_sha = _canonical_sha256({"incumbent": "forecast-v4", "rho": state_payload["model"]["rho"]})
    fv_sha = _canonical_sha256({"horizon": horizon, "state": state_payload, "lineup_sha": lineup_info["lineup_snapshot_sha256"].hex()})
    inputs = {"horizon": horizon, "match_id": match_id, "state": state_payload,
              "home_team_id": home_team_id, "away_team_id": away_team_id}
    if horizon == "T60":
        inputs.update(home_starters=lineup_info["home_starters"], away_starters=lineup_info["away_starters"])

    return issue_forecast(
        conn,
        opportunity_id=opp_id,
        system_id=system_id,
        release_id=release_id,
        input_snapshot_id=input_snapshot_id,
        grid=grid,
        tail_policy="tail_bin_lumped",
        issued_at=issued_at,
        computed_at=datetime.now(timezone.utc),
        archive=archive,
        identity_map_sha256=identity_map_sha256,
        latest_observation_at=latest_observation_at,
        latest_available_at=latest_available_at,
        filter_state_sha256=state_sha,
        filter_state_uri=state_uri,
        calibration_sha256=cal_sha,
        feature_vector_sha256=fv_sha,
        input_manifest=inputs,
        input_manifest_sha256=_canonical_sha256(inputs),
        lineup_info=lineup_info,
        fallback_code=lineup_info["fallback_code"],
        fallback_model_id=("forecast-v4-no-xi" if lineup_info["fallback_code"] else None),
        coverage_flags=(0 if use_xi or horizon == "J2" else 1),
        missing_sources=lineup_info["missing_sources"],
        worker_id=worker_id,
        attempt_no=attempt_no,
    )


def _check_record(record, stored):
    if (datetime.fromisoformat(record["issued_at"]) != stored["issued_at"]
            or record["record_sha256"] not in (None, stored["record_sha256"].hex())
            or record["identity_map_sha256"] != stored["identity_map_sha256"].hex()
            or record["source_manifest_sha256"] != stored["source_manifest_sha256"].hex()
            or record["source_manifest_uri"] != stored["source_manifest_uri"]
            or any(_json_field(stored[k]) != v for k, v in record["candidate"].items())):
        raise ArchiveIntegrityError("Receipt disagrees with ledger provenance")


def verify_deterministic_replay(
    conn, *, issue_id: UUID | str, replayed_grid: Sequence[Sequence[float]],
    archive: ExternalReceiptArchive, tol: float = 1e-12,
) -> dict[str, Any]:
    """Independently verify the PG18 record, archived input, receipt and every native grid byte."""
    from psycopg.rows import dict_row

    iid = ml_registry.parse_uuid(issue_id)
    with conn.transaction(), conn.cursor(row_factory=dict_row) as cur:
        # Match apply_forecast_scope's canonical PostgreSQL rendering. Roll
        # back the local settings even inside a caller's existing transaction.
        with conn.transaction(force_rollback=True):
            cur.execute("SET LOCAL TimeZone='UTC'")
            cur.execute("SET LOCAL bytea_output='hex'")
            cur.execute("SET LOCAL extra_float_digits=3")
            row = cur.execute(
                """SELECT i.*,o.opportunity_kind,o.schedule_revision,s.identity_map_sha256,s.source_manifest_sha256,s.source_manifest_uri,
                          (to_jsonb(i)-'record_sha256')::text AS wire,
                          CASE WHEN i.home_xi_observation_id IS NULL AND i.away_xi_observation_id IS NULL THEN
                            (to_jsonb(i)-'record_sha256'-'home_xi_observation_id'-'away_xi_observation_id')::text
                          END AS pre_241_wire
                   FROM ml_shadow.forecast_issues i
                   JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
                   JOIN ml_shadow.input_snapshots s ON s.snapshot_id=i.input_snapshot_id
                   WHERE i.issue_id=%s""", (iid,)).fetchone()
    if not row:
        raise LookupError(f"Unknown issue_id {iid}")
    # Migration 241 appended two nullable columns. An immutable older
    # issue commits to the original composite, with neither field present.
    if not any(w and hashlib.sha256(w.encode()).digest() == row["record_sha256"]
               for w in (row["wire"], row["pre_241_wire"])):
        raise ReplayMismatchError(f"Record checksum mismatch for {iid}")
    key = lookup_receipt_key(archive, dict(**_scope(row), candidate=row))
    record, raw = read_receipt(archive, key)
    _check_record(record, row)
    payload, grid_hash, n = ml_grid.encode_score_grid(replayed_grid, expected_size=row["grid_rows"])
    if payload != row["grid_payload"] or grid_hash != row["grid_sha256"]:
        raise ReplayMismatchError(f"Replay grid mismatch for issue {iid}")
    markets = _native_markets(replayed_grid)
    for name in ("p_home", "p_draw", "p_away", "p_over_25", "p_btts", "expected_home_goals", "expected_away_goals"):
        if abs(row[name] - markets[name]) > tol:
            raise ReplayMismatchError(f"Replay market {name} mismatch for {iid}")
    receipt_hash = hashlib.sha256(raw).hexdigest()
    result = dict(verified=True, issue_id=str(iid), grid_size=n, grid_sha256=grid_hash.hex(),
                  record_sha256=row["record_sha256"].hex(), receipt_sha256=receipt_hash)
    put_verified(archive, f"replay-results/{receipt_hash}.json", ml_registry.canonical_manifest_bytes(result))
    return dict(result, issue_id=iid)


# ---------------------------------------------------------------------------
# Evaluator-only ingestion, scoring, denominators & daily digest (vega_ml_evaluator)
# ---------------------------------------------------------------------------


def record_match_outcome(
    conn,
    *,
    season_id: int,
    match_id: int,
    source: str,
    status: str,
    home_goals_90: int | None,
    away_goals_90: int | None,
    regulation_complete: bool,
    observed_at: datetime,
) -> dict[str, Any]:
    """Append a versioned regulation-time outcome under `vega_ml_evaluator` (deduplicated by hash)."""
    obs = _require_utc(observed_at, "observed_at")
    src_hash = _canonical_sha256({
        "season_id": int(season_id),
        "match_id": int(match_id),
        "source": source.strip(),
        "status": status.strip(),
        "home_goals_90": home_goals_90,
        "away_goals_90": away_goals_90,
        "regulation_complete": bool(regulation_complete),
    })
    latest = conn.execute(
        """SELECT outcome_id, outcome_revision, source_hash
           FROM ml_shadow.match_outcomes
           WHERE season_id = %s AND match_id = %s
           ORDER BY outcome_revision DESC
           LIMIT 1""",
        (int(season_id), int(match_id)),
    ).fetchone()
    if latest is not None and bytes(latest[2]) == src_hash:
        return {"inserted": False, "outcome_id": int(latest[0]), "outcome_revision": int(latest[1])}
    next_rev = 1 if latest is None else int(latest[1]) + 1
    row = conn.execute(
        """INSERT INTO ml_shadow.match_outcomes (
             season_id, match_id, outcome_revision, source, status,
             home_goals_90, away_goals_90, regulation_complete, observed_at, source_hash
           ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           RETURNING outcome_id, outcome_revision""",
        (
            int(season_id),
            int(match_id),
            next_rev,
            source.strip(),
            status.strip(),
            home_goals_90,
            away_goals_90,
            bool(regulation_complete),
            obs,
            src_hash,
        ),
    ).fetchone()
    return {"inserted": True, "outcome_id": int(row[0]), "outcome_revision": int(row[1])}


def record_benchmark_odds(
    conn,
    *,
    season_id: int,
    match_id: int,
    horizon: str,
    bookmaker: str,
    captured_at: datetime,
    odds_home: float,
    odds_draw: float,
    odds_away: float,
) -> dict[str, Any]:
    """Append an evaluation-only bookmaker odds snapshot with exact no-vig implied probabilities."""
    if min(odds_home, odds_draw, odds_away) <= 1.0:
        raise LedgerValidationError("Decimal odds must be strictly > 1.0")
    cap = _require_utc(captured_at, "captured_at")
    inv_h, inv_d, inv_a = 1.0 / float(odds_home), 1.0 / float(odds_draw), 1.0 / float(odds_away)
    overround = inv_h + inv_d + inv_a
    p_h, p_d, p_a = inv_h / overround, inv_d / overround, inv_a / overround
    shash = _canonical_sha256({
        "season_id": int(season_id),
        "match_id": int(match_id),
        "horizon": horizon,
        "bookmaker": bookmaker.strip(),
        "captured_at": cap.isoformat(),
        "odds": [float(odds_home), float(odds_draw), float(odds_away)],
    })
    key = (int(season_id), int(match_id), horizon, bookmaker.strip(), cap)
    payload = (float(odds_home), float(odds_draw), float(odds_away), p_h, p_d, p_a, overround, shash)
    row = conn.execute(
        """INSERT INTO ml_shadow.forecast_benchmark_odds (
             season_id, match_id, horizon, bookmaker, captured_at,
             odds_home, odds_draw, odds_away,
             p_home_novig, p_draw_novig, p_away_novig, overround, source_hash
           ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (season_id, match_id, horizon, bookmaker, captured_at) DO NOTHING
           RETURNING benchmark_id""",
        key + payload,
    ).fetchone()
    if row is None:
        existing = conn.execute("""
            SELECT odds_home, odds_draw, odds_away, p_home_novig, p_draw_novig, p_away_novig, overround, source_hash
            FROM ml_shadow.forecast_benchmark_odds
            WHERE season_id=%s AND match_id=%s AND horizon=%s AND bookmaker=%s AND captured_at=%s""", key).fetchone()
        if existing != payload:
            raise DuplicateConflictError(f"Divergent benchmark odds for {key}")
    return {"inserted": row is not None, "benchmark_id": int(row[0]) if row else None, "overround": overround}


def record_benchmark_prediction(
    conn,
    *,
    season_id: int,
    match_id: int,
    horizon: str,
    provider: str,
    captured_at: datetime,
    p_home: float,
    p_draw: float,
    p_away: float,
    p_over_25: float | None = None,
    p_btts: float | None = None,
) -> dict[str, Any]:
    """Append an evaluation-only external prediction system snapshot (e.g. PannaData)."""
    cap = _require_utc(captured_at, "captured_at")
    if abs((p_home + p_draw + p_away) - 1.0) > 1e-6:
        raise LedgerValidationError("Benchmark 1X2 probabilities must sum to 1.0 within 1e-6")
    p_over_25 = None if p_over_25 is None else float(p_over_25)
    p_btts = None if p_btts is None else float(p_btts)
    shash = _canonical_sha256({
        "season_id": int(season_id),
        "match_id": int(match_id),
        "horizon": horizon,
        "provider": provider.strip(),
        "captured_at": cap.isoformat(),
        "probs": [float(p_home), float(p_draw), float(p_away), p_over_25, p_btts],
    })
    key = (int(season_id), int(match_id), horizon, provider.strip(), cap)
    payload = (float(p_home), float(p_draw), float(p_away), p_over_25, p_btts, shash)
    row = conn.execute(
        """INSERT INTO ml_shadow.forecast_benchmark_predictions (
             season_id, match_id, horizon, provider, captured_at,
             p_home, p_draw, p_away, p_over_25, p_btts, source_hash
           ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           ON CONFLICT (season_id, match_id, horizon, provider, captured_at) DO NOTHING
           RETURNING prediction_id""",
        key + payload,
    ).fetchone()
    if row is None:
        existing = conn.execute("""
            SELECT p_home, p_draw, p_away, p_over_25, p_btts, source_hash
            FROM ml_shadow.forecast_benchmark_predictions
            WHERE season_id=%s AND match_id=%s AND horizon=%s AND provider=%s AND captured_at=%s""", key).fetchone()
        if existing != payload:
            raise DuplicateConflictError(f"Divergent benchmark prediction for {key}")
    return {"inserted": row is not None, "prediction_id": int(row[0]) if row else None}


record_external_prediction = record_benchmark_prediction


def compute_time_block_se(
    dated_diffs: Sequence[tuple[datetime, float]],
    *,
    block_days: int,
) -> float | None:
    """Compute clustered block standard error over non-overlapping `block_days`-day UTC blocks.

    Uses ratio-of-sums / Horvitz-Thompson cluster variance on block totals centered at the overall
    mean, appropriate for unequal match counts per calendar block (Astra §12.9).
    """
    blocks = CalendarBlocks(block_days)
    for ts, val in dated_diffs:
        blocks.add(ts, val)
    return blocks.se()


def evaluate_experiment(
    conn, *, experiment_id: UUID | str, horizon: str, evaluation_version: str = "eval-v2-0..10+",
    system_ids: Sequence[str] | None = None, primary_pair: tuple[str, str] | None = None,
    evaluation_as_of: datetime | None = None, batch_size: int = 128,
) -> dict[str, Any]:
    """Score only elapsed primary fixtures, including both registered arms even with zero issues."""
    exp = ml_registry.parse_uuid(experiment_id)
    if horizon not in HORIZON_OFFSETS or not 1 <= batch_size <= 256:
        raise LedgerValidationError("Invalid horizon or batch_size outside 1..256")
    row = conn.execute("""SELECT challenger_system_id,incumbent_system_id,clock_timestamp()
                          FROM ml_shadow.forecast_experiments WHERE experiment_id=%s""", (exp,)).fetchone()
    if row is None:
        raise LookupError(f"Unknown forecast experiment {exp}")
    systems = primary_pair or row[:2]
    if len(systems) != 2 or set(systems) != set(row[:2]) or set(system_ids or ()) - set(systems):
        raise LedgerValidationError("Only frozen experiment systems can enter the paired evaluation")
    cutoff = _require_utc(evaluation_as_of or row[2], "evaluation_as_of")
    return settle(conn, exp, horizon, evaluation_version, cutoff, systems, batch_size)


def seal_daily_digest(conn, archive, day, now):
    """An archive-first issue can reach the ledger on a different UTC day."""
    if day >= now.date():
        raise ValueError("Cannot seal a partial UTC day")
    start = datetime.combine(day, datetime.min.time(), timezone.utc)
    if conn.execute("""
        SELECT FROM ml_shadow.forecast_opportunities o
        JOIN ml_shadow.forecast_experiments e USING(experiment_id)
        CROSS JOIN LATERAL (VALUES (e.challenger_system_id),(e.incumbent_system_id)) s(system_id)
        WHERE o.window_open_at < %s AND (CASE WHEN o.opportunity_kind='primary' THEN o.target_issue_at
                                             ELSE o.scheduled_kickoff_at END) >= %s
          AND NOT EXISTS (SELECT FROM ml_shadow.forecast_issues i
                          WHERE i.opportunity_id=o.opportunity_id AND i.system_id=s.system_id OFFSET 0)
          AND NOT EXISTS (SELECT FROM ml_shadow.forecast_opportunity_events ev
                          WHERE ev.opportunity_id=o.opportunity_id AND (ev.system_id IS NULL OR ev.system_id=s.system_id)
                            AND ev.event_type NOT IN ('registered','late_confirmed_xi_received') OFFSET 0)
        LIMIT 1
    """, (start + timedelta(days=1), start)).fetchone() is not None:
        raise ValueError("Cannot seal a day with unresolved forecast opportunities")
    return export_daily_ledger_digest(conn, for_date=day, archive=archive)


def export_daily_ledger_digest(conn, *, for_date: date, archive: ExternalReceiptArchive) -> dict[str, Any]:
    """Build deterministic daily digest of issue IDs & hashes for external immutable storage (Astra §12.6)."""
    start_ts = datetime(for_date.year, for_date.month, for_date.day, tzinfo=timezone.utc)
    end_ts = start_ts + timedelta(days=1)
    rows = conn.execute(
        """SELECT issue_id, opportunity_id, system_id, release_id, issued_at, grid_sha256, record_sha256
           FROM ml_shadow.forecast_issues
           WHERE recorded_at >= %s AND recorded_at < %s
           ORDER BY recorded_at ASC, issue_id ASC""",
        (start_ts, end_ts),
    )
    entries = [
        {
            "issue_id": str(r[0]),
            "opportunity_id": str(r[1]),
            "system_id": r[2],
            "release_id": str(r[3]),
            "issued_at": r[4].astimezone(timezone.utc).isoformat(),
            "grid_sha256": bytes(r[5]).hex(),
            "record_sha256": bytes(r[6]).hex(),
        }
        for r in rows
    ]
    payload = {"date": for_date.isoformat(), "issue_count": len(entries), "entries": entries}
    return write_daily_digest(archive, payload)
