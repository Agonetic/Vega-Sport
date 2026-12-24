"""Agonetic-LEM v5.1 shot admission. No outcome labels, mutable provider lookup or inferred clocks.

The release administrator pins the provider's effective-dated CSV and the shot
Parquet together in 232. Use UTF-8 CSV with IDENTITY_COLUMNS in order, ISO dates
[inclusive, exclusive), blank open ends and explicit timezone offsets. A match
binding carries the season, date, completed status, verified final whistle,
source receipt and the evidence digest. Neither a feed polling time nor a
date-only match record establishes a verified final whistle.

Call on a dedicated, idle autocommit writer connection. Session-local tables
keep the pinned binding index and cross-batch key index on PostgreSQL. Only the
two staging tables and Arrow buffers are proportional to a microbatch.
"""

from __future__ import annotations

from datetime import date, datetime
import hashlib
import math
import time
from pathlib import Path
from typing import Any, Iterator, Mapping, Sequence
from uuid import UUID

import pyarrow.parquet as pq

from . import ml_registry

EXPECTED_SCHEMA_VERSION = "5.1"
DEFAULT_BATCH_SIZE = 8192

DENIED_CHRONOLOGICAL_REGIMES = frozenset({"research_oof", "legacy", "retrospective_research"})
_BRIDGE = "matchnet_bridge_shots_v5_1"
# artifact, model_id, pre-shot head, post-shot head, registry permission
_RECIPES = {
    "historical_asof": (_BRIDGE, "rolling_geometry_EB_51", "rolling_geometry_EB_51:xg",
                        "rolling_geometry_EB_51:psxg", "historical_asof"),
    "production_frozen": (_BRIDGE + "_production_frozen", "v4_stack_xg__v5_nested_stack_psxg",
                          "v4_stack_xg", "v5_nested_stack_psxg", "completed_match_serving"),
}
ALLOWED_SHOT_REGIMES = frozenset(_RECIPES)
IDENTITY_ARTIFACT = "lem_identity_snapshot_v5_1"
IDENTITY_COLUMNS = (
    "provider", "entity_type", "provider_key", "valid_from", "valid_until", "entity_id",
    "season_id", "match_date", "status", "match_final_at", "source_receipt_at", "evidence_sha256",
)
IDENTITY_PRIMARY_KEY = ("provider", "entity_type", "provider_key", "valid_from")

SHOT_BRIDGE_REQUIRED_COLUMNS = (
    "match_id",
    "event_id",
    "team_id",
    "shooter_id",
    "gk_player_id",
    "period_id",
    "minute",
    "second",
    "is_penalty",
    "is_on_target",
    "has_valid_gm102",
    "match_date",
    "schema_version",
    "shooter_placement_enabled",
    "gk_adjustment",
    "available_after",
    "fit_end",
    "is_strict_asof",
    "is_strictly_chronological_head",
    "model_id",
    "regime",
    "xg_v5_1",
    "psxg_v5_1",
)

# Columns read from the shot Parquet (explicitly EXCLUDES realized `is_goal`!).
_SHOT_READ_COLUMNS = list(SHOT_BRIDGE_REQUIRED_COLUMNS)


class LemAdmissionError(ValueError):
    """Raised when an Agonetic-LEM v5.1 artifact fails Gate A validation or regime checks."""


def _parse_date(val: Any) -> date | None:
    if val is None:
        return None
    if isinstance(val, datetime):
        return val.date()
    if isinstance(val, date):
        return val
    text = str(val).strip()
    if not text or text.lower() in ("nat", "none", "nan"):
        return None
    return date.fromisoformat(text[:10])


