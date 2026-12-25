"""Incremental, resumable orchestrator for PannaData (blocs A+B+C+D) sync into Agonetic RDS."""

from collections import defaultdict
from datetime import datetime, timezone
import hashlib
from http.client import IncompleteRead
import json
import os
from pathlib import Path
import re
import shutil
import tempfile
import time
import urllib.request
import uuid

from .catalog import (
    FBREF_ASSETS, OPTA_CORE_ASSETS, UNDERSTAT_ASSETS, asset_sort_key, classify_asset,
    discover_github_assets, retry_download,
)
from ..match_reports import apply_reports
from .extra_time import settle_scores
from .shoot_outs import settle_shoot_outs
from .goal_figures import load_goal_figures
from .halves import RawHalves, settle_opta_halves, settle_shots_by_order
from .ingest import (
    _drain_shots_agg_pending,
    load_events,
    load_fbref_asset,
    load_fixtures,
    load_lineups,
    load_match_actions,
    load_player_stats,
    load_players_bio,
    load_shot_aggregates,
    load_shot_events,
    load_squads,
    load_understat_asset,
    load_xmetrics,
    read_players_bio_map,
)
from .reep import (
    REEP_RELEASE_JSON_SHA256,
    REEP_RELEASE_STAMP,
    build_reep_index,
    collect_db_candidate_keys,
    record_reep_attribution,
    require_opta_coverage,
    stage_reverse_transfermarkt_reads,
    promote_staged_reverse_transfermarkt,
    generate_stub_merge_reviews,
    verify_and_prepare_reep_dir,
)


def _log(event: str, **fields):
    print(json.dumps({"event": event, "at": datetime.now(timezone.utc).isoformat(), **fields}, default=str), flush=True)


_HEX_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_IDENTITY_HANDLERS = {"opta_fixtures", "opta_lineups", "opta_player_stats"}
_IDENTITY_PENDING = "complete:identity_pending"
_NATIVE_SQUADS = "complete:native_squads=v1"
_NATIVE_IDENTITY = "complete:native_identity=v1"
_NATIVE_EVIDENCE = "complete:native_identity=v2:"
_NATIVE_DEFERRED = {"opta_fixtures", "opta_lineups"}
_NATIVE_PREREQUISITES = _IDENTITY_HANDLERS | {"opta_players", "squads"}
_REQUIRED_ASSETS = {
    "opta-latest": OPTA_CORE_ASSETS,
    "fbref-latest": FBREF_ASSETS,
    "understat-latest": UNDERSTAT_ASSETS,
}


def _uses_identity(tag: str, handler: str | None) -> bool:
    return handler in _IDENTITY_HANDLERS or tag in ("fbref-latest", "understat-latest")


def _native_unbound(conn, handler):
    """Include members skipped before their fixture was mapped. Exclude settled keys."""
    kind = "team" if handler == "opta_fixtures" else "player"
    return conn.execute("""
        SELECT EXISTS (
            SELECT 1 FROM (
                SELECT provider_key FROM ops.native_identity_candidates
                WHERE entity_type=%(kind)s AND reason IN ('unconfirmed_lineup','unconfirmed_schedule','provider_disagreement')
                UNION ALL
                SELECT CASE WHEN %(kind)s='team' THEN club_key ELSE player_key END
                FROM ops.native_squad_memberships
                WHERE observed_at=(SELECT max(observed_at) FROM ops.native_squad_snapshots)
            ) k
            WHERE NOT EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type=%(kind)s
                              AND p.provider='opta' AND p.provider_key=k.provider_key)
              AND NOT EXISTS (SELECT 1 FROM ops.native_identity_candidates h WHERE h.entity_type=%(kind)s
                              AND h.provider_key=k.provider_key AND h.reason='contradictory_lineup')
        )
    """, {"kind": kind}).fetchone()[0]


def _released_roster_vetoes(conn):
    """Wake only on a change in the verdict for a previously disputed lineup.

    An agreement never grants a link here. Recheck the whole verified file,
    unique mutual match, current holds and club evidence in the loader.
    Historical candidates remain after acceptance. Keep their contribution
    stable so the newly accepted owner does not itself wake other players.
    """
    from .native_identity import roster_vetoes

    proposals = [(key, pid, 1) for key, pid in conn.execute("""
        SELECT provider_key, candidate_ids[1]
        FROM ops.native_identity_candidates
        WHERE entity_type='player' AND reason='provider_disagreement'
          AND cardinality(candidate_ids)=1
    """)]
    held = roster_vetoes(conn, proposals)
    return sorted((key, pid) for key, pid, _ in proposals if key not in held)


