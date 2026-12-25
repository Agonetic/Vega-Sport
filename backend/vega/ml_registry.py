"""Content-addressed Gate A release admission and provenance registry for `ml_shadow`.

Implements the consumer-side validation and persistence contract for frozen model releases,
artifacts, gate evaluations, input snapshots, and audit events stored in `ml_shadow.*`
(migration `232_ml_shadow_registry.sql`).

Every admitted release is verified independently by Agonetic-Sport before acceptance:
- Clean 40-character lowercase hexadecimal Git commit SHA (no dirty/working-tree hashes).
- Exact 32-byte SHA-256 digests for manifests, artifacts, schemas, and registries.
- A separately pinned canonical manifest and streamed verification of every local file.
- Registration with no rights, followed by use-specific gates and audited authorization.
- Each pinned parent must independently declare and hold the exact requested use throughout
  the graph. Neither historical_asof nor retrospective_research confers serving rights.
- Idempotent re-admission on byte-identical manifests (zero writes, `xmin` preserved) and
  hard failure on conflicting manifests or modified provenance.
"""

from __future__ import annotations

from contextlib import nullcontext
from dataclasses import dataclass, field
from datetime import date, datetime, timezone
import hashlib
import json
from pathlib import Path
import re
from typing import Any, Mapping, Sequence
from uuid import UUID

_PROSPECTIVE_GATES = frozenset({"gate_a", "gate_b", "gate_c", "gate_d"})
REQUIRED_GATES = {
    "retrospective_research": frozenset({"gate_a"}),
    "historical_asof": frozenset({"gate_a"}),
    "completed_match_serving": frozenset({"gate_a"}),
    "prospective_shadow": _PROSPECTIVE_GATES,
    "live_inference": _PROSPECTIVE_GATES,
    "public_serving": _PROSPECTIVE_GATES,
}
PERMITTED_USES = frozenset(REQUIRED_GATES)
_INACTIVE = {"deprecated", "revoked"}
_ALLOWED_USES = {
    "registered": {"retrospective_research"},
    "retrospective_only": {"retrospective_research", "historical_asof"},
    "shadow_admitted": PERMITTED_USES - {"live_inference", "public_serving"},
    "prospective_active": PERMITTED_USES - {"public_serving"},
    "promoted": PERMITTED_USES,
    "deprecated": {"retrospective_research"},
    "revoked": {"retrospective_research"},
}
SCIENTIFIC_STATUSES = frozenset(_ALLOWED_USES)
ARTIFACT_REGIMES = frozenset({
    "historical_asof", "production_frozen", "research_oof", "legacy",
    "completed_match_serving", "prospective_shadow", "research_replay",
})

GATE_RESULTS = frozenset({"pass", "fail", "warn", "skipped"})

RELEASE_EVENT_TYPES = frozenset({
    "admitted",
    "gate_recorded",
    "status_changed",
    "permissions_changed",
    "deprecated",
    "revoked",
})

_CLEAN_GIT_SHA_RE = re.compile(r"^[0-9a-f]{40}$")
_HEX_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")

# The v5.1 release receipt pins this LiveWP v2.1 scorer. Even a complete
# gate history cannot supersede its REPLAY_ONLY scientific status.
LEM_V51_GIT_SHA = "e510585ea656d7a96c18cb42b9f7124a1f6bd1db"
LIVEWP_V21_SHA256 = bytes.fromhex("f313640bf59b1c6b16bc2ebd9a968bb4308f3a8edccaa32ce30f831ac6831608")
LIVEWP_V21_PERIOD_V1_SHA256 = bytes.fromhex("be288d5afa0cebc83aa3d58d5a4381bd53c8a8842366f3bf3c032095c839bae2")
LIVEWP_V21_PINS = frozenset({LIVEWP_V21_SHA256, LIVEWP_V21_PERIOD_V1_SHA256})
_SERVING_USES = frozenset({"live_inference", "public_serving"})


def _lem_v51(program, version, git_sha):
    return program == "m1_lem" and (
        version == "vega-lem-v5.1" or version.startswith("vega-lem-v5.1-") or git_sha == LEM_V51_GIT_SHA
    )