def validate_v51_manifest(
    manifest: Mapping[str, Any],
    parquet_path: Path | str,
    *,
    required_columns: Sequence[str],
    require_chronological: bool = True,
    allowed_regimes: frozenset[str] | None = None,
) -> dict[str, Any]:
    """Validate an Agonetic-LEM v5.1 JSON manifest and verify the Parquet file digest & Arrow schema."""
    path = Path(parquet_path)
    if not path.is_file():
        raise LemAdmissionError(f"Parquet file not found: {path}")

    schema_ver = str(manifest.get("schema_version", "")).strip()
    if schema_ver != EXPECTED_SCHEMA_VERSION:
        raise LemAdmissionError(
            f"Unsupported schema_version {schema_ver!r}; Agonetic-LEM v5.1 requires {EXPECTED_SCHEMA_VERSION!r}"
        )

    declared_sha = manifest.get("sha256")
    if not declared_sha:
        raise LemAdmissionError("Manifest missing sha256")
    verified_sha = _verify(path, declared_sha)

    regime = str(manifest.get("regime", "")).strip()
    is_strict = manifest.get("is_strict_asof") is True
    if manifest.get("scientific_status") != "VALIDATED":
        raise LemAdmissionError("Expected a VALIDATED artifact")
    if require_chronological:
        if regime in DENIED_CHRONOLOGICAL_REGIMES or not is_strict:
            raise LemAdmissionError(
                f"Artifact {manifest.get('artifact_name')!r} with regime={regime!r}, is_strict_asof={is_strict} "
                "is denied for chronological/production inputs"
            )
    if allowed_regimes is not None and regime not in allowed_regimes:
        raise LemAdmissionError(
            f"Artifact {manifest.get('artifact_name')!r} regime {regime!r} not in allowed {sorted(allowed_regimes)}"
        )

    with pq.ParquetFile(path) as pf:
        actual_cols = list(pf.schema_arrow.names)
        actual_rows = int(pf.metadata.num_rows)
    declared_cols = manifest.get("columns")
    if declared_cols != actual_cols or len(set(actual_cols)) != len(actual_cols):
        raise LemAdmissionError(
            f"Parquet columns mismatch manifest for {manifest.get('artifact_name')!r}"
        )
    missing = [c for c in required_columns if c not in actual_cols]
    if missing:
        raise LemAdmissionError(f"Parquet missing required columns: {missing}")

    declared_rows = manifest.get("n_rows")
    if type(declared_rows) is not int or declared_rows != actual_rows:
        raise LemAdmissionError(
            f"Parquet row count {actual_rows} != manifest n_rows {declared_rows}"
        )

    primary_key = manifest.get("primary_key")
    if not isinstance(primary_key, list) or not primary_key or any(k not in actual_cols for k in primary_key):
        raise LemAdmissionError("Invalid manifest primary_key")
    return {
        "artifact_name": str(manifest.get("artifact_name", path.stem)),
        "sha256": verified_sha,
        "regime": regime,
        "is_strict_asof": is_strict,
        "n_rows": actual_rows,
        "columns": actual_cols,
        "model": str(manifest.get("model", "")),
        "primary_key": primary_key,
    }


def iter_parquet_column_batches(
    parquet_path: Path | str,
    columns: Sequence[str],
    *,
    batch_size: int = DEFAULT_BATCH_SIZE,
) -> Iterator[dict[str, list[Any]]]:
    """Stream bounded column dicts from a Parquet file via `ParquetFile.iter_batches` (never full-table load)."""
    if not 1 <= batch_size <= DEFAULT_BATCH_SIZE:
        raise LemAdmissionError("batch_size must be between 1 and 8192")
    with pq.ParquetFile(parquet_path, pre_buffer=False) as pf:
        for batch in pf.iter_batches(batch_size=batch_size, columns=list(columns), use_threads=False):
            yield batch.to_pydict()


def _clean_opt_key(val: Any) -> str | None:
    if val is None:
        return None
    if isinstance(val, float) and math.isnan(val):
        return None
    text = str(val).strip()
    if not text or text.lower() in ("none", "nan", "null", ""):
        return None
    return text


def _inventory(conn, rid, name, regime, columns, primary_key):
    # The digest binds column order and declared PK independently of Parquet's
    # optional writer metadata. The file hash also pins the physical types.
    schema = ml_registry.compute_manifest_sha256({
        "schema_version": EXPECTED_SCHEMA_VERSION, "columns": columns, "primary_key": primary_key,
    })
    item = conn.execute(
        """SELECT sha256, row_count, available_after, schema_sha256, regime FROM ml_shadow.release_artifacts
           WHERE release_id=%s AND artifact_name=%s""", (rid, name)).fetchone()
    if not item or item[3:] != (schema, regime) or not item[1]:
        raise LemAdmissionError(f"Unregistered or incompatible LEM artifact: {name}")
    return item[:3]


def _verify(path, expected):
    try:
        return ml_registry.verify_artifact_sha256(path, expected)
    except ml_registry.GateAValidationError as exc:
        raise LemAdmissionError(str(exc)) from exc


