"""Frozen MatchNet 5.1 publication, authenticated PostgreSQL mirror and restart replay.

The research runner owns publication. Use a private, persistent runner ledger per
experiment, an independent receipt archive and separate writer/verifier logins.
No numerical package or model code runs in the Sport worker.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
import json
import math
import os
from pathlib import Path
import tempfile

from . import ml_archive, ml_grid, ml_ledger, ml_matchnet_bundle as bundle, ml_observations, ml_registry
from .ml_archive import ArchiveIntegrityError
from . import ml_matchnet_wire as wire
from .ml_matchnet_wire import FEATURE_DIGEST as _FEATURE_DIGEST
from .ml_matchnet_bundle import (
    MATCHNET_V51_BUNDLE_URI,
    MATCHNET_V51_COMMIT_SHA as MATCHNET_V51_COMMIT_SHA,
    MATCHNET_V51_MANIFEST_SHA256 as MATCHNET_V51_MANIFEST_SHA256,
    MATCHNET_V51_NATIVE_MODELS as MATCHNET_V51_NATIVE_MODELS,
    MATCHNET_V51_RUNTIME_PINS as MATCHNET_V51_RUNTIME_PINS,
    MATCHNET_V51_TRAINED_THROUGH as MATCHNET_V51_TRAINED_THROUGH,
    MatchNetBundleError,
    VerifiedMatchNetBundle,
    admit_matchnet_v51_release as admit_matchnet_v51_release,
    build_matchnet_v51_release_manifest as build_matchnet_v51_release_manifest,
    verify_matchnet_bundle,
)
from .ml_matchnet_inputs import (
    INJURY_FEED_THROUGH, LAG, MatchNetFiltrationError, closed, history_through, require, timestamp, utc,
    validate_matchnet_issue_input,
)

MATCHNET_V51_GRID_DIM = 17
MATCHNET_V51_SYSTEM_ID = ml_ledger.CHALLENGER_SYSTEM_ID
MATCHNET_V51_GLOBAL_J2_WEIGHTS: dict[str, float] = {
    "lineup_expert": 0.531,
    "club_only": 0.469,
}
MATCHNET_V51_SEALED_VERDICTS: dict[str, tuple[str, ...]] = {
    "promoted": (
        "clean_a0_order_invariant_s",
        "no_end_date_primary",
        "d_minus_3_injury_lag",
        "separate_club_national_histories",
        "global_j2_mixture_53_1_46_9",
        "intercept_only_conditional_tilt",
    ),
    "shadow_only": ("gk_bridge",),
    "retired": (
        "centered_xi_d",
        "isolated_league_b",
        "shooter_finishing_control",
        "adaptive_j2_mixture",
        "additive_f24",
        "additive_f24_lem",
        "p3_ctmc",
    ),
}


_WIRE = ml_registry.canonical_manifest_bytes
_HASH = ml_registry.compute_manifest_sha256
_UTC = timezone.utc
_IDENTITY = ("match_id", "horizon", "kickoff", "latest", "xi_published", "incumbent")
_RECORD = set(_IDENTITY) | {"grid", "markets", "status", "issued", "release", "archive"}
_FIXED_AH_LINES = (-1.5, -1.0, -.75, -.5, -.25, 0.0, .25, .5, .75, 1.0, 1.5)


def _record_path(ledger, mid, horizon):
    return ledger / "records" / (_HASH([mid, horizon]).hex() + ".json")


def _provenance(data, coverage):
    snapshot = data.get("public_snapshot")
    feed = snapshot["bundle"]["injury_feed_through"] if snapshot else INJURY_FEED_THROUGH
    return dict(coverage_sha256=_HASH(coverage).hex(), history_content_sha256=coverage["history_content_sha256"],
                injury_feed_through=feed, public_info_cutoff=feed,
                public_snapshot="refreshed" if snapshot else "frozen",
                injury_feed_active=data["kickoff"][:10] <= feed)


def _with_cutoff(meta):
    # Pre-240 evidence carried the same date as injury_feed_through only.
    # Preserve the signed bytes. Check any explicit second date for parity.
    return {"public_info_cutoff": meta["injury_feed_through"], **meta}


@dataclass(frozen=True)
class MatchNetReceipt:
    record: dict
    receipt_sha256: str  # shadow.receipt hashes the canonical record, excluding the envelope
    input_sha256: str
    injury_feed_through: str

    def wire(self):
        return _WIRE(dict(record=self.record, sha256=self.receipt_sha256)) + b"\n"


def _fixed_handicap(margins, line):
    """Frozen v5 fair probability. A quarter-goal margin settles half the stake."""
    wins = math.fsum(p if d + line > .25 else .5*p for d, p in margins.items() if d + line > 0)
    losses = math.fsum(p if d + line < -.25 else .5*p for d, p in margins.items() if d + line < 0)
    return min(1. - 1e-6, max(1e-6, wins / max(wins + losses, 1e-12)))


def _markets(record):
    grid = ml_grid.validate_score_grid(record["grid"], expected_size=MATCHNET_V51_GRID_DIM)
    derived = ml_grid.derive_grid_markets(grid, asian_handicap_lines=())
    markets = record["markets"]
    closed(markets, {"result", "over", "btts", "fixed"})
    result = markets["result"]
    fixed = markets["fixed"]
    closed(fixed, {str(line) for line in _FIXED_AH_LINES})
    if not isinstance(result, list) or len(result) != 3:
        raise ArchiveIntegrityError("Invalid native receipt probabilities")
    expected = [derived[name] for name in ("p_home", "p_draw", "p_away", "p_over_25", "p_btts")]
    expected.extend(_fixed_handicap(derived["margin_probs"], line) for line in _FIXED_AH_LINES)
    actual = [*result, markets["over"], markets["btts"], *(fixed[str(line)] for line in _FIXED_AH_LINES)]
    for value, target in zip(actual, expected, strict=True):
        if type(value) not in (int, float) or not 0 <= value <= 1 or abs(value - target) > 1e-12:
            raise ArchiveIntegrityError("Native markets disagree with score grid")


def _read_receipt(ledger, mid, horizon, digest, release, expected_receipt=None, *, raw=None):
    """Authenticate record, file encoding, scope, coverage and exact canonical input."""
    if raw is None:
        raw = _record_path(ledger, mid, horizon).read_bytes()
    try:
        envelope = json.loads(raw)
        record = envelope["record"]
        if (set(envelope) != {"record", "sha256"} or set(record) != _RECORD or record["status"] != "issued"
                or envelope["sha256"] != _HASH(record).hex() or raw != _WIRE(envelope) + b"\n"
                or (expected_receipt is not None and envelope["sha256"] != expected_receipt)
                or record["release"] != release or record["archive"] != digest
                or (record["match_id"], record["horizon"]) != (mid, horizon)):
            raise ArchiveIntegrityError("Wrong or damaged MatchNet receipt")
        source = (ledger / "inputs" / (digest + ".json")).read_bytes()
        data = json.loads(source)
        if (hashlib.sha256(source).hexdigest() != digest or _WIRE(data) != source
                or any(record[k] != data.get(k) for k in _IDENTITY)):
            raise ArchiveIntegrityError("Wrong or damaged MatchNet input")
        proof = json.loads((ledger / "coverage" / (digest + ".json")).read_bytes())
        if _provenance(data, proof["coverage"]) != _with_cutoff(proof["provenance"]):
            raise ArchiveIntegrityError("Wrong MatchNet coverage evidence")
        _markets(record)
    except (OSError, KeyError, TypeError, ValueError) as exc:
        raise ArchiveIntegrityError("Invalid MatchNet archive") from exc
    stamp = timestamp(record["issued"])
    validate_matchnet_issue_input(data, coverage=proof["coverage"], issued_at=stamp,
                                  expected_coverage_sha256=proof["provenance"]["coverage_sha256"])
    require(stamp <= datetime.now(_UTC), "Future publication timestamp")
    return MatchNetReceipt(record, envelope["sha256"], digest, proof["provenance"]["injury_feed_through"])


def _save_proof(ledger, digest, data, coverage):
    # Publish the proof before starting the child. No reader can observe a
    # partial file, including after an ECS replacement on the shared ledger.
    store = ml_archive.LocalObjects(ledger)
    store.put(f"inputs/{digest}.json", _WIRE(data))
    store.put(f"coverage/{digest}.json", _WIRE(dict(coverage=coverage, provenance=_provenance(data, coverage))))


def _commit_native(root, receipt):
    # LocalObjects verifies and syncs a sibling temp file, then links it
    # exclusively and fsyncs the directory. A concurrent winner is never replaced.
    mid, horizon = receipt.record["match_id"], receipt.record["horizon"]
    path = _record_path(root, mid, horizon)
    ml_archive.LocalObjects(root).put(path.relative_to(root).as_posix(), receipt.wire())
    candidate = wire.candidate_path(root, mid, horizon)
    for local in (candidate, candidate.with_suffix(".ready")):
        if local.exists() and local.read_bytes() == receipt.wire():
            local.unlink()
            wire.sync_directory(local.parent)


def finish_candidate(root, data, digest, release, record, started, stage):
    mid, horizon = data["match_id"], data["horizon"]
    with wire.claim(root, mid, horizon) as path:
        receipt = _read_receipt(root, mid, horizon, digest, release, _HASH(record).hex(),
                                raw=path.with_suffix(".ready").read_bytes())
        require(timestamp(receipt.record["issued"]) >= started, "Runner returned an earlier publication")
        if stage is not None:  # Only the standalone offline CLI has no external archive.
            stage(receipt)
        _commit_native(root, receipt)
        return receipt


class MatchNetSubprocessAdapter:
    """Every CLI invocation starts a new interpreter in the authenticated bundle root."""

    def __init__(self, verified_bundle: VerifiedMatchNetBundle, *, python_executable=None,
                 runner_argv=None, timeout_seconds=180):
        self.timeout = float(timeout_seconds)
        if python_executable is not None or runner_argv is not None:
            prefix = bundle.runtime_argv(python_executable, runner_argv)
            if prefix != verified_bundle.runner_argv:
                verified_bundle = verify_matchnet_bundle(
                    verified_bundle.bundle_root, stage_report_path=verified_bundle.stage_report_path,
                    runner_argv=prefix, timeout_seconds=self.timeout)
        self.bundle = verified_bundle

    def _ledger(self, ledger):
        path = Path(ledger).resolve()
        if path.is_relative_to(self.bundle.bundle_root) or any(
                (path / child).is_symlink() for child in ("records", "inputs", "coverage")):
            raise MatchNetBundleError("A separate private runner ledger is required")
        return path

    def _with_input(self, command, ledger, data):
        with tempfile.TemporaryDirectory() as td:
            source = Path(td).resolve() / "input.json"
            source.write_bytes(_WIRE(data))
            return self.bundle.cli(command, ledger, source, self.timeout)

    def issue(self, issue_input, *, ledger, coverage, expected_coverage_sha256, stage=None, replacement_id=None) -> MatchNetReceipt:
        """Publish with shadow.emit's clock and its exclusive per-match/horizon file."""
        ledger = self._ledger(ledger)
        data = validate_matchnet_issue_input(issue_input, coverage=coverage,
                                             expected_coverage_sha256=expected_coverage_sha256,
                                             issued_at=datetime.now(_UTC))
        digest = _HASH(data).hex()
        _save_proof(ledger, digest, data, coverage)
        started = datetime.now(_UTC)
        release = self.bundle.manifest_sha256_hex
        record = wire.run_candidate(ledger, data, release, lambda private: self._with_input("issue", private, data))
        return finish_candidate(ledger, data, digest, release, record, started, stage)

    def features_sha256(self, ledger, input_sha256):
        path = self._ledger(ledger) / "inputs" / (input_sha256 + ".json")
        digest = self.bundle.run(["-c", _FEATURE_DIGEST, self.bundle.manifest_sha256_hex, str(path), input_sha256],
                                 self.timeout)
        return ml_registry.parse_sha256(digest)

    def replay(self, *, ledger, match_id, horizon, expected_receipt_sha256, expected_input_sha256):
        ledger = self._ledger(ledger)
        digest = ml_registry.parse_sha256(expected_input_sha256).hex()
        expected = ml_registry.parse_sha256(expected_receipt_sha256).hex()
        args = (ledger, match_id, horizon, digest, self.bundle.manifest_sha256_hex, expected)
        receipt = _read_receipt(*args)
        result = self.bundle.cli("replay", ledger, _record_path(ledger, match_id, horizon), self.timeout)
        if (result.get("match_id") != match_id or type(result.get("max_abs")) not in (float, int)
                or result["max_abs"] != 0. or _read_receipt(*args) != receipt):
            raise ml_ledger.ReplayMismatchError("MatchNet restart must match all 289 cells exactly")
        _, grid_sha, n = ml_grid.encode_score_grid(receipt.record["grid"], expected_size=MATCHNET_V51_GRID_DIM)
        return dict(max_abs_diff=result["max_abs"], cells=n*n, grid_sha256=grid_sha.hex(),
                    input_sha256=digest, receipt_sha256=expected)

    def settle(self, *, ledger, schedule):
        """Evaluator-only CLI. Settlement labels never enter issuance or feature construction."""
        validate_settlement(schedule)
        return self._with_input("settle", self._ledger(ledger), schedule)