class GateAValidationError(ValueError):
    """Raised when a model release, artifact, or snapshot fails Gate A validation."""


class ReleaseConflictError(RuntimeError):
    """Raised when an admission attempts to overwrite existing immutable provenance."""


class ReleasePermissionError(PermissionError):
    """Raised when a release or artifact is not permitted for the requested operational use."""


def parse_uuid(value: UUID | str, *, field_name: str = "uuid") -> UUID:
    if isinstance(value, UUID):
        return value
    if not isinstance(value, str) or not value.strip():
        raise GateAValidationError(f"{field_name} must be a valid UUID")
    try:
        return UUID(value.strip())
    except ValueError as exc:
        raise GateAValidationError(f"{field_name} is not a valid UUID: {value!r}") from exc


def parse_sha256(value: bytes | bytearray | memoryview | str, *, field_name: str = "sha256") -> bytes:
    if isinstance(value, (bytes, bytearray, memoryview)):
        raw = bytes(value)
        if len(raw) != 32:
            raise GateAValidationError(f"{field_name} must be exactly 32 bytes (got {len(raw)})")
        return raw
    if isinstance(value, str):
        text = value.strip()
        if not _HEX_SHA256_RE.fullmatch(text):
            raise GateAValidationError(
                f"{field_name} must be a 64-character lowercase hexadecimal SHA-256 digest"
            )
        return bytes.fromhex(text)
    raise GateAValidationError(f"{field_name} must be 32 bytes or 64-char hex string")


def validate_clean_git_sha(git_sha: str) -> str:
    if not isinstance(git_sha, str) or not _CLEAN_GIT_SHA_RE.fullmatch(git_sha):
        raise GateAValidationError(
            f"git_sha must be a clean 40-char lowercase hex commit SHA (got {git_sha!r})"
        )
    return git_sha


def _require_non_empty(value: str, field_name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise GateAValidationError(f"{field_name} must be a non-empty string")
    return value.strip()


def _require_tz_aware(dt: datetime, field_name: str) -> datetime:
    if not isinstance(dt, datetime) or dt.tzinfo is None or dt.utcoffset() is None:
        raise GateAValidationError(f"{field_name} must be a timezone-aware datetime")
    return dt.astimezone(timezone.utc)


def canonical_manifest_bytes(payload: Mapping[str, Any]) -> bytes:
    """Serialize a JSON-compatible manifest deterministically for content-addressing."""
    return json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True, allow_nan=False).encode("utf-8")


def compute_manifest_sha256(payload: Mapping[str, Any]) -> bytes:
    return hashlib.sha256(canonical_manifest_bytes(payload)).digest()


def compute_file_sha256(path: Path | str, *, chunk_size: int = 1024 * 1024) -> bytes:
    hasher = hashlib.sha256()
    with Path(path).open("rb") as fh:
        while True:
            chunk = fh.read(chunk_size)
            if not chunk:
                break
            hasher.update(chunk)
    return hasher.digest()


def verify_artifact_sha256(path: Path | str, expected_sha256: bytes | str) -> bytes:
    """Verify an artifact file's SHA-256 matches the registered digest before loading."""
    expected = parse_sha256(expected_sha256, field_name="expected_sha256")
    if not isinstance(path, (str, Path)):
        raise GateAValidationError("Artifact file path required")
    try:
        actual = compute_file_sha256(path)
    except OSError as exc:
        raise GateAValidationError(f"Cannot read artifact {path}") from exc
    if actual != expected:
        raise GateAValidationError(
            f"Artifact SHA-256 mismatch for {path}: expected {expected.hex()}, got {actual.hex()}"
        )
    return actual


@dataclass(frozen=True)
class ArtifactSpec:
    artifact_name: str
    object_uri: str
    object_version: str
    sha256: bytes | str
    schema_sha256: bytes | str
    regime: str
    available_after: datetime
    row_count: int | None = None
    minimum_date: date | None = None
    maximum_date: date | None = None