def _stage_identities(conn, path, digest, expected):
    # The COPY stream itself is hashed. Only the private copy is used after
    # this transaction, even if a provider alias changes during a long import.
    conn.execute("""
        CREATE TEMP TABLE lem_bindings (
            provider text NOT NULL CHECK (provider='opta'),
            entity_type text NOT NULL CHECK (entity_type IN ('match','player','team')),
            provider_key text NOT NULL CHECK (btrim(provider_key) <> ''),
            valid_from date NOT NULL, valid_until date CHECK (valid_until > valid_from),
            entity_id integer NOT NULL CHECK (entity_id > 0),
            season_id smallint, match_date date, status text,
            match_final_at text, source_receipt_at text, evidence_sha256 text,
            PRIMARY KEY (entity_type,provider_key,valid_from),
            CHECK (entity_type <> 'match' OR (season_id IS NOT NULL AND match_date IS NOT NULL)),
            CHECK (match_final_at IS NULL OR match_final_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$'),
            CHECK (source_receipt_at IS NULL OR source_receipt_at ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9:.]+(Z|[+-][0-9]{2}:[0-9]{2})$'),
            CHECK (evidence_sha256 IS NULL OR evidence_sha256 ~ '^[0-9a-f]{64}$')
        )""")
    hasher = hashlib.sha256()
    with Path(path).open("rb") as source, conn.cursor() as cur:
        with cur.copy("COPY pg_temp.lem_bindings FROM STDIN (FORMAT CSV, HEADER MATCH, ENCODING 'UTF8')") as stream:
            while chunk := source.read(256 * 1024):
                hasher.update(chunk)
                stream.write(chunk)
        if hasher.digest() != digest or cur.rowcount != expected:
            raise LemAdmissionError("Identity snapshot digest or row count mismatch")
    conn.execute("ANALYZE pg_temp.lem_bindings")
    if conn.execute("""
        SELECT FROM (
          SELECT valid_from, lag(coalesce(valid_until,'infinity'::date)) OVER (
            PARTITION BY entity_type,provider_key ORDER BY valid_from) AS prior_end
          FROM pg_temp.lem_bindings
        ) intervals WHERE valid_from < prior_end LIMIT 1""").fetchone() is not None:
        raise LemAdmissionError("Identity snapshot contains overlapping effective dates")


def _stage_tables(conn):
    # Persistent only for this session. Track every source key, including
    # excluded shots, so duplicates cannot hide behind an unresolved match.
    conn.execute("""
        CREATE TEMP TABLE lem_keys (
          raw_mid text, event_key text, match_id integer, season_id smallint,
          PRIMARY KEY (raw_mid,event_key), UNIQUE (season_id,match_id,event_key)
        )""")
    conn.execute("""
        CREATE TEMP TABLE lem_stage (
          raw_mid text, event_key text, raw_team text, raw_shooter text, raw_keeper text,
          match_date date, fit_end date, period_id smallint, has_valid_gm102 boolean,
          is_on_target boolean, is_penalty boolean, xg float8, psxg float8
        ) ON COMMIT DELETE ROWS""")
    conn.execute("""
        CREATE TEMP TABLE lem_resolved (
          LIKE pg_temp.lem_stage, season_id smallint, match_id integer, team_id integer,
          shooter_id integer, goalkeeper_id integer, match_final_at timestamptz, source_receipt_at timestamptz,
          rejection text
        ) ON COMMIT DELETE ROWS""")


def _validated_rows(cols, regime, model):
    for i, raw in enumerate(cols["match_id"]):
        mid = _clean_opt_key(raw)
        event = _clean_opt_key(cols["event_id"][i])
        if not mid or not event or ":" in mid or ":" in event:
            raise LemAdmissionError("Invalid match_id or event_id")
        if (cols["schema_version"][i] != EXPECTED_SCHEMA_VERSION or cols["regime"][i] != regime
                or cols["model_id"][i] != model or cols["is_strict_asof"][i] is not True
                or cols["is_strictly_chronological_head"][i] is not True or cols["available_after"][i] != "match_end"
                or cols["shooter_placement_enabled"][i] is not False or cols["gk_adjustment"][i] != "shadow_only"):
            raise LemAdmissionError(f"Unapproved v5.1 recipe, regime or availability rule for {mid}:{event}")
        day = _parse_date(cols["match_date"][i])
        fit = _parse_date(cols["fit_end"][i])
        if not day or not fit or fit >= day:
            raise LemAdmissionError(f"Invalid as-of dates for {mid}:{event}")
        gm = cols["has_valid_gm102"][i]
        ot, penalty = cols["is_on_target"][i], cols["is_penalty"][i]
        period = cols["period_id"][i]
        if (type(gm) is not bool or type(ot) is not bool or type(penalty) is not bool
                or type(period) is not int or period < 1):
            raise LemAdmissionError(f"Invalid shot flags or period for {mid}:{event}")
        xg, psxg = cols["xg_v5_1"][i], cols["psxg_v5_1"][i]
        if isinstance(psxg, float) and math.isnan(psxg):
            psxg = None
        if xg is None or not 0 <= xg <= 1 or (psxg is not None and (not gm or not 0 <= psxg <= 1)):
            raise LemAdmissionError(f"Invalid xG, PSxG or placement for {mid}:{event}")
        yield (mid, event, _clean_opt_key(cols["team_id"][i]), _clean_opt_key(cols["shooter_id"][i]),
               _clean_opt_key(cols["gk_player_id"][i]), day, fit, period, gm, ot, penalty, xg, psxg)