def validate_settlement(schedule):
    require(isinstance(schedule, list), "Expected schedule array")
    for row in schedule:
        closed(row, {"match_id", "kickoff", "goals"}, {"fallback_J2", "fallback_T60"})
        timestamp(row["kickoff"])
        require(isinstance(row["match_id"], str) and isinstance(row["goals"], list)
                and len(row["goals"]) == 2 and all(type(v) is int and v >= 0 for v in row["goals"])
                and all(type(row.get(f"fallback_{h}", False)) is bool for h in LAG), "Invalid settlement")


# Inverse of the starter slots in core.opta_position_id (212). The frozen
# feature builder consumes the provider ID and role, not the Sport integer ID.
_ROLES = {
    11: "Goalkeeper", 32: "Defender", 34: "Defender", 35: "Defender", 36: "Defender", 38: "Defender",
    51: "Wing Back", 59: "Wing Back", 64: "Defensive Midfielder", 65: "Defensive Midfielder",
    66: "Defensive Midfielder", 72: "Midfielder", 74: "Midfielder", 75: "Midfielder", 76: "Midfielder",
    78: "Midfielder", 85: "Attacking Midfielder", 92: "Attacking Midfielder", 98: "Attacking Midfielder",
    102: "Striker", 105: "Striker", 108: "Striker",
}