@dataclass(frozen=True)
class ReleaseManifest:
    release_id: UUID | str
    program: str
    model_version: str
    git_sha: str
    schema_version: str
    trained_through: datetime
    frozen_at: datetime
    manifest_sha256: bytes | str
    artifact_uri: str
    artifact_sha256: bytes | str
    feature_schema_sha256: bytes | str
    registry_sha256: bytes | str
    runtime_digest: str
    scientific_status: str
    permitted_uses: Sequence[str]
    parent_release_ids: Sequence[UUID | str]
    artifacts: Sequence[ArtifactSpec]
    manifest_payload: Mapping[str, Any]


@dataclass(frozen=True)
class SnapshotSourceSpec:
    source_kind: str
    source_revision: str
    content_sha256: bytes | str
    latest_event_at: datetime | None = None
    latest_published_at: datetime | None = None
    latest_received_at: datetime | None = None
    coverage: float | None = None
    missing_reason: str | None = None


@dataclass(frozen=True)
class InputSnapshotSpec:
    snapshot_id: UUID | str
    as_of: datetime
    observation_cutoff: datetime
    identity_map_sha256: bytes | str
    source_manifest_sha256: bytes | str
    source_manifest_uri: str
    sources: Sequence[SnapshotSourceSpec] = field(default_factory=tuple)


def _validate_permissions(status: str, permitted_uses: Sequence[str]) -> list[str]:
    if status not in _ALLOWED_USES:
        raise GateAValidationError(f"Unknown scientific_status {status!r}")
    if isinstance(permitted_uses, str) or not all(isinstance(use, str) for use in permitted_uses):
        raise GateAValidationError("permitted_uses must be a sequence of use names")
    uses = list(dict.fromkeys(permitted_uses))
    if (not uses and status != "registered" and status not in _INACTIVE
            or not set(uses) <= _ALLOWED_USES[status]
            or status == "prospective_active" and "prospective_shadow" not in uses
            or status == "promoted" and "public_serving" not in uses):
        raise GateAValidationError(f"Incompatible scientific_status={status!r} and permitted_uses={uses!r}")
    return uses


def _validate_gate_policy(policy: Any, uses: Sequence[str]) -> None:
    if not isinstance(policy, dict) or not policy or not set(uses) <= policy.keys():
        raise GateAValidationError("Manifest must declare required_gates for every authorized use")
    for use, gates in policy.items():
        if (use not in REQUIRED_GATES or not isinstance(gates, list)
                or not all(isinstance(g, str) and g.strip() for g in gates)
                or not REQUIRED_GATES[use] <= set(gates)):
            raise GateAValidationError(f"Insufficient required_gates for {use!r}")


def _manifest_value(value: Any) -> Any:
    if isinstance(value, bytes):
        return value.hex()
    if isinstance(value, date):
        return value.isoformat()
    return value