# Each lookup is a point/range probe of the same immutable binding index.
# The overlap check makes LIMIT 1 unambiguous. Never infer a final time from
# match_date, first_finished_at, the release time or an ingestion timestamp.
_RESOLVE = """INSERT INTO pg_temp.lem_resolved
    SELECT s.*, m.season_id, m.entity_id, t.entity_id, p.entity_id, g.entity_id,
           m.match_final_at::timestamptz, m.source_receipt_at::timestamptz,
           CASE WHEN m.entity_id IS NULL THEN 'UNRESOLVED_MATCH_ID'
                WHEN m.status IS DISTINCT FROM 'finished' OR m.match_date <> s.match_date
                  OR m.evidence_sha256 IS NULL OR m.match_final_at IS NULL OR m.source_receipt_at IS NULL
                  OR m.match_final_at::timestamptz > %s OR m.source_receipt_at::timestamptz > %s
                  THEN 'missing_verified_match_end' END
    FROM pg_temp.lem_stage s
    LEFT JOIN LATERAL (
        SELECT * FROM pg_temp.lem_bindings b WHERE b.entity_type='match' AND b.provider_key=s.raw_mid
          AND b.valid_from <= s.match_date AND (b.valid_until IS NULL OR s.match_date < b.valid_until) LIMIT 1
    ) m ON true
    LEFT JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings b WHERE b.entity_type='team' AND b.provider_key=s.raw_team
          AND b.valid_from <= s.match_date AND (b.valid_until IS NULL OR s.match_date < b.valid_until) LIMIT 1
    ) t ON true
    LEFT JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings b WHERE b.entity_type='player' AND b.provider_key=s.raw_shooter
          AND b.valid_from <= s.match_date AND (b.valid_until IS NULL OR s.match_date < b.valid_until) LIMIT 1
    ) p ON true
    LEFT JOIN LATERAL (
        SELECT entity_id FROM pg_temp.lem_bindings b WHERE b.entity_type='player' AND b.provider_key=s.raw_keeper
          AND b.valid_from <= s.match_date AND (b.valid_until IS NULL OR s.match_date < b.valid_until) LIMIT 1
    ) g ON true"""

_INSERT_SHOTS = """INSERT INTO ml_shadow.shot_predictions (
    import_run_id, release_id, regime, season_id, match_id, event_key, team_id, shooter_id, goalkeeper_id,
    period_id, has_valid_gm102, is_on_target, is_penalty, xg, psxg, xg_recipe, psxg_recipe, fit_end,
    match_final_at, source_receipt_at, identity_map_sha256, source_artifact_sha256, quality_flags)
  SELECT %s, %s, %s, season_id, match_id, event_key, team_id, shooter_id, goalkeeper_id,
         period_id, has_valid_gm102, is_on_target, is_penalty, xg, psxg, %s, %s, fit_end,
         match_final_at, source_receipt_at, %s, %s,
         (raw_team IS NOT NULL AND team_id IS NULL)::int
           + 2 * (raw_shooter IS NOT NULL AND shooter_id IS NULL)::int
           + 4 * (raw_keeper IS NOT NULL AND goalkeeper_id IS NULL)::int
  FROM pg_temp.lem_resolved WHERE rejection IS NULL
  ON CONFLICT (season_id,match_id,event_key,release_id,regime) DO NOTHING"""