def _native_evidence_checkpoint(conn, handler, asset):
    """A bounded wake-up signal, never proof of ownership.

    Check the release season and its predecessor for late reports across the
    summer boundary. Hash actual evidence, not collection times or attempts.
    The loader still evaluates the complete verified file and all vetoes.
    """
    from .native_identity import independent_lineup_rows

    stamp = asset.get("updated_at") or datetime.now(timezone.utc)
    if isinstance(stamp, str):
        stamp = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
    season = stamp.year - int(stamp.month < 7)
    rows = []
    for sid in (season, season - 1):
        if handler == "opta_fixtures":
            from .reconcile import direct_pitch_results

            # A new current key or a released hold may make an old score
            # admissible even when the match row itself did not change.
            rows.extend(direct_pitch_results(conn, sid, limit=512))
        else:
            ids = [row[0] for row in conn.execute("""
                SELECT m.id FROM core.matches m WHERE m.season_id=%s::smallint AND m.status='finished'
                  AND m.match_date IS NOT NULL
                  AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='match'
                              AND p.entity_id=m.id AND p.provider='pitchapi' AND p.is_current)
                  AND EXISTS (SELECT 1 FROM core.provider_ids o WHERE o.entity_type='match'
                              AND o.entity_id=m.id AND o.provider='opta' AND o.is_current)
                ORDER BY m.match_date DESC,m.id DESC LIMIT 512
            """, (sid,))]
            for mid, team, player, shirt, played in sorted(independent_lineup_rows(conn, ids, with_minutes=True)):
                # Preserve the old fingerprint where minutes are unavailable.
                rows.append((mid, team, player, shirt) if played is None else (mid, team, player, shirt, played))
    if handler == "opta_fixtures":
        from .native_identity import pitch_team_spellings
        from .native_schedule import historical_schedule

        spellings = {}
        results = historical_schedule(conn, datetime.now(timezone.utc).date(), spellings=spellings)
        sides = {side for row in rows for side in row[2:4]}
        sides.update(side for row in results for side in row[1:3])
        for team, names in pitch_team_spellings(conn, sides).items():
            spellings.setdefault(team, set()).update(names)
        rows.extend(sorted(set(results)))
        rows.extend((team, sorted(names)) for team, names in sorted(spellings.items()) if names)
    else:
        from .native_identity import pitch_player_spellings

        # A shirt and appearance can predate the first independent spelling.
        names = pitch_player_spellings(conn, {row[2] for row in rows})
        rows.extend(("pitch", pid, sorted(forms)) for pid, forms in sorted(names.items()) if forms)
        rows.extend(("released", key, pid) for key, pid in _released_roster_vetoes(conn))
    if not rows:
        return _NATIVE_IDENTITY
    return _NATIVE_EVIDENCE + hashlib.sha256(json.dumps(rows, default=str).encode()).hexdigest()


def native_health_status(evidence: dict) -> str:
    """Require a complete snapshot and an independent signal before clearing the alarm."""
    def positive(field):
        value = evidence.get(field)
        return type(value) is int and value > 0

    if (evidence.get("status") == "ok" and evidence.get("schema_ready") is True
            and evidence.get("registry_ready") is True and evidence.get("observed_at")
            and all(positive(k) for k in ("memberships", "clubs", "linked_players", "linked_clubs"))
            and (positive("lineup_confirmed") or positive("tm_confirmed"))):
        return "ok"
    return "degraded"


def _native_guard_ok(conn, *, stage: str) -> bool:
    from .identity_guard import require_preserved

    counts = ("baseline_keys", "current_keys", "missing", "reassigned", "demoted", "reactivated",
              "hidden", "unblocked", "redirects_changed", "batch_additions", "concurrent_additions", "baseline_decisions",
              "decisions_changed", "baseline_names", "names_lost", "batch_losses", "batch_reactivated",
              "run_additions", "retired", "batches", "held_proposals", "duplicates",
              "opta_keys_lost", "batch_keys_lost", "drift")
    try:
        report = require_preserved(conn)
    except Exception as exc:
        report = getattr(exc, "report", {})
        reason = report.get("reason")
        if reason not in ("baseline_missing", "identity_constraints_missing"):
            reason = "baseline_changed" if report else "verification_failed"
        _log("native_identity_guard_failed", stage=stage, reason=reason, error_code=type(exc).__name__,
             **{k: report[k] for k in counts if k in report})
        return False
    _log("native_identity_guard", stage=stage, batch=report["batch"],
         **{k: report[k] for k in counts if k in report})
    return True


def _native_evidence(conn, squad_asset: dict) -> dict:
    """Re-evaluate independent evidence on unchanged nights as well as after a new import."""
    from .native_identity import refresh_native_identity

    try:
        with conn.transaction():
            evidence = refresh_native_identity(conn)
            if not _asset_is_current(conn, squad_asset["release_tag"], squad_asset["name"],
                                     squad_asset.get("sha256"), squad_asset.get("updated_at"),
                                     native_squads=True):
                return {"status": "snapshot_mismatch"}
            return evidence or {"status": "missing"}
    except Exception as exc:
        _log("native_identity_warn", error_code=type(exc).__name__)
        return {"status": "error", "error_code": type(exc).__name__}


class PannaIntegrityError(RuntimeError):
    """Raised when a PannaData asset fails byte-size or SHA-256 verification (PN-83 / F06)."""


def _hash_local_file(path: Path) -> tuple[str, int]:
    h = hashlib.sha256()
    size = 0
    with path.open("rb") as fh:
        while True:
            chunk = fh.read(1024 * 1024)
            if not chunk:
                break
            h.update(chunk)
            size += len(chunk)
    return h.hexdigest(), size