def _database_now(conn):
    return utc(conn.execute("SELECT clock_timestamp()").fetchone()[0])


def _opta_xi(conn, lineup, *, cutoff=None, identity=None, retry=None):
    if not lineup["xi_complete"] or not ml_ledger.valid_matchnet_squads(
            conn, lineup, cutoff=cutoff, identity=identity, retry=retry):
        return None
    xi = {}
    for side in ("home", "away"):
        obs = lineup[side + "_observation"]
        starters = []
        for pid in obs["starter_ids"]:
            position = _ROLES.get(obs["positions"][str(pid)]["position_id"])
            if not position:
                return None
            starters.append([obs["source_player_ids"][str(pid)], position])
        xi[side[0] + "_starters"] = starters
    xi["xi_published"] = max(lineup["home_xi_published_at"], lineup["away_xi_published_at"]).isoformat()
    return xi


def _check_opportunity(conn, opp, release_id, adapter):
    if (opp["opportunity_kind"] != "primary" or opp["challenger_system_id"] != MATCHNET_V51_SYSTEM_ID
            or opp["challenger_release_id"] != release_id):
        raise ml_ledger.LedgerValidationError("Expected the frozen primary MatchNet opportunity")
    ml_registry.verify_release_permitted(conn, release_id, "prospective_shadow")
    pins = conn.execute("""SELECT manifest_sha256,artifact_sha256 FROM ml_shadow.model_releases
                           WHERE release_id=%s""", (release_id,)).fetchone()
    if pins != (bytes.fromhex(bundle.MATCHNET_V51_REGISTRY_SHA256), bytes.fromhex(adapter.bundle.manifest_sha256_hex)):
        raise ml_ledger.LedgerValidationError("Experiment does not bind this frozen release")