_INSERT_EXCLUSIONS = """INSERT INTO ml_shadow.ingestion_exclusions (
    import_run_id, release_id, artifact_name, source_key, exclusion_reason,
    raw_entity_kind, raw_entity_key, source_artifact_sha256)
  SELECT %s, %s, %s, raw_mid || ':' || event_key, e.reason, e.kind, e.raw_key, %s
  FROM pg_temp.lem_resolved r CROSS JOIN LATERAL (VALUES
    (r.rejection, 'match', r.raw_mid),
    ('UNRESOLVED_TEAM_ID', 'team', CASE WHEN r.rejection IS NULL AND r.team_id IS NULL THEN r.raw_team END),
    ('UNRESOLVED_SHOOTER_ID', 'player', CASE WHEN r.rejection IS NULL AND r.shooter_id IS NULL THEN r.raw_shooter END),
    ('UNRESOLVED_GOALKEEPER_ID', 'player', CASE WHEN r.rejection IS NULL AND r.goalkeeper_id IS NULL THEN r.raw_keeper END)
  ) e(reason,kind,raw_key)
  WHERE e.reason IS NOT NULL AND e.raw_key IS NOT NULL
  ON CONFLICT (release_id,artifact_name,source_key,exclusion_reason,raw_entity_kind,raw_entity_key) DO NOTHING"""

# Only an interrupted attempt can legitimately encounter existing shot keys.
# Verify their complete payload with bounded PK probes before accepting a retry.
_RETRY_CONFLICT = """SELECT 1 FROM pg_temp.lem_resolved r
    LEFT JOIN LATERAL (
      SELECT p.* FROM ml_shadow.shot_predictions p
      WHERE p.season_id=r.season_id AND p.match_id=r.match_id AND p.event_key=r.event_key
        AND p.release_id=%s AND p.regime=%s LIMIT 1
    ) s ON true
    WHERE r.rejection IS NULL AND
      (s.import_run_id,s.team_id,s.shooter_id,s.goalkeeper_id,s.period_id,s.has_valid_gm102,
       s.is_on_target,s.is_penalty,s.xg,s.psxg,s.fit_end,s.match_final_at,s.source_receipt_at,
       s.event_at,s.shot_no,s.quality_flags)
      IS DISTINCT FROM
      (%s,r.team_id,r.shooter_id,r.goalkeeper_id,r.period_id,r.has_valid_gm102,
       r.is_on_target,r.is_penalty,r.xg,r.psxg,r.fit_end,r.match_final_at,r.source_receipt_at,
       NULL,NULL,(r.raw_team IS NOT NULL AND r.team_id IS NULL)::int
           + 2 * (r.raw_shooter IS NOT NULL AND r.shooter_id IS NULL)::int
           + 4 * (r.raw_keeper IS NOT NULL AND r.goalkeeper_id IS NULL)::int)
    LIMIT 1"""


class _DuplicateKeys(LemAdmissionError):
    def __init__(self, count):
        super().__init__(f"Duplicate shot primary keys in microbatch: {count}")
        self.count = count


def _write_batch(conn, cols, run_id, rid, regime, digest, map_digest, snapshot_at):
    artifact, model, pre, post, _ = _RECIPES[regime]
    size = len(cols["event_id"])
    with conn.transaction():
        with conn.cursor() as cur, cur.copy("COPY pg_temp.lem_stage FROM STDIN") as stream:
            for row in _validated_rows(cols, regime, model):
                stream.write_row(row)
        conn.execute(_RESOLVE, (snapshot_at, snapshot_at))
        distinct = conn.execute("""INSERT INTO pg_temp.lem_keys
            SELECT raw_mid,event_key,match_id,season_id FROM pg_temp.lem_resolved ON CONFLICT DO NOTHING""").rowcount
        if distinct != size:
            raise _DuplicateKeys(size - distinct)
        excluded = conn.execute(
            "SELECT count(*) FROM pg_temp.lem_resolved WHERE rejection IS NOT NULL").fetchone()[0]
        inserted = conn.execute(_INSERT_SHOTS, (run_id, rid, regime, pre, post, map_digest, digest)).rowcount
        if inserted < size - excluded and conn.execute(_RETRY_CONFLICT, (rid, regime, run_id)).fetchone():
            raise LemAdmissionError("Existing shot conflicts with the pinned artifact")
        logged = conn.execute(_INSERT_EXCLUSIONS, (run_id, rid, artifact, digest)).rowcount
    return inserted, excluded, logged