def validate_release_manifest(
    manifest: ReleaseManifest, *, expected_manifest_sha256: bytes | str,
) -> dict[str, Any]:
    """Bind the normalized release to the independently pinned canonical JSON.

    The payload uses UTC isoformat() timestamps, lowercase hex hashes, explicit parent IDs,
    required_gates by use and artifacts keyed by name (including nullable dates and counts).
    The registry key and mutable authorizations are separate from the pinned provenance.
    """
    rid = parse_uuid(manifest.release_id, field_name="release_id")
    uses = _validate_permissions(manifest.scientific_status, manifest.permitted_uses)
    if manifest.scientific_status in _INACTIVE:
        raise GateAValidationError("Cannot admit a deprecated or revoked release")
    if not isinstance(manifest.manifest_payload, Mapping):
        raise GateAValidationError("manifest_payload is required")
    expected = parse_sha256(expected_manifest_sha256, field_name="expected_manifest_sha256")
    try:
        payload = canonical_manifest_bytes(manifest.manifest_payload)
    except (TypeError, ValueError) as exc:
        raise GateAValidationError("Manifest must be canonical JSON") from exc
    if (expected != parse_sha256(manifest.manifest_sha256, field_name="manifest_sha256")
            or hashlib.sha256(payload).digest() != expected):
        raise GateAValidationError("Manifest does not match the independently expected SHA-256")
    policy = json.loads(payload).get("required_gates")
    _validate_gate_policy(policy, uses)

    trained = _require_tz_aware(manifest.trained_through, "trained_through")
    frozen = _require_tz_aware(manifest.frozen_at, "frozen_at")
    now = datetime.now(timezone.utc)
    if not trained <= frozen <= now:
        raise GateAValidationError("Expected trained_through <= frozen_at <= now")
    runtime = _require_non_empty(manifest.runtime_digest, "runtime_digest")
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", runtime):
        raise GateAValidationError("runtime_digest must identify a pinned SHA-256")
    parents = [parse_uuid(pid, field_name="parent_release_ids[]") for pid in manifest.parent_release_ids]
    if rid in parents or len(set(parents)) != len(parents):
        raise GateAValidationError("Duplicate or self-referencing parent")
    header = {
        "program": _require_non_empty(manifest.program, "program"),
        "model_version": _require_non_empty(manifest.model_version, "model_version"),
        "git_sha": validate_clean_git_sha(manifest.git_sha),
        "schema_version": _require_non_empty(manifest.schema_version, "schema_version"),
        "trained_through": trained,
        "frozen_at": frozen,
        "artifact_uri": _require_non_empty(manifest.artifact_uri, "artifact_uri"),
        "artifact_sha256": parse_sha256(manifest.artifact_sha256, field_name="artifact_sha256"),
        "feature_schema_sha256": parse_sha256(manifest.feature_schema_sha256, field_name="feature_schema_sha256"),
        "registry_sha256": parse_sha256(manifest.registry_sha256, field_name="registry_sha256"),
        "runtime_digest": runtime,
    }
    inventory = {}
    artifacts = []
    for art in manifest.artifacts:
        name = _require_non_empty(art.artifact_name, "artifact_name")
        if name in inventory or art.regime not in ARTIFACT_REGIMES:
            raise GateAValidationError(f"Duplicate artifact or invalid provenance regime for {name!r}")
        if art.row_count is not None and (type(art.row_count) is not int or art.row_count < 0):
            raise GateAValidationError(f"Invalid row_count for {name!r}")
        if art.minimum_date is not None and art.maximum_date is not None and art.minimum_date > art.maximum_date:
            raise GateAValidationError(f"Reversed artifact dates for {name!r}")
        available = _require_tz_aware(art.available_after, "available_after")
        if available > now:
            raise GateAValidationError(f"Artifact {name!r} is not available yet")
        fields = {
            "object_uri": _require_non_empty(art.object_uri, "object_uri"),
            "object_version": _require_non_empty(art.object_version, "object_version"),
            "sha256": parse_sha256(art.sha256, field_name=f"artifacts[{name}].sha256"),
            "row_count": art.row_count,
            "schema_sha256": parse_sha256(art.schema_sha256, field_name=f"artifacts[{name}].schema_sha256"),
            "regime": art.regime,
            "available_after": available,
            "minimum_date": art.minimum_date,
            "maximum_date": art.maximum_date,
        }
        inventory[name] = {k: _manifest_value(v) for k, v in fields.items()}
        artifacts.append({"release_id": rid, "artifact_name": name, **fields})

    observed = {k: _manifest_value(v) for k, v in header.items()}
    observed.update(parent_release_ids=list(map(str, parents)), required_gates=policy, artifacts=inventory)
    if not inventory or canonical_manifest_bytes(observed) != payload:
        raise GateAValidationError("Release metadata or complete artifact inventory differs from pinned manifest")
    if _SERVING_USES.intersection(uses) and (
        _lem_v51(header["program"], header["model_version"], header["git_sha"])
        or header["artifact_sha256"] in LIVEWP_V21_PINS
        or any(art["sha256"] in LIVEWP_V21_PINS for art in artifacts)
    ):
        raise GateAValidationError("Agonetic-LEM v5.1 LiveWP is REPLAY_ONLY")
    return {
        **header, "release_id": rid, "manifest_sha256": expected, "parent_release_ids": parents,
        "scientific_status": manifest.scientific_status, "permitted_uses": uses,
        "artifacts": artifacts, "manifest_payload": payload, "observed": observed,
    }