def _prepare_issue(conn, *, opp, now, available, observed, fixture, completed, public_snapshot,
                   coverage, expected_coverage_sha256, retry, identity=None):
    horizon = opp["horizon"]
    deadline = utc(opp["deadline"])
    oid = opp["opportunity_id"]
    if opp["closed"]:
        missed = conn.execute("""SELECT reason_code,evidence_sha256 FROM ml_shadow.forecast_opportunity_events
                                WHERE opportunity_id=%s AND event_type='missed' AND system_id=%s
                                ORDER BY event_id LIMIT 1""", (oid, MATCHNET_V51_SYSTEM_ID)).fetchone()
        if missed:
            return ml_ledger.forecast_miss(conn, opp, MATCHNET_V51_SYSTEM_ID, missed[0], recorded_evidence=missed[1])
        raise ml_ledger.LedgerValidationError("Closed MatchNet opportunity")
    if not retry and now < opp["window_open_at"]:
        raise ml_ledger.LedgerValidationError("Before the frozen issuance window")
    expired = not retry and now > deadline
    cutoff = deadline if expired else available
    require(cutoff <= now, "Future availability cutoff")
    schedule = ml_observations.get_latest_schedule_as_of(
        conn, season_id=opp["season_id"], match_id=opp["match_id"], as_of=retry or now)
    if (not schedule or schedule["schedule_hash"] != opp["schedule_snapshot_sha256"]
            or schedule["schedule_revision"] != opp["schedule_revision"]
            or schedule["status"] != "not_started" or schedule["kickoff_precision"] != "exact"
            or schedule["scheduled_kickoff_at"] != opp["scheduled_kickoff_at"]):
        raise ml_ledger.LedgerValidationError("Missing or superseded fixture schedule")
    lineup = ml_ledger.resolve_horizon_lineups(
        conn, horizon=horizon, season_id=opp["season_id"], match_id=opp["match_id"],
        home_team_id=schedule["home_team_id"], away_team_id=schedule["away_team_id"], deadline_at=cutoff)
    xi = {}
    if horizon == "T60":
        xi = _opta_xi(conn, lineup, cutoff=min(observed, cutoff),
                      identity=None if expired else identity, retry=retry)
    if expired or (not retry and now == deadline and xi is None):
        reason = ml_ledger.MISSING_CONFIRMED_XI_FALLBACK if xi is None else "DEADLINE_EXCEEDED"
        return ml_ledger.forecast_miss(conn, opp, MATCHNET_V51_SYSTEM_ID, reason)
    if xi is None:
        if retry:
            raise ml_ledger.DuplicateConflictError("Changed confirmed XI on redelivery")
        return dict(status="pending", opportunity_id=oid, reason_code=ml_ledger.MISSING_CONFIRMED_XI_FALLBACK)
    if horizon == "T60" and not retry:
        # A newer withdrawal or revision after the input cutoff must stop the
        # external publisher too. SQL 238 rechecks the prefix at publication.
        current = ml_ledger.resolve_horizon_lineups(
            conn, horizon=horizon, season_id=opp["season_id"], match_id=opp["match_id"],
            home_team_id=schedule["home_team_id"], away_team_id=schedule["away_team_id"], deadline_at=now)
        if any(current[k] != lineup[k] for k in ("home_observation", "away_observation")):
            # No native publication yet. A fresh preparation is still possible
            # even if the incumbent's earlier signed receipt was rejected.
            return dict(status="pending", opportunity_id=oid, reason_code=ml_ledger.MISSING_CONFIRMED_XI_FALLBACK)
    ko = utc(opp["scheduled_kickoff_at"])
    latest = max(observed, available)
    asof = max(schedule["observed_at"], schedule["received_at"], schedule["db_recorded_at"])
    data = dict(match_id=str(opp["match_id"]), horizon=horizon, kickoff=ko.isoformat(),
                fixture_asof=asof.isoformat(), latest=latest.isoformat(), fixture=fixture, completed=completed,
                history_through=history_through(ko, horizon).isoformat(), **xi)
    if public_snapshot is not None:
        data["public_snapshot"] = public_snapshot
    validate_matchnet_issue_input(data, coverage=coverage, expected_coverage_sha256=expected_coverage_sha256,
                                  issued_at=retry or now)
    return dict(data=data, lineup=lineup)