def _materialize_ephemeral(
    asset: dict,
    scratch_dir: Path,
    token: str | None = None,
) -> tuple[Path, bool, str, int]:
    """Return (local_path, should_delete_after_use, actual_sha256, actual_size) with SHA-256 & byte-size verification (PN-83 / F06).

    Remote downloads stream to a `.part` file, verify declared size/sha256 before atomic `os.replace`,
    and unlink `.part` immediately on any mismatch or error.
    """
    expected_size = asset.get("size")
    raw_sha = (asset.get("sha256") or "").strip()
    has_sha_prefix = raw_sha.lower().startswith("sha256:")
    expected_sha = raw_sha.lower().removeprefix("sha256:") or None
    # R3-P1-8: Reject explicit empty/malformed "sha256:..." BEFORE both local and remote download branches!
    if has_sha_prefix and (not expected_sha or not _HEX_SHA256_RE.match(expected_sha)):
        raise PannaIntegrityError(f"SHA256_MALFORMED:{asset.get('name')}:expected={raw_sha}")

    def _verify_local_sha(actual_sha: str) -> None:
        if not expected_sha:
            return
        # R2-P1-10: Fail closed on explicit 'sha256:...' digest OR any valid 64-hex digest; preserve bare legacy test labels!
        if has_sha_prefix or _HEX_SHA256_RE.match(expected_sha):
            if actual_sha != expected_sha:
                raise PannaIntegrityError(f"SHA256_MISMATCH:{asset.get('name')}:expected={raw_sha},actual={actual_sha}")

    if asset.get("path"):
        local_p = Path(asset["path"])
        actual_sha, actual_size = _hash_local_file(local_p)
        if expected_size is not None and int(expected_size) > 0 and actual_size != int(expected_size):
            raise PannaIntegrityError(f"SIZE_MISMATCH:{asset.get('name')}:expected={expected_size},actual={actual_size}")
        _verify_local_sha(actual_sha)
        return local_p, False, actual_sha, actual_size

    url = asset["url"]
    if url.startswith("file://"):
        local_p = Path(url.removeprefix("file://"))
        actual_sha, actual_size = _hash_local_file(local_p)
        if expected_size is not None and int(expected_size) > 0 and actual_size != int(expected_size):
            raise PannaIntegrityError(f"SIZE_MISMATCH:{asset.get('name')}:expected={expected_size},actual={actual_size}")
        _verify_local_sha(actual_sha)
        return local_p, False, actual_sha, actual_size

    scratch_dir.mkdir(parents=True, exist_ok=True)
    # P1-12c: Unique per-call suffix prevents concurrent callers in a shared scratch dir from clobbering each other!
    uniq = uuid.uuid4().hex[:8]
    tmp_path = scratch_dir / f"{asset['release_tag']}__{asset['name']}.{uniq}.tmp"
    part_path = scratch_dir / f"{asset['release_tag']}__{asset['name']}.{uniq}.part"
    headers = {"User-Agent": "vega-sport-panna-sync"}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, headers=headers)

    def download():
        h = hashlib.sha256()
        bytes_written = 0
        with urllib.request.urlopen(req, timeout=180) as resp, part_path.open("wb") as out:
            while True:
                chunk = resp.read(1024 * 1024)
                if not chunk:
                    # HTTPResponse.read(n) can signal EOF without raising on a short body.
                    remaining = getattr(resp, "length", None)
                    if remaining:
                        raise IncompleteRead(b"", remaining)
                    break
                out.write(chunk)
                h.update(chunk)
                bytes_written += len(chunk)
        return h.hexdigest(), bytes_written

    try:
        actual_sha, bytes_written = retry_download(download)
        if expected_size is not None and int(expected_size) > 0 and bytes_written != int(expected_size):
            raise PannaIntegrityError(f"SIZE_MISMATCH:{asset.get('name')}:expected={expected_size},actual={bytes_written}")
        if expected_sha and actual_sha != expected_sha:
            raise PannaIntegrityError(f"SHA256_MISMATCH:{asset.get('name')}:expected={expected_sha},actual={actual_sha}")
        os.replace(part_path, tmp_path)
    except Exception:
        part_path.unlink(missing_ok=True)
        raise
    return tmp_path, True, actual_sha, bytes_written


def _is_refreshable_integrity_error(exc: PannaIntegrityError) -> bool:
    """True only for size/digest drift that can result from an upstream mid-sync re-upload."""
    msg = str(exc)
    return msg.startswith(("SIZE_MISMATCH:", "SHA256_MISMATCH:"))


def _is_remote_asset(asset: dict) -> bool:
    if asset.get("path"):
        return False
    url = (asset.get("url") or "").strip().lower()
    return url.startswith(("http://", "https://"))


def _refresh_remote_asset(asset: dict, *, token: str | None = None) -> dict | None:
    """Re-query GitHub release metadata for a single asset's release tag."""
    tag = asset["release_tag"]
    name = asset["name"]
    for candidate in discover_github_assets(token=token, releases=(tag,)):
        if candidate.get("release_tag") == tag and candidate.get("name") == name:
            return candidate
    return None


def _materialize_with_metadata_retry(
    asset: dict,
    scratch_dir: Path,
    *,
    token: str | None = None,
    allow_refresh: bool = False,
) -> tuple[dict, tuple[Path, bool, str, int]]:
    """Materialize an asset, retrying once with fresh GitHub metadata if upstream updated it mid-sync.

    Fails closed (re-raises the original PannaIntegrityError) when refresh is disabled, the asset is
    local, the error is malformed metadata, GitHub cannot be queried, or upstream metadata is unchanged.
    """
    try:
        return asset, _materialize_ephemeral(asset, scratch_dir, token=token)
    except PannaIntegrityError as exc:
        if not allow_refresh or not _is_remote_asset(asset) or not _is_refreshable_integrity_error(exc):
            raise
        try:
            refreshed = _refresh_remote_asset(asset, token=token)
        except Exception as refresh_exc:
            _log(
                "asset_metadata_refresh_warn",
                release=asset.get("release_tag"),
                asset=asset.get("name"),
                detail=f"{type(refresh_exc).__name__}: {str(refresh_exc)[:200]}",
            )
            raise exc from refresh_exc
        if refreshed is None:
            raise
        old_sig = (asset.get("sha256"), asset.get("size"), asset.get("updated_at"), asset.get("url"))
        new_sig = (refreshed.get("sha256"), refreshed.get("size"), refreshed.get("updated_at"), refreshed.get("url"))
        if new_sig == old_sig:
            raise
        _log(
            "asset_metadata_refreshed",
            release=asset["release_tag"],
            asset=asset["name"],
            reason=str(exc)[:200],
            old_size=asset.get("size"),
            new_size=refreshed.get("size"),
            old_sha256=asset.get("sha256"),
            new_sha256=refreshed.get("sha256"),
        )
        return refreshed, _materialize_ephemeral(refreshed, scratch_dir, token=token)