def _transaction(conn):
    # psycopg3 opens a transaction on Store's autocommit connection and a savepoint
    # inside a caller's transaction. Execute-only test doubles have neither.
    transaction = getattr(conn, "transaction", None)
    return transaction() if transaction is not None else nullcontext()


def _lifecycle(conn, sql, params, *, invalid=ReleasePermissionError) -> bool:
    """Map controlled SQL errors without importing psycopg in offline validators."""
    try:
        return conn.execute(sql, params).fetchone()[0]
    except Exception as exc:
        state = getattr(exc, "sqlstate", None)
        if state == "23505":
            raise ReleaseConflictError(str(exc)) from exc
        if state == "23514":
            if getattr(getattr(exc, "diag", None), "constraint_name", None) == "release_parent_eligibility":
                raise GateAValidationError(str(exc)) from exc
            raise invalid(str(exc)) from exc
        if state == "P0002":
            raise LookupError(f"Unknown release_id {params[0]}") from exc
        raise


def admit_release(
    conn,
    manifest: ReleaseManifest,
    *,
    expected_manifest_sha256: bytes | str,
    bundle_path: Path | str,
    artifact_paths: Mapping[str, Path | str],
    gate_results: Sequence[Mapping[str, Any]] = (),
    reason: str = "gate_a_admitted",
    evidence_sha256: bytes | str | None = None,
) -> dict[str, Any]:
    """Hash files before opening the transaction. Register, record gates and authorize atomically.

    Supply the pin from a trusted release receipt, independently of the files being admitted.
    For staged admission, use registered with no permissions, then record gates and transition.
    """
    norm = validate_release_manifest(manifest, expected_manifest_sha256=expected_manifest_sha256)
    rid = norm["release_id"]
    digest = norm["manifest_sha256"]
    reason = _require_non_empty(reason, "reason")
    evidence = digest if evidence_sha256 is None else parse_sha256(evidence_sha256, field_name="evidence_sha256")
    observed = norm["observed"]
    if not isinstance(artifact_paths, Mapping) or artifact_paths.keys() != observed["artifacts"].keys():
        raise GateAValidationError("Exactly one local path per pinned constituent is required")
    observed["artifact_sha256"] = verify_artifact_sha256(bundle_path, norm["artifact_sha256"]).hex()
    for name, item in observed["artifacts"].items():
        item["sha256"] = verify_artifact_sha256(artifact_paths[name], item["sha256"]).hex()

    with _transaction(conn):
        # Registration locks and checks the full ancestry, including on an identical retry.
        created = _lifecycle(
            conn, "SELECT ml_shadow.register_release(%s, %s, %s, %s::jsonb, %s, %s)",
            (rid, norm["manifest_payload"], digest, json.dumps(observed), reason, evidence),
        )
        for gate in gate_results:
            result = record_gate_result(conn, release_id=rid, **gate)
            if not created and result != "already_recorded":
                # Roll back the entire retry, including this gate and its audit event.
                raise ReleaseConflictError("Re-admission cannot add evidence. Use record_gate_result")
        if not created:
            current = conn.execute(
                "SELECT scientific_status, permitted_uses FROM ml_shadow.model_releases WHERE release_id = %s",
                (rid,),
            ).fetchone()
            if current != (norm["scientific_status"], norm["permitted_uses"]):
                raise ReleaseConflictError("Re-admission cannot change permissions. Use transition_release")
            for use in norm["permitted_uses"]:
                verify_release_permitted(conn, rid, use)
            return {"status": "already_admitted", "release_id": rid}
        if norm["permitted_uses"]:
            transition_release(conn, release_id=rid, scientific_status=norm["scientific_status"],
                               permitted_uses=norm["permitted_uses"], reason=reason, evidence_sha256=evidence)
        return {"status": "admitted", "release_id": rid}