def _mirror(verifier_conn, archive, key, opportunity_id):
    result = ml_ledger.reconcile_archived_receipt_to_ledger(
        verifier_conn, archive=archive, receipt_key=key, opportunity_id=opportunity_id)
    if result["status"] == "reconciled":
        result["status"] = "issued"
    return dict(result, receipt_key=key)


def issue_matchnet_v51_challenger(
    conn, *, verifier_conn, adapter: MatchNetSubprocessAdapter, ledger, archive: ml_archive.ExternalReceiptArchive,
    opportunity_id, release_id, input_snapshot_id, identity_map_sha256, fixture, completed,
    coverage, expected_coverage_sha256, latest_observation_at, latest_available_at, public_snapshot=None,
):
    """Admit a canonical forecast, or close the opportunity with a system-specific miss.

    Call from an idle writer connection. Use a separate receipt verifier so a
    lost mirror can be retried after the deadline without re-stamping the issue.
    The fixture carries Opta team IDs. Sport IDs for observations come only from
    the immutable schedule. A pending XI is never a miss before the deadline.
    """
    if conn is verifier_conn or conn.info.transaction_status or verifier_conn.info.transaction_status:
        raise ml_ledger.LedgerValidationError("Use separate idle writer and receipt verifier connections")
    oid, rid, sid = map(ml_registry.parse_uuid, (opportunity_id, release_id, input_snapshot_id))
    identity = ml_registry.parse_sha256(identity_map_sha256)
    observed, available = utc(latest_observation_at), utc(latest_available_at)
    scope = dict(opportunity_id=oid, system_id=MATCHNET_V51_SYSTEM_ID, release_id=rid)
    with conn.transaction():
        opp = ml_ledger._opportunity(conn, scope)
        _check_opportunity(conn, opp, rid, adapter)
        key = ml_archive.lookup_receipt_key(archive, dict(**ml_ledger._scope(opp), candidate=scope))
        try:
            signed, _ = ml_archive.read_receipt(archive, key)
        except FileNotFoundError:
            signed = None
        if signed is None and ml_ledger._existing(conn, opp, scope):
            raise ArchiveIntegrityError("An existing MatchNet issue lacks its signed receipt")
        prepared = _prepare_issue(
            conn, opp=opp, now=_database_now(conn), available=available, observed=observed, identity=identity,
            fixture=fixture, completed=completed, public_snapshot=public_snapshot, coverage=coverage,
            expected_coverage_sha256=expected_coverage_sha256, retry=timestamp(signed["issued_at"]) if signed else None)
        if "status" in prepared:
            return prepared
    data, lineup = prepared["data"], prepared["lineup"]
    provenance = _provenance(data, coverage)
    digest = _HASH(data)
    if signed is not None:
        candidate = signed["candidate"]
        meta = _with_cutoff(signed["matchnet"])
        expected = dict(opportunity_id=str(oid), release_id=str(rid), input_snapshot_id=str(sid),
                        latest_available_at=available.isoformat(), latest_observation_at=observed.isoformat(),
                        input_manifest_sha256="\\x" + digest.hex(),
                        lineup_snapshot_sha256="\\x" + lineup["lineup_snapshot_sha256"].hex())
        if (any(candidate[k] != v for k, v in expected.items()) or signed["identity_map_sha256"] != identity.hex()
                or any(meta[k] != v for k, v in provenance.items())):
            raise ml_ledger.DuplicateConflictError("Divergent MatchNet receipt retry")
        return _mirror(verifier_conn, archive, key, oid)

    # 238 will reject a snapshot created even a microsecond after publication.
    # No database lock or transaction is held during either Python invocation.
    ml_archive.archive_input(archive, coverage)
    bound = ml_ledger.register_forecast_input(
        conn, archive=archive, inputs=data, identity=identity, opportunity=opp, release_id=rid,
        input_snapshot_id=sid, observed=observed, available=available, lineup_info=lineup)
    replacement = bound.get("replacement_id")
    ledger = wire.opportunity_ledger(ledger, replacement)
    options = {"replacement_id": replacement} if replacement else {}
    receipt = adapter.issue(data, ledger=ledger, coverage=coverage, expected_coverage_sha256=expected_coverage_sha256, **options,
                            stage=lambda candidate: _stage(archive, opp, candidate, provenance))
    return _publish_native(verifier_conn, adapter, archive, ledger, receipt, scope, sid, bound, lineup,
                           provenance, observed, available)