def _asset_is_current(
    conn,
    release_tag: str,
    name: str,
    sha256: str | None,
    updated_at: str | None,
    *,
    reep_stamp: str | None = None,
    replay_external: bool = False,
    scheduled: bool = False,
    native_squads: bool = False,
) -> bool:
    row = conn.execute(
        "SELECT status, asset_sha256, asset_updated_at, checkpoint FROM ops.panna_sync_state WHERE release_tag=%s AND asset_name=%s",
        (release_tag, name),
    ).fetchone()
    if not row or row[0] != "ok":
        return False
    if native_squads:
        # A plain or Reep checkpoint cannot vouch for a dated membership
        # snapshot. Require both the checkpoint and the same latest snapshot.
        from .native_identity import needs_native_squads

        if row[3] != _NATIVE_SQUADS or not row[1]:
            return False
        if needs_native_squads(conn, {"updated_at": updated_at, "sha256": sha256 or row[1]}):
            return False
    if reep_stamp and row[3] == _IDENTITY_PENDING:
        return False
    # Older tasks recorded plain "complete" during an outage. A verified replay
    # replaces that checkpoint with the release stamp and is therefore one-shot.
    if scheduled and reep_stamp and row[3] == "complete" and _uses_identity(release_tag, classify_asset(release_tag, name)):
        return False
    # PN-62 / P1-5: Allow targeted replay of frozen FBref/Understat assets when a newer Reep pin unlocks skipped rows.
    # Parse exact token (avoiding substring prefix collisions like reep=2026-11-23.1 matching reep=2026-11-23.10!).
    if release_tag in ("fbref-latest", "understat-latest") and reep_stamp:
        import re as _re

        ckpt = row[3] or ""
        m_reep = _re.search(r"(?:^|[:;])reep=([^:;]+)(?:$|[:;])", ckpt)
        ckpt_stamp = m_reep.group(1) if m_reep else None
        if replay_external and ckpt_stamp != reep_stamp:
            return False
        if ckpt_stamp is not None and ckpt_stamp != reep_stamp:
            return False
    s_clean = (sha256 or "").strip()
    if s_clean:
        # R4-P1-4: Validate sha256 BEFORE checking row[1] and never fall through to timestamp
        # equality when caller supplies a digest while stored asset_sha256 is NULL!
        if s_clean.lower().startswith("sha256:"):
            s_hex = s_clean.lower().removeprefix("sha256:")
            if not _HEX_SHA256_RE.match(s_hex):
                return False
            if not row[1]:
                return False
            return row[1].strip().lower().removeprefix("sha256:") == s_hex
        if not row[1]:
            return False
        if _HEX_SHA256_RE.match(s_clean):
            return row[1].strip().lower().removeprefix("sha256:") == s_clean.lower()
        return row[1] == sha256
    if updated_at and row[2]:
        try:
            u = datetime.fromisoformat(updated_at.replace("Z", "+00:00"))
            return row[2] == u
        except ValueError:
            pass
    return False


def _set_state(conn, asset: dict, status: str, *, rows_processed: int = 0, rows_written: int = 0, checkpoint: str | None = None, error_code: str | None = None, error_detail: str | None = None):
    with conn.transaction():
        conn.execute(
            """INSERT INTO ops.panna_sync_state
                 (release_tag, asset_name, asset_sha256, asset_size, asset_updated_at, status,
                  rows_processed, rows_written, checkpoint, error_code, error_detail, started_at, completed_at, updated_at)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s,
                       CASE WHEN %s = 'running' THEN now() END,
                       CASE WHEN %s = 'ok' THEN now() END,
                       now())
               ON CONFLICT (release_tag, asset_name) DO UPDATE
               SET asset_sha256 = coalesce(EXCLUDED.asset_sha256, ops.panna_sync_state.asset_sha256),
                   asset_size = coalesce(EXCLUDED.asset_size, ops.panna_sync_state.asset_size),
                   asset_updated_at = coalesce(EXCLUDED.asset_updated_at, ops.panna_sync_state.asset_updated_at),
                   status = EXCLUDED.status,
                   rows_processed = EXCLUDED.rows_processed,
                   rows_written = EXCLUDED.rows_written,
                   checkpoint = EXCLUDED.checkpoint,
                   error_code = EXCLUDED.error_code,
                   error_detail = EXCLUDED.error_detail,
                   started_at = CASE WHEN EXCLUDED.status = 'running' THEN now() ELSE ops.panna_sync_state.started_at END,
                   completed_at = CASE WHEN EXCLUDED.status = 'ok' THEN now() ELSE ops.panna_sync_state.completed_at END,
                   updated_at = now()""",
            (
                asset["release_tag"], asset["name"], asset.get("sha256"), asset.get("size"),
                asset.get("updated_at"), status, rows_processed, rows_written, checkpoint,
                error_code, (error_detail or "")[:1000] if error_detail else None,
                status, status,
            ),
        )