def record_gate_result(
    conn,
    *,
    release_id: UUID | str,
    gate_name: str,
    scope: str,
    result: str,
    metric: str,
    evidence_sha256: bytes | str,
    evaluated_at: datetime,
    threshold: float | None = None,
    estimate: float | None = None,
    ci_low: float | None = None,
    ci_high: float | None = None,
    cohort_n: int | None = None,
) -> str:
    """Persist an immutable gate evaluation result (idempotent on exact match)."""
    rid = parse_uuid(release_id, field_name="release_id")
    gname = _require_non_empty(gate_name, "gate_name")
    scp = _require_non_empty(scope, "scope")
    if result not in GATE_RESULTS:
        raise GateAValidationError(f"Invalid gate result {result!r}")
    met = _require_non_empty(metric, "metric")
    ev_sha = parse_sha256(evidence_sha256, field_name="evidence_sha256")
    eval_ts = _require_tz_aware(evaluated_at, "evaluated_at")
    if ci_low is not None and ci_high is not None and ci_low > ci_high:
        raise GateAValidationError(f"ci_low ({ci_low}) > ci_high ({ci_high})")
    if cohort_n is not None and cohort_n < 0:
        raise GateAValidationError("cohort_n must be >= 0")

    if eval_ts > datetime.now(timezone.utc):
        raise GateAValidationError("evaluated_at cannot be in the future")
    with _transaction(conn):
        recorded = _lifecycle(
            conn, "SELECT ml_shadow.record_gate_result(%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)",
            (rid, gname, scp, result, met, ev_sha, eval_ts, threshold, estimate, ci_low, ci_high, cohort_n),
            invalid=GateAValidationError,
        )
        return "recorded" if recorded else "already_recorded"


def transition_release(
    conn,
    *,
    release_id: UUID | str,
    scientific_status: str,
    permitted_uses: Sequence[str],
    reason: str,
    evidence_sha256: bytes | str,
    event_type: str | None = None,
) -> bool:
    """Update a release's mutable status/permissions with an IS DISTINCT FROM guard and audit event."""
    rid = parse_uuid(release_id, field_name="release_id")
    uses = _validate_permissions(scientific_status, permitted_uses)
    if event_type is not None and event_type not in RELEASE_EVENT_TYPES - {"admitted", "gate_recorded"}:
        raise GateAValidationError(f"Invalid event_type {event_type!r}")
    reason = _require_non_empty(reason, "reason")
    evidence = parse_sha256(evidence_sha256, field_name="evidence_sha256")
    with _transaction(conn):
        changed = _lifecycle(
            conn, "SELECT ml_shadow.transition_release(%s,%s,%s::text[],%s,%s,%s)",
            (rid, scientific_status, uses, reason, evidence, event_type),
        )
        if scientific_status not in _INACTIVE:
            for use in uses:
                verify_release_permitted(conn, rid, use)
        return changed


def _norm_db_row_bytes(val: Any) -> bytes:
    return bytes(val)


def register_input_snapshot(conn, spec: InputSnapshotSpec) -> dict[str, Any]:
    """Persist an immutable input snapshot and its source cutoffs (idempotent on exact match)."""
    with _transaction(conn):
        return _register_input_snapshot(conn, spec)