def _stage_key(opp):
    scope = ml_ledger._scope(opp)
    suffix = "/" + scope["replacement_id"] if "replacement_id" in scope else ""
    return f"matchnet/staging/{scope['experiment_id']}/{scope['fixture']}/{scope['horizon']}{suffix}.json"


def _stage(archive, opp, receipt, provenance):
    # This signed conditional write and read-back precede visibility in records/.
    key = _stage_key(opp)
    payload = dict(native=json.loads(receipt.wire()), coverage_sha256=provenance["coverage_sha256"],
                   opportunity_id=str(opp["opportunity_id"]))
    ml_archive.write_staging(archive, key, payload)


def _restore_stage(archive, opp, root):
    key = _stage_key(opp)
    try:
        payload = ml_archive.read_staging(archive, key)
    except FileNotFoundError:
        if opp["schedule_revision"] == 1:
            return None
        try:
            payload = ml_archive.read_staging(archive, _stage_key(dict(opp, schedule_revision=1)))
        except FileNotFoundError:
            return None
        if payload["opportunity_id"] != str(opp["opportunity_id"]):
            return None
    if payload["opportunity_id"] != str(opp["opportunity_id"]):
        raise ArchiveIntegrityError("Mismatched native staging key")
    digest = ml_registry.parse_sha256(payload["native"]["record"]["archive"]).hex()
    pin = ml_registry.parse_sha256(payload["coverage_sha256"]).hex()
    data = archive.read(f"inputs/{digest}.json")
    coverage = archive.read(f"inputs/{pin}.json")
    if hashlib.sha256(data).hexdigest() != digest or hashlib.sha256(coverage).hexdigest() != pin:
        raise ArchiveIntegrityError("Corrupt staged publication inputs")
    _save_proof(root, digest, json.loads(data), json.loads(coverage))
    return _WIRE(payload["native"]) + b"\n"


def _publish_native(verifier_conn, adapter, archive, ledger, receipt, scope, sid, bound, lineup,
                    provenance, observed, available):
    stamp = timestamp(receipt.record["issued"])
    file_hash = ml_archive.put_verified(archive, ml_archive.native_receipt_key(receipt.receipt_sha256), receipt.wire())
    features = adapter.features_sha256(ledger, receipt.input_sha256)
    files = adapter.bundle.file_hashes
    # No further database dependency until after both receipts are durable.
    candidate = ml_ledger._candidate(
        **scope, input_snapshot_id=sid, input_manifest_sha256=receipt.input_sha256, grid=receipt.record["grid"],
        tail_policy="truncate_and_renormalize", computed_at=stamp, latest_observation_at=observed,
        latest_available_at=available, lineup_info=lineup, filter_state_sha256=files["filters.pkl"],
        filter_state_uri=f"{MATCHNET_V51_BUNDLE_URI}/filters.pkl", calibration_sha256=files["predictor.pkl"],
        feature_vector_sha256=features)
    bound["candidate"] = {k: ml_ledger._json_field(v) for k, v in candidate.items()}
    bound["matchnet"] = dict(provenance, receipt_sha256=receipt.receipt_sha256, file_sha256=file_hash.hex())
    ml_ledger._publish(bound, archive, stamp)
    return _mirror(verifier_conn, archive, ml_archive.receipt_key(bound), scope["opportunity_id"])