def run_sync(
    conn,
    *,
    calc_conn=None,
    assets: list[dict] | None = None,
    scratch_dir: Path | None = None,
    token: str | None = None,
    only: set[str] | None = None,
    force: bool = False,
    dry_run: bool = False,
    with_reep: bool = False,
    reep_dir: Path | None = None,
    reep_expected_stamp: str = REEP_RELEASE_STAMP,
    reep_expected_sha256: str = REEP_RELEASE_JSON_SHA256,
    replay_external: bool = False,
    reep_reverse_tm: bool = False,
    recent_days: int | None = None,
    scheduled: bool = False,
    native_identity: bool = False,
    replay_squads: bool = False,
) -> dict:
    """Discover (or consume) A+B+C+D PannaData assets and sync them incrementally into core.*."""
    t0 = time.monotonic()
    env_reep_dir = os.environ.get("VEGA_REEP_DIR")
    eff_reep_dir = Path(reep_dir) if reep_dir is not None else (Path(env_reep_dir) if env_reep_dir else None)
    use_reep = bool(with_reep or eff_reep_dir is not None or os.environ.get("VEGA_REEP_ENABLED") == "1")
    if native_identity and (use_reep or replay_external or reep_reverse_tm or only or dry_run or force
                            or os.environ.get("VEGA_REEP_ENABLED", "").strip().lower() in ("true", "yes", "on")):
        raise ValueError("Native identity requires a full sync without Reep or a targeted squads replay")
    if replay_squads and (not native_identity or scheduled):
        raise ValueError("Squad replay requires a manual native identity sync")
    identity_source = "native" if native_identity else ("reep" if use_reep else "disabled")
    # Advisory lock prevents overlapping Fargate tasks on the same RDS
    got_lock = conn.execute("SELECT pg_try_advisory_lock(hashtextextended('vega_v2_panna_sync', 0))").fetchone()[0]
    if not got_lock:
        return {
            "status": "locked",
            "identity_source": identity_source,
            "identity_status": "locked",
            "reep_status": ("locked" if use_reep else "disabled"),
            "assets_processed": 0,
            "assets_skipped": 0,
            "rows_written": 0,
            "errors": 0,
        }

    reep_files = None
    reep_index = None
    reep_projected = False
    opta_keys_added = False
    ephemeral_scratch: Path | None = None
    discovered_from_github = assets is None
    eff_token = token or os.environ.get("GITHUB_TOKEN")
    eff_recent_days = int(recent_days) if (recent_days is not None and int(recent_days) > 0 and not force) else None
    sync_started_at = conn.execute("SELECT now()").fetchone()[0] if eff_recent_days is not None else None
    try:
        if native_identity and not _native_guard_ok(conn, stage="before"):
            return {"status": "partial", "identity_source": "native", "identity_status": "blocked",
                    "reep_status": "disabled", "errors": 1}
        if assets is None:
            assets = (discover_github_assets(token=eff_token, releases=("opta-latest",))
                      if replay_squads else discover_github_assets(token=eff_token))
        else:
            assets = sorted([a for a in assets if classify_asset(a["release_tag"], a["name"]) is not None], key=asset_sort_key)

        if only:
            assets = [
                a for a in assets
                if a["name"] in only or a["release_tag"] in only or classify_asset(a["release_tag"], a["name"]) in only
            ]

        errors = 0
        players_bio_asset = next((a for a in assets if classify_asset(a["release_tag"], a["name"]) == "opta_players"), None)
        if scheduled or native_identity:
            required = {"opta-latest": ("squads.parquet", "opta_players.parquet")} if replay_squads else _REQUIRED_ASSETS
            present = {(a["release_tag"], a["name"]) for a in assets}
            missing = [(tag, name) for tag, names in required.items() for name in names
                       if (tag, name) not in present]
            if missing:
                errors = len(missing)
                incomplete = {tag for tag, _ in missing}
                _log("catalog_incomplete", missing=sorted(f"{tag}/{name}" for tag, name in missing))
                # All releases depend on Opta. FBref and Understat are independent
                # of each other, but each must have its own complete set of files.
                if "opta-latest" in incomplete:
                    return {"status": "partial", "identity_source": identity_source, "identity_status": "skipped",
                            "reep_status": "disabled" if native_identity else "skipped", "errors": errors}
                assets = [a for a in assets if a["release_tag"] not in incomplete]
        if replay_squads:
            # Player names are a verified read-only input. Never touch the
            # profile checkpoint, settled match facts or unrelated releases.
            assets = [a for a in assets if classify_asset(a["release_tag"], a["name"]) == "squads"]

        if scratch_dir is not None:
            scratch = Path(scratch_dir)
        else:
            scratch = Path(tempfile.mkdtemp(prefix="vega-panna-scratch-"))
            ephemeral_scratch = scratch
        country_cache = {r[0] for r in conn.execute("SELECT code FROM core.countries")}
        season_cache = {r[0] for r in conn.execute("SELECT id FROM core.seasons")}
        bio_map: dict[str, dict] = {}
        bio_options = {"native_identity": True} if native_identity else {}

        def checked_index(candidates):
            index = build_reep_index(reep_files, candidate_keys=candidates)
            require_opta_coverage(index, required_kinds=("team", "player", "match") if scheduled else ())
            return index

        # Stage 0 Reep preparation strictly OUTSIDE any DB transaction; fail-soft on any error (PN-60).
        if use_reep:
            from .reep import _record_reep_load_state, reset_last_reep_load_state

            reset_last_reep_load_state()
            try:
                reep_files = verify_and_prepare_reep_dir(
                    reep_dir=eff_reep_dir,
                    scratch_dir=scratch,
                    expected_stamp=reep_expected_stamp,
                    expected_release_sha256=reep_expected_sha256,
                )
                bridges_size = reep_files.files["bridges.parquet"].stat().st_size
                if bridges_size > 20 * 1024 * 1024:
                    cands = collect_db_candidate_keys(conn)
                    reep_index = checked_index(cands)
                    reep_projected = True
                else:
                    reep_index = checked_index(None)
                if not dry_run:
                    record_reep_attribution(conn, reep_files)
            except Exception as exc:
                _record_reep_load_state("degraded", error=f"{type(exc).__name__}: {str(exc)[:200]}")
                _log("reep_load_warn", detail=str(exc)[:300])
                reep_index = None
                reep_projected = False

        def _ensure_bio_map():
            nonlocal bio_map, players_bio_asset
            if bio_map or players_bio_asset is None:
                return
            p_path = None
            p_del = False
            try:
                players_bio_asset, mat = _materialize_with_metadata_retry(
                    players_bio_asset,
                    scratch,
                    token=eff_token,
                    allow_refresh=discovered_from_github,
                )
                p_path, p_del = mat[0], mat[1]
                _, _, bio_map = read_players_bio_map(p_path, **bio_options)
                if native_identity and not bio_map:
                    raise PannaIntegrityError("NATIVE_PLAYERS_EMPTY")
            except PannaIntegrityError:
                raise
            except Exception as exc:
                if scheduled or native_identity:
                    raise
                _log("bio_preload_warn", detail=str(exc)[:300])
            finally:
                if p_del and p_path is not None:
                    p_path.unlink(missing_ok=True)

        # P1-4: Drain any pending _shots_agg_pending entries at startup BEFORE skipping unchanged assets!
        if not dry_run and not replay_squads:
            _drain_shots_agg_pending(conn, calc_conn=calc_conn)

        processed = 0
        skipped = 0
        total_written = 0
        details = {}
        squad_asset = None

        for asset in assets:
            tag = asset["release_tag"]
            name = asset["name"]
            handler = classify_asset(tag, name)
            if handler is None:
                continue

            native_squads = native_identity and handler == "squads"
            native_reconcile = native_identity and handler in _NATIVE_DEFERRED
            identity_only = False
            late_evidence = False
            evidence_checkpoint = None
            if native_squads:
                squad_asset = asset
            current = not dry_run and not force and not replay_squads and _asset_is_current(
                conn,
                tag,
                name,
                asset.get("sha256"),
                asset.get("updated_at"),
                reep_stamp=(reep_index.stamp if reep_index is not None else None),
                replay_external=replay_external,
                scheduled=scheduled,
                native_squads=native_squads,
            )
            if native_reconcile and not dry_run:
                prior = conn.execute(
                    """SELECT checkpoint, asset_sha256 FROM ops.panna_sync_state
                       WHERE release_tag=%s AND asset_name=%s AND status='ok'""", (tag, name)
                ).fetchone()
                old = (prior[0] or "") if prior else ""
                deferred = old in (_IDENTITY_PENDING, "complete")
                native_done = old == _NATIVE_IDENTITY or old.startswith(_NATIVE_EVIDENCE)
                waiting = native_done and _native_unbound(conn, handler)
                if not current or deferred or waiting:
                    # Capture before reading the asset so evidence arriving
                    # mid-pass stays eligible on the next run. Only a successful
                    # verified import below may advance the checkpoint.
                    evidence_checkpoint = _native_evidence_checkpoint(conn, handler, asset)
                    late_evidence = waiting and evidence_checkpoint != old
                identity_only = current and (deferred or late_evidence)
            if current and not identity_only:
                skipped += 1
                continue

            # Only enable incremental skipping for assets whose previous import completed cleanly ('ok');
            # retries after a crashed/errored run (or brand-new assets) reload fully. Always compare
            # core.matches.updated_at against this run's sync_started_at (never prev_started_at, because
            # later loaders like load_shot_events/load_xmetrics bump core.matches.updated_at after
            # earlier assets started in the prior run).
            prev_row = (
                conn.execute(
                    "SELECT status, checkpoint FROM ops.panna_sync_state WHERE release_tag=%s AND asset_name=%s",
                    (tag, name),
                ).fetchone()
                if (eff_recent_days is not None and not dry_run)
                else None
            )
            asset_recent_days = eff_recent_days if (eff_recent_days is not None and prev_row and prev_row[0] == "ok") else None
            # A changed pending file still needs the old identity evidence.
            # The second pass remains limited to unsettled facts. Plain stats
            # checkpoints are normal after a native import, not a replay flag.
            recover_identities = False
            if asset_recent_days and (native_identity or reep_index is not None):
                recover_plain = native_reconcile if native_identity else scheduled
                recover_identities = (late_evidence or prev_row[1] == _IDENTITY_PENDING
                                      or (recover_plain and prev_row[1] == "complete"))
            asset_cutoff = sync_started_at

            _log("asset_start", release=tag, asset=name, handler=handler, dry_run=dry_run, identity_only=identity_only)
            # Keep the original successful checkpoint until deferred evidence
            # commits. Otherwise a failed attempt would trigger a full reload.
            if not dry_run and not identity_only:
                _set_state(conn, asset, "running")

            local_path = None
            should_delete = False
            verified_asset = asset
            try:
                asset, mat = _materialize_with_metadata_retry(
                    asset,
                    scratch,
                    token=eff_token,
                    allow_refresh=discovered_from_github and not identity_only,
                )
                local_path, should_delete = mat[0], mat[1]
                if identity_only:
                    expected = (prior[1] or "").strip().lower().removeprefix("sha256:")
                    if not _HEX_SHA256_RE.fullmatch(expected) or len(mat) < 4 or mat[2] != expected:
                        raise PannaIntegrityError("NATIVE_PENDING_DIGEST_MISMATCH")
                verified_asset = asset
                if len(mat) >= 4:
                    raw_sha = (asset.get("sha256") or "").strip().lower().removeprefix("sha256:")
                    persisted_sha = mat[2] if (should_delete or not raw_sha or _HEX_SHA256_RE.match(raw_sha)) else asset["sha256"]
                    verified_asset = {**asset, "sha256": persisted_sha, "size": mat[3]}
                t_asset = time.monotonic()

                # Refresh projected Reep index before external loaders if Opta handlers added new Opta keys
                if reep_projected and opta_keys_added and reep_files is not None and tag in ("fbref-latest", "understat-latest"):
                    try:
                        cands = collect_db_candidate_keys(conn)
                        reep_index = checked_index(cands)
                        opta_keys_added = False
                    except Exception as exc:
                        _record_reep_load_state("degraded", error=f"{type(exc).__name__}: {str(exc)[:200]}")
                        reep_projected = False
                        reep_index = None
                        _log("reep_refresh_warn", detail=str(exc)[:300])

                if handler == "opta_fixtures":
                    r_proc, r_writ, info = load_fixtures(
                        conn, local_path, country_cache, season_cache, dry_run=dry_run, reep_index=reep_index,
                        verified_asset=verified_asset if discovered_from_github and not identity_only else None,
                        identity_only=identity_only,
                    )
                    details[name] = info
                    opta_keys_added = True
                elif dry_run:
                    r_proc, r_writ = 0, 0
                elif handler == "opta_players":
                    r_proc, r_writ, bio_map = load_players_bio(conn, local_path, country_cache, **bio_options)
                    if native_identity and not bio_map:
                        raise PannaIntegrityError("NATIVE_PLAYERS_EMPTY")
                    opta_keys_added = True
                elif native_squads:
                    _ensure_bio_map()
                    squad_asset = verified_asset
                    r_proc, r_writ = load_squads(conn, local_path, country_cache, season_cache,
                                                 verified_asset=verified_asset, bio_map=bio_map)
                elif handler == "squads":
                    r_proc, r_writ = load_squads(conn, local_path, country_cache, season_cache)
                elif handler == "opta_lineups":
                    _ensure_bio_map()
                    r_proc, r_writ = load_lineups(
                        conn,
                        local_path,
                        bio_map,
                        country_cache,
                        reep_index=reep_index,
                        recover_identities=recover_identities,
                        identity_only=identity_only,
                        recent_days=asset_recent_days,
                        sync_started_at=asset_cutoff,
                    )
                    opta_keys_added = True
                elif handler == "opta_events":
                    r_proc, r_writ = load_events(
                        conn, local_path, recent_days=asset_recent_days, sync_started_at=asset_cutoff,
                    )
                elif handler == "opta_shot_events":
                    r_proc, r_writ = load_shot_events(
                        conn,
                        local_path,
                        calc_conn=calc_conn,
                        recent_days=asset_recent_days,
                        sync_started_at=asset_cutoff,
                    )
                    details[name] = {"halves_by_order": settle_shots_by_order(conn, local_path)}
                elif handler == "opta_shots":
                    r_proc, r_writ = load_shot_aggregates(
                        conn, local_path, recent_days=asset_recent_days, sync_started_at=asset_cutoff,
                    )
                elif handler == "opta_player_stats":
                    _ensure_bio_map()
                    r_proc, r_writ = load_player_stats(
                        conn,
                        local_path,
                        bio_map,
                        country_cache,
                        reep_index=reep_index,
                        recover_identities=recover_identities,
                        recent_days=asset_recent_days,
                        sync_started_at=asset_cutoff,
                    )
                    opta_keys_added = True
                    # The last file to say on which side a goal counts, and the only one in a match with little coverage (PN-158).
                    details[name], changed = load_goal_figures(conn, local_path)
                    details[name]["settled"] = settle_scores(conn, changed, recent_days=asset_recent_days)
                    _log("goal_figures", asset=name, **details[name])
                elif handler == "opta_xmetrics_bymatch":
                    r_proc, r_writ = load_xmetrics(
                        conn, local_path, recent_days=asset_recent_days, sync_started_at=asset_cutoff,
                    )
                elif handler == "opta_match_actions":
                    # The only file with a period: it settles the halves of its matches' events and shots (PN-124).
                    halves = defaultdict(RawHalves)
                    r_proc, r_writ = load_match_actions(
                        conn, local_path, recent_days=asset_recent_days, sync_started_at=asset_cutoff, halves=halves,
                    )
                    details[name] = settle_opta_halves(conn, halves, calc_conn=calc_conn)
                    _log("halves_settled", asset=name, **details[name])
                elif tag == "fbref-latest":
                    r_proc, r_writ = load_fbref_asset(conn, name, local_path, reep_index=reep_index)
                elif tag == "understat-latest":
                    r_proc, r_writ = load_understat_asset(conn, name, local_path, reep_index=reep_index)
                else:
                    r_proc, r_writ = 0, 0

                if not dry_run:
                    ckpt = f"complete:reep={reep_index.stamp}" if reep_index is not None else "complete"
                    if use_reep and reep_index is None and _uses_identity(tag, handler):
                        ckpt = _IDENTITY_PENDING
                    if native_squads:
                        ckpt = _NATIVE_SQUADS
                    elif native_reconcile:
                        ckpt = evidence_checkpoint
                    _set_state(conn, verified_asset, "ok", rows_processed=r_proc, rows_written=r_writ, checkpoint=ckpt)
                processed += 1
                total_written += r_writ
                _log("asset_done", release=tag, asset=name, rows_processed=r_proc, rows_written=r_writ, seconds=round(time.monotonic() - t_asset, 2))

            except Exception as exc:
                errors += 1
                err_code = type(exc).__name__.upper()[:60]
                if not dry_run and not identity_only and not conn.closed:
                    try:
                        _set_state(conn, asset, "error", error_code=err_code, error_detail=str(exc))
                    except Exception:
                        pass
                _log("asset_error", release=tag, asset=name, error_code=err_code, detail=str(exc)[:300])
                # Downstream assets commit independently. Keep their checkpoints
                # retryable instead of claiming keys or facts from a stale roster.
                if conn.closed or (native_identity and handler in _NATIVE_PREREQUISITES):
                    break
            finally:
                if should_delete and local_path is not None:
                    local_path.unlink(missing_ok=True)

        # The shoot-outs of the first source's matches, whose kicks come with its shots and not with a file (PN-190).
        if not dry_run and not conn.closed:
            try:
                details["shoot_outs"] = settle_shoot_outs(conn, recent_days=eff_recent_days)
                _log("shoot_outs", **details["shoot_outs"])
            except Exception as exc:
                errors += 1
                _log("shoot_outs_error", error_code=type(exc).__name__.upper()[:60], detail=str(exc)[:300])

        if reep_index is not None and reep_reverse_tm and not dry_run and not conn.closed:
            try:
                if reep_projected and opta_keys_added and reep_files is not None:
                    cands = collect_db_candidate_keys(conn)
                    reep_index = checked_index(cands)
                    opta_keys_added = False
                details["reep_reverse_tm_staged"] = stage_reverse_transfermarkt_reads(conn, reep_index)
                details["reep_reverse_tm_promoted"] = promote_staged_reverse_transfermarkt(conn, reep_index)
                details["reep_stub_merge_reviews"] = generate_stub_merge_reviews(conn, reep_index)
            except Exception as exc:
                _record_reep_load_state("degraded", error=f"{type(exc).__name__}: {str(exc)[:200]}")
                _log("reep_reverse_tm_warn", detail=str(exc)[:300])

        if not dry_run and not conn.closed:
            try:
                details["match_reports"] = apply_reports(conn)  # those read since the last sync (PN-177)
                _log("match_reports", **details["match_reports"])
            except Exception as exc:
                errors += 1
                _log("match_reports_error", error_code=type(exc).__name__.upper()[:60], detail=str(exc)[:300])

        sync_status = "ok" if errors == 0 else "partial"
        reep_status = "disabled"
        reep_error = None
        if use_reep:
            from .reep import get_last_reep_load_state

            load_state = get_last_reep_load_state()
            if load_state.get("status") == "ok" and reep_index is not None:
                reep_status = "ok"
            else:
                reep_status = "degraded"
                reep_error = load_state.get("error") or ("reep_index_unavailable" if reep_index is None else None)
                if sync_status == "ok":
                    sync_status = "degraded"
        identity_status = reep_status
        evidence = {}
        if native_identity:
            identity_status = "skipped"
            if not errors and squad_asset:
                evidence = _native_evidence(conn, squad_asset)
                identity_status = native_health_status(evidence)
            # The preservation check owns an independent read-only transaction.
            # No scheduled marker can be emitted until it has passed.
            if not _native_guard_ok(conn, stage="after"):
                identity_status = "blocked"
                errors += 1
                sync_status = "partial"
            elif not errors and identity_status != "ok":
                sync_status = "degraded"
        summary = {
            "status": sync_status,
            "identity_source": identity_source,
            "identity_status": identity_status,
            "reep_status": reep_status,
            "assets_processed": processed,
            "assets_skipped": skipped,
            "rows_written": total_written,
            "errors": errors,
            "seconds": round(time.monotonic() - t0, 2),
            "recent_days": eff_recent_days,
            "details": details,
        }
        if reep_error is not None:
            summary["reep_error"] = reep_error
        if native_identity:
            summary["identity_evidence"] = evidence
        _log("sync_complete", **{k: v for k, v in summary.items() if k != "details"})
        return summary
    finally:
        if reep_files is not None and reep_files.is_ephemeral:
            shutil.rmtree(reep_files.directory, ignore_errors=True)
        if ephemeral_scratch is not None:
            shutil.rmtree(ephemeral_scratch, ignore_errors=True)
        if not conn.closed:
            try:
                conn.execute("SELECT pg_advisory_unlock(hashtextextended('vega_v2_panna_sync', 0))")
            except Exception:
                pass
            if native_identity:
                conn.execute("RESET vega.native_identity_batch")