def ingest_shot_predictions_parquet(
    conn,
    *,
    release_id: UUID | str,
    manifest: Mapping[str, Any],
    parquet_path: Path | str,
    identity_snapshot_path: Path | str,
    provider: str = "opta",
    batch_size: int = DEFAULT_BATCH_SIZE,
    require_chronological: bool = True,
) -> dict[str, Any]:
    """Verify both registered files, commit bounded batches, then publish once.

    A retry of an interrupted run replays the pinned files and checks all
    source keys again. A completed retry re-verifies the files and permission,
    then returns without writing. One batch in flight provides backpressure.
    """
    if not conn.autocommit or conn.info.transaction_status != 0:
        raise LemAdmissionError("Use a dedicated idle autocommit connection for LEM microbatches")
    if provider != "opta" or not require_chronological or not 1 <= batch_size <= DEFAULT_BATCH_SIZE:
        raise LemAdmissionError("Expected chronological Opta shots and a batch size of 1..8192")
    rid = ml_registry.parse_uuid(release_id, field_name="release_id")
    meta = validate_v51_manifest(
        manifest, parquet_path, required_columns=SHOT_BRIDGE_REQUIRED_COLUMNS, allowed_regimes=ALLOWED_SHOT_REGIMES,
    )
    regime = meta["regime"]
    name, model, _, _, permission = _RECIPES[regime]
    if (meta["artifact_name"] != name or meta["model"] != model
            or meta["primary_key"] != ["match_id", "event_id"]):
        raise LemAdmissionError("Invalid v5.1 artifact name, model or primary key")
    ml_registry.verify_release_permitted(conn, rid, permission)
    digest, expected, _ = _inventory(conn, rid, name, regime, meta["columns"], meta["primary_key"])
    if digest != meta["sha256"] or expected != meta["n_rows"]:
        raise LemAdmissionError("Shot digest or count differs from the admitted inventory")
    map_digest, map_rows, snapshot_at = _inventory(
        conn, rid, IDENTITY_ARTIFACT, "historical_asof", IDENTITY_COLUMNS, IDENTITY_PRIMARY_KEY)
    _verify(identity_snapshot_path, map_digest)

    key = f"{rid}:{name}"
    if not conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s,235))", (key,)).fetchone()[0]:
        raise LemAdmissionError("Another worker is already importing this artifact")
    run_id = None
    prepared = False
    read = inserted = excluded = logged = batches = 0
    peak_tx = 0.0
    try:
        try:
            run_id, status, previous = conn.execute(
                """SELECT import_run_id,status,ingested_rows FROM ml_shadow.begin_lem_import(%s,%s,%s,%s,%s,%s)""",
                (rid, name, regime, digest, map_digest, expected)).fetchone()
        except Exception as exc:
            if getattr(exc, "sqlstate", None) == "23514":
                raise LemAdmissionError(str(exc)) from exc
            raise
        if status != "completed":
            with conn.transaction():
                _stage_identities(conn, identity_snapshot_path, map_digest, map_rows)
                _stage_tables(conn)
            prepared = True
            for cols in iter_parquet_column_batches(parquet_path, _SHOT_READ_COLUMNS, batch_size=batch_size):
                started = time.monotonic()
                added, dropped, diagnostics = _write_batch(conn, cols, run_id, rid, regime, digest, map_digest, snapshot_at)
                peak_tx = max(peak_tx, time.monotonic() - started)
                read += len(cols["event_id"])
                batches += 1
                inserted += added
                excluded += dropped
                logged += diagnostics
            if read != expected or previous + inserted + excluded != expected:
                raise LemAdmissionError("Incomplete import or conflicting canonical shot keys")
            conn.execute("SELECT ml_shadow.finish_lem_import(%s,true,%s,%s,%s,%s,%s,0)",
                         (run_id, _verify(parquet_path, digest), _verify(identity_snapshot_path, map_digest),
                          read, read - excluded, excluded))
        return {
            "import_run_id": run_id, "artifact_name": name, "regime": regime,
            "batches_processed": batches, "rows_read": read, "rows_inserted": inserted,
            "rows_skipped_duplicate": previous, "exclusions_logged": logged,
            "max_batch_transaction_ms": round(peak_tx * 1000, 3),
        }
    except Exception as exc:
        # A lost connection leaves an unpublished in-progress run. A new
        # session can resume once PostgreSQL releases the old session lock.
        if run_id is not None and not conn.closed:
            duplicates = exc.count if isinstance(exc, _DuplicateKeys) else 0
            conn.execute("SELECT ml_shadow.finish_lem_import(%s,false,NULL,NULL,0,0,0,%s)", (run_id, duplicates))
        raise
    finally:
        if not conn.closed:
            try:
                if prepared:
                    conn.execute("DROP TABLE pg_temp.lem_stage, pg_temp.lem_resolved, pg_temp.lem_bindings, pg_temp.lem_keys")
            finally:
                conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s,235))", (key,))