def _local_candidate(root, path):
    """Keep torn bytes for inspection. Never interpret I/O errors as absence."""
    if path.is_symlink():
        raise ArchiveIntegrityError("Symlink in native ledger")
    try:
        raw = path.read_bytes()
    except FileNotFoundError:
        return None
    try:
        envelope = json.loads(raw)
        record = envelope["record"]
        if (set(envelope) == {"record", "sha256"} and isinstance(record, dict) and set(record) == _RECORD
                and envelope["sha256"] == _HASH(record).hex() and raw == _WIRE(envelope) + b"\n"):
            return raw
    except (ValueError, KeyError, TypeError):
        pass
    folder = root / "quarantine"
    if folder.is_symlink():
        raise ArchiveIntegrityError("Unsafe quarantine")
    folder.mkdir(mode=0o700, exist_ok=True)
    wire.sync_directory(root)
    os.replace(path, folder / f"{path.name}.{os.urandom(16).hex()}.corrupt")
    wire.sync_directory(folder)
    wire.sync_directory(path.parent)
    return None


def recover_native_publication(conn, *, verifier_conn, adapter, ledger, archive, opportunity):
    """Finish an interrupted upload from the private runner ledger, never re-issue.

    Only the original precommitted snapshot, original native bytes, archived
    coverage, verified clock prefix and exact cold replay authorize this path.
    """
    mid, horizon = str(opportunity["match_id"]), opportunity["horizon"]
    root = adapter._ledger(wire.opportunity_ledger(ledger, ml_ledger._scope(opportunity).get("replacement_id")))
    if hasattr(adapter, "require_idle"):
        adapter.require_idle(mid, horizon)
    with wire.claim(root, mid, horizon) as pending:
        # Inspect the frozen CLI's private file too. SIGKILL can leave a
        # complete candidate on either side of the fsync/rename boundary.
        candidates = {_local_candidate(root, p) for p in (
            _record_path(root, mid, horizon), pending.with_suffix(".ready"), pending)}
        candidates.add(_restore_stage(archive, opportunity, root))
        candidates.discard(None)
        if not candidates:
            return None
        if len(candidates) != 1:
            raise ArchiveIntegrityError("Conflicting native publications")
        return _recover_candidate(conn, verifier_conn, adapter, root, archive, opportunity, candidates.pop())


def _recover_candidate(conn, verifier_conn, adapter, root, archive, opportunity, raw):
    mid, horizon = str(opportunity["match_id"]), opportunity["horizon"]
    envelope = json.loads(raw)
    record = envelope["record"]
    stamp = timestamp(record["issued"])
    ml_ledger._check_window(dict(window_open_at=opportunity["window_open_at"],
                                 deadline=opportunity["target_issue_at"]), stamp)
    digest = ml_registry.parse_sha256(record["archive"]).hex()
    receipt = _read_receipt(root, mid, horizon, digest, adapter.bundle.manifest_sha256_hex, envelope["sha256"], raw=raw)
    data = json.loads((root / "inputs" / (digest + ".json")).read_bytes())
    coverage = json.loads((root / "coverage" / (digest + ".json")).read_bytes())["coverage"]
    provenance = _provenance(data, coverage)
    pin = provenance["coverage_sha256"]
    if archive.read(f"inputs/{pin}.json") != _WIRE(coverage):
        raise ArchiveIntegrityError("Changed pre-publication calendar")
    cutoff = timestamp(data["latest"])
    oid, rid = opportunity["opportunity_id"], opportunity["challenger_release_id"]
    sid = ml_ledger.deterministic_snapshot_id(oid, MATCHNET_V51_SYSTEM_ID, data["latest"])
    scope = dict(opportunity_id=oid, system_id=MATCHNET_V51_SYSTEM_ID, release_id=rid)
    with conn.transaction():
        opp = ml_ledger._opportunity(conn, scope)
        _check_opportunity(conn, opp, rid, adapter)
        original = conn.execute("""
            SELECT s.identity_map_sha256,s.source_manifest_sha256,s.source_manifest_uri
            FROM ml_shadow.input_snapshots s JOIN ml_shadow.snapshot_sources src USING(snapshot_id)
            WHERE s.snapshot_id=%s AND s.created_at<=%s AND s.as_of=%s AND s.observation_cutoff=%s
              AND src.source_kind='forecast_input' AND src.source_revision=%s AND src.content_sha256=%s
        """, (sid, stamp, cutoff, cutoff, f"{oid}/{rid}", bytes.fromhex(digest))).fetchone()
        if not original or opp["closed"]:
            raise ArchiveIntegrityError("Missing or closed pre-publication snapshot")
        prepared = _prepare_issue(conn, opp=opp, now=_database_now(conn), available=cutoff, observed=cutoff,
                                  identity=original[0],
                                  fixture=data["fixture"], completed=data["completed"],
                                  public_snapshot=data.get("public_snapshot"), coverage=coverage,
                                  expected_coverage_sha256=pin, retry=stamp)
        if prepared["data"] != data:
            raise ArchiveIntegrityError("Publication input differs from immutable observations")
    # An uncommitted candidate must survive a byte-exact cold replay before
    # it can claim either the immutable archive key or the visible ledger.
    with tempfile.TemporaryDirectory() as work:
        replay = Path(work)
        _save_proof(replay, digest, data, coverage)
        _commit_native(replay, receipt)
        adapter.replay(ledger=replay, match_id=mid, horizon=horizon, expected_input_sha256=digest,
                       expected_receipt_sha256=receipt.receipt_sha256)
    bound = dict(**ml_ledger._scope(opp), window_open_at=opp["window_open_at"], deadline=opp["deadline"],
                 identity_map_sha256=original[0].hex(), source_manifest_sha256=original[1].hex(),
                 source_manifest_uri=original[2])
    _stage(archive, opp, receipt, provenance)
    _commit_native(root, receipt)
    return _publish_native(verifier_conn, adapter, archive, root, receipt, scope, sid, bound, prepared["lineup"],
                           provenance, cutoff, cutoff)