def _register_input_snapshot(conn, spec: InputSnapshotSpec) -> dict[str, Any]:
    sid = parse_uuid(spec.snapshot_id, field_name="snapshot_id")
    as_of = _require_tz_aware(spec.as_of, "as_of")
    cutoff = _require_tz_aware(spec.observation_cutoff, "observation_cutoff")
    if cutoff > as_of:
        raise GateAValidationError(f"observation_cutoff ({cutoff}) cannot exceed as_of ({as_of})")
    id_sha = parse_sha256(spec.identity_map_sha256, field_name="identity_map_sha256")
    manifest_sha = parse_sha256(spec.source_manifest_sha256, field_name="source_manifest_sha256")
    manifest_uri = _require_non_empty(spec.source_manifest_uri, "source_manifest_uri")

    norm_sources: dict[str, tuple[Any, ...]] = {}
    for src in spec.sources:
        kind = _require_non_empty(src.source_kind, "source_kind")
        if kind in norm_sources:
            raise GateAValidationError(f"Duplicate source_kind in input snapshot: {kind!r}")
        rev = _require_non_empty(src.source_revision, f"sources[{kind}].source_revision")
        csha = parse_sha256(src.content_sha256, field_name=f"sources[{kind}].content_sha256")
        if src.coverage is not None and not (0.0 <= src.coverage <= 1.0):
            raise GateAValidationError(f"sources[{kind}].coverage must be in [0, 1]")
        norm_sources[kind] = (
            rev,
            _require_tz_aware(src.latest_event_at, "latest_event_at") if src.latest_event_at is not None else None,
            _require_tz_aware(src.latest_published_at, "latest_published_at") if src.latest_published_at is not None else None,
            _require_tz_aware(src.latest_received_at, "latest_received_at") if src.latest_received_at is not None else None,
            src.coverage,
            src.missing_reason,
            csha,
        )

    existing = conn.execute(
        """SELECT as_of, observation_cutoff, identity_map_sha256, source_manifest_sha256, source_manifest_uri
           FROM ml_shadow.input_snapshots
           WHERE snapshot_id = %s""",
        (sid,),
    ).fetchone()
    if existing is not None:
        stored_hdr = (
            existing[0].astimezone(timezone.utc),
            existing[1].astimezone(timezone.utc),
            _norm_db_row_bytes(existing[2]),
            _norm_db_row_bytes(existing[3]),
            existing[4],
        )
        if stored_hdr != (as_of, cutoff, id_sha, manifest_sha, manifest_uri):
            raise ReleaseConflictError(f"Conflicting immutable input_snapshot for snapshot_id={sid}")
        stored_srcs = {
            r[0]: (
                r[1],
                r[2].astimezone(timezone.utc) if r[2] is not None else None,
                r[3].astimezone(timezone.utc) if r[3] is not None else None,
                r[4].astimezone(timezone.utc) if r[4] is not None else None,
                r[5],
                r[6],
                _norm_db_row_bytes(r[7]),
            )
            for r in conn.execute(
                """SELECT source_kind, source_revision, latest_event_at, latest_published_at,
                          latest_received_at, coverage, missing_reason, content_sha256
                   FROM ml_shadow.snapshot_sources
                   WHERE snapshot_id = %s""",
                (sid,),
            ).fetchall()
        }
        if stored_srcs != norm_sources:
            raise ReleaseConflictError(f"Conflicting snapshot_sources for snapshot_id={sid}")
        return {"status": "already_registered", "snapshot_id": sid}

    conn.execute(
        """INSERT INTO ml_shadow.input_snapshots (
             snapshot_id, as_of, observation_cutoff, identity_map_sha256,
             source_manifest_sha256, source_manifest_uri
           ) VALUES (%s, %s, %s, %s, %s, %s)""",
        (sid, as_of, cutoff, id_sha, manifest_sha, manifest_uri),
    )
    for kind, vals in norm_sources.items():
        conn.execute(
            """INSERT INTO ml_shadow.snapshot_sources (
                 snapshot_id, source_kind, source_revision, latest_event_at,
                 latest_published_at, latest_received_at, coverage, missing_reason, content_sha256
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (sid, kind, *vals),
        )
    return {"status": "registered", "snapshot_id": sid}


def verify_release_permitted(conn, release_id: UUID | str, required_use: str) -> dict[str, Any]:
    """Check local evidence and SQL's recursive exact-use policy in one snapshot.

    The registry keeps historical grants for audit. Always recheck the full lineage
    because a later gate failure can invalidate a grant without changing its status.
    """
    rid = parse_uuid(release_id, field_name="release_id")
    if required_use not in PERMITTED_USES:
        raise GateAValidationError(f"Unknown required_use {required_use!r}")
    row = conn.execute(
        """SELECT r.release_id, r.program, r.model_version, r.git_sha, r.scientific_status, r.permitted_uses,
                  r.required_gates, e.passed, e.blocked, e.invalid_parents
           FROM ml_shadow.model_releases r
           CROSS JOIN LATERAL ml_shadow.release_evidence(r.release_id, %s) e
           WHERE r.release_id = %s""",
        (required_use, rid),
    ).fetchone()
    if row is None:
        raise ReleasePermissionError(f"Release {rid} is not registered")
    status = row[4]
    if status in _INACTIVE or required_use not in row[5]:
        raise ReleasePermissionError(f"Release {rid} ({status}) does not permit {required_use!r}")
    if required_use in _SERVING_USES:
        # Content restrictions follow both immutable inventories, including
        # registrations under a different program, version or artifact name.
        if _lem_v51(row[1], row[2], row[3]) or conn.execute(
            """SELECT 1 FROM ml_shadow.model_releases r
               WHERE r.release_id=%s AND (r.artifact_sha256=ANY(%s) OR EXISTS (
                 SELECT FROM ml_shadow.release_artifacts a
                 WHERE a.release_id=r.release_id AND a.sha256=ANY(%s)))""",
            (rid, list(LIVEWP_V21_PINS), list(LIVEWP_V21_PINS)),
        ).fetchone():
            raise ReleasePermissionError("Agonetic-LEM v5.1 LiveWP is REPLAY_ONLY")
    try:
        uses = _validate_permissions(status, row[5])
        if len(row) != 10:
            raise GateAValidationError("Missing release evidence")
        policy, passed, blocked, invalid_parents = row[6:]
        _validate_gate_policy(policy, uses)
    except GateAValidationError as exc:
        raise ReleasePermissionError(f"Release {rid} has incompatible permissions or gate policy") from exc
    missing = set(policy[required_use]) - set(passed or ())
    if missing or blocked is not False or invalid_parents is not False:
        raise ReleasePermissionError(
            f"Release {rid} cannot authorize {required_use!r}: missing gates {sorted(missing)}, "
            f"failed gate={blocked}, ineligible ancestor={invalid_parents}"
        )
    return {
        "release_id": row[0],
        "program": row[1],
        "model_version": row[2],
        "git_sha": row[3],
        "scientific_status": status,
        "permitted_uses": tuple(uses),
    }


def verify_artifact_regime(
    conn,
    release_id: UUID | str,
    artifact_name: str,
    required_regime: str,
    *,
    as_of: datetime | None = None,
) -> dict[str, Any]:
    """Ensure an artifact exists, matches `required_regime`, and respects `available_after`."""
    rid = parse_uuid(release_id, field_name="release_id")
    aname = _require_non_empty(artifact_name, "artifact_name")
    if required_regime not in ARTIFACT_REGIMES:
        raise GateAValidationError(f"Unknown required_regime {required_regime!r}")
    row = conn.execute(
        """SELECT object_uri, object_version, sha256, schema_sha256, regime, available_after
           FROM ml_shadow.release_artifacts
           WHERE release_id = %s AND artifact_name = %s""",
        (rid, aname),
    ).fetchone()
    if row is None:
        raise ReleasePermissionError(f"Artifact {aname!r} is not registered for release {rid}")
    if row[4] != required_regime:
        raise ReleasePermissionError(
            f"Artifact {aname!r} regime {row[4]!r} does not match required regime {required_regime!r}"
        )
    avail = row[5].astimezone(timezone.utc)
    if as_of is not None:
        cutoff = _require_tz_aware(as_of, "as_of")
        if avail > cutoff:
            raise ReleasePermissionError(
                f"Artifact {aname!r} available_after ({avail.isoformat()}) exceeds as_of ({cutoff.isoformat()})"
            )
    return {
        "object_uri": row[0],
        "object_version": row[1],
        "sha256": _norm_db_row_bytes(row[2]),
        "schema_sha256": _norm_db_row_bytes(row[3]),
        "regime": row[4],
        "available_after": avail,
    }