def replay_and_verify_matchnet_issue(conn, *, adapter, archive, issue_id):
    """Restore from signed external storage into a new ledger, even on a different worker."""
    from psycopg.rows import dict_row

    iid = ml_registry.parse_uuid(issue_id)
    with conn.cursor(row_factory=dict_row) as cur:
        row = cur.execute(
            """SELECT i.experiment_id,i.season_id,i.match_id,i.system_id,i.horizon,o.opportunity_kind,o.schedule_revision,i.opportunity_id,
                      i.input_manifest_sha256,i.feature_vector_sha256,i.issued_at
               FROM ml_shadow.forecast_issues i JOIN ml_shadow.forecast_opportunities o USING(opportunity_id)
               WHERE i.issue_id=%s AND i.system_id=%s AND i.is_canonical_primary""",
            (iid, MATCHNET_V51_SYSTEM_ID)).fetchone()
    if not row:
        raise LookupError(f"Unknown canonical MatchNet issue {iid}")
    key = ml_archive.lookup_receipt_key(archive, dict(**ml_ledger._scope(row), candidate=row))
    signed, _ = ml_archive.read_receipt(archive, key)
    meta = _with_cutoff(signed["matchnet"])
    digest = row["input_manifest_sha256"].hex()
    raw = archive.read(ml_archive.native_receipt_key(meta["receipt_sha256"]))
    if hashlib.sha256(raw).hexdigest() != meta["file_sha256"]:
        raise ArchiveIntegrityError("Archived MatchNet receipt file changed")
    source = archive.read(f"inputs/{digest}.json")
    coverage = json.loads(archive.read(f"inputs/{ml_registry.parse_sha256(meta['coverage_sha256']).hex()}.json"))
    proof = dict(coverage=coverage, provenance=_provenance(json.loads(source), coverage))
    if any(meta[k] != v for k, v in proof["provenance"].items()):
        raise ArchiveIntegrityError("Archived coverage changed")
    mid, horizon = str(row["match_id"]), row["horizon"]
    with tempfile.TemporaryDirectory() as td:
        root = Path(td)
        for folder in ("records", "inputs", "coverage"):
            (root / folder).mkdir()
        _record_path(root, mid, horizon).write_bytes(raw)
        (root / "inputs" / (digest + ".json")).write_bytes(source)
        (root / "coverage" / (digest + ".json")).write_bytes(_WIRE(proof))
        replay = adapter.replay(ledger=root, match_id=mid, horizon=horizon, expected_input_sha256=digest,
                                expected_receipt_sha256=meta["receipt_sha256"])
        record = json.loads(raw)["record"]
        if (timestamp(record["issued"]) != row["issued_at"]
                or adapter.features_sha256(root, digest) != row["feature_vector_sha256"]):
            raise ml_ledger.ReplayMismatchError("Different publication clock or feature vector")
    result = ml_ledger.verify_deterministic_replay(
        conn, issue_id=iid, archive=archive, replayed_grid=record["grid"], tol=0.)
    return dict(result, native_receipt_sha256=meta["receipt_sha256"], input_sha256=digest,
                max_abs_diff=replay["max_abs_diff"], cells=replay["cells"])
