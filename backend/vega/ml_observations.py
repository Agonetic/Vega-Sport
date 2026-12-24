"""Append-only fixture and XI observations (migration 233).

Schedules keep date-only precision. Lineups separate publication, complete HTTP
receipt and PostgreSQL insertion. Only receipt and insertion delimit the prefix.
Publication and XI consistency are checked on its latest revision, never as filters
that could resurrect a superseded confirmation.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
import hashlib
import json
from typing import Any, Mapping, Sequence
from uuid import UUID

from .normalize import LineupEvidence, NormalizedFamily

CONFIRMATION_STATUSES = frozenset({"predicted", "probable", "unconfirmed", "confirmed", "withdrawn", "unavailable"})
KICKOFF_PRECISIONS = frozenset({"exact", "date_only", "missing"})


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _ensure_utc_dt(value: datetime | str | None, *, field_name: str) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
        value = parsed
    if not isinstance(value, datetime):
        raise ValueError(f"{field_name} must be a datetime or ISO string (got {type(value).__name__})")
    if value.tzinfo is None or value.utcoffset() is None:
        raise ValueError(f"{field_name} must be timezone-aware (naive timestamps are forbidden)")
    return value.astimezone(timezone.utc)


def _ensure_date(value: date | datetime | str | None) -> date | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        return date.fromisoformat(text[:10])
    raise ValueError(f"Invalid match_date value: {value!r}")


def classify_kickoff_precision(
    match_date: date | datetime | str | None,
    scheduled_kickoff_at: datetime | str | None,
) -> tuple[str, date | None, datetime | None]:
    """Return `(kickoff_precision, normalized_date, normalized_utc_kickoff)` without inventing midnight UTC."""
    ko = _ensure_utc_dt(scheduled_kickoff_at, field_name="scheduled_kickoff_at")
    md = _ensure_date(match_date)
    if ko is not None:
        return "exact", md if md is not None else ko.date(), ko
    if md is not None:
        return "date_only", md, None
    return "missing", None, None


def compute_schedule_hash(
    *,
    competition_season_id: int | None,
    status: str,
    match_date: date | None,
    scheduled_kickoff_at: datetime | None,
    kickoff_precision: str,
    home_team_id: int | None,
    away_team_id: int | None,
) -> bytes:
    """Deterministic 32-byte SHA-256 over canonical fixture schedule fields."""
    if kickoff_precision not in KICKOFF_PRECISIONS:
        raise ValueError(f"Invalid kickoff_precision {kickoff_precision!r}")
    payload = {
        "competition_season_id": None if competition_season_id is None else int(competition_season_id),
        "status": str(status).strip(),
        "match_date": match_date.isoformat() if match_date is not None else None,
        "scheduled_kickoff_at": (
            scheduled_kickoff_at.astimezone(timezone.utc).isoformat()
            if scheduled_kickoff_at is not None
            else None
        ),
        "kickoff_precision": kickoff_precision,
        "home_team_id": None if home_team_id is None else int(home_team_id),
        "away_team_id": None if away_team_id is None else int(away_team_id),
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True).encode("utf-8")
    return hashlib.sha256(raw).digest()


def record_schedule_revision(
    conn,
    *,
    season_id: int,
    match_id: int,
    competition_season_id: int | None,
    source: str,
    status: str,
    match_date: date | datetime | str | None,
    scheduled_kickoff_at: datetime | str | None,
    home_team_id: int | None,
    away_team_id: int | None,
    observed_at: datetime | None = None,
    received_at: datetime | None = None,
    source_snapshot_id: UUID | str | None = None,
) -> dict[str, Any]:
    """Append a new immutable schedule revision strictly when the schedule hash changed."""
    precision, md, ko = classify_kickoff_precision(match_date, scheduled_kickoff_at)
    src = str(source).strip()
    st = str(status).strip()
    if not src or not st:
        raise ValueError("source and status must be non-empty")
    obs = _ensure_utc_dt(observed_at, field_name="observed_at") or _utc_now()
    rec = _ensure_utc_dt(received_at, field_name="received_at") or obs
    snap_id = UUID(str(source_snapshot_id)) if source_snapshot_id is not None else None
    shash = compute_schedule_hash(
        competition_season_id=competition_season_id,
        status=st,
        match_date=md,
        scheduled_kickoff_at=ko,
        kickoff_precision=precision,
        home_team_id=home_team_id,
        away_team_id=away_team_id,
    )

    for _ in range(4):
        latest = conn.execute(
            """SELECT schedule_revision, schedule_hash
               FROM ml_shadow.fixture_schedule_revisions
               WHERE season_id = %s AND match_id = %s
               ORDER BY schedule_revision DESC
               LIMIT 1""",
            (int(season_id), int(match_id)),
        ).fetchone()
        if latest is not None and bytes(latest[1]) == shash:
            return {
                "inserted": False,
                "schedule_revision": int(latest[0]),
                "kickoff_precision": precision,
                "schedule_hash": shash,
            }
        next_rev = 1 if latest is None else int(latest[0]) + 1
        row = conn.execute(
            """INSERT INTO ml_shadow.fixture_schedule_revisions (
                 season_id, match_id, competition_season_id, schedule_revision,
                 source, status, match_date, scheduled_kickoff_at, kickoff_precision,
                 home_team_id, away_team_id, schedule_hash, observed_at, received_at,
                 source_snapshot_id
               ) VALUES (
                 %s, %s, %s, %s,
                 %s, %s, %s, %s, %s,
                 %s, %s, %s, %s, %s,
                 %s
               )
               ON CONFLICT (season_id, match_id, schedule_revision) DO NOTHING
               RETURNING revision_id, schedule_revision""",
            (
                int(season_id),
                int(match_id),
                None if competition_season_id is None else int(competition_season_id),
                next_rev,
                src,
                st,
                md,
                ko,
                precision,
                None if home_team_id is None else int(home_team_id),
                None if away_team_id is None else int(away_team_id),
                shash,
                obs,
                rec,
                snap_id,
            ),
        ).fetchone()
        if row is not None:
            return {
                "inserted": True,
                "revision_id": int(row[0]),
                "schedule_revision": int(row[1]),
                "kickoff_precision": precision,
                "schedule_hash": shash,
            }
    raise RuntimeError(f"Concurrent revision exhaustion for schedule ({season_id}, {match_id})")


SCHEDULE_BATCH_LIMIT = 256
# Page the PK before considering eligibility. A page with no unobserved fixtures
# must cost at most one page, even on the last pass over an already seeded DB.
SCHEDULE_PAGE_SQL = """
    SELECT id, status::text FROM core.matches
    WHERE id < %s ORDER BY id DESC LIMIT %s
"""
SCHEDULE_BATCH_SQL = """
    SELECT m.id, m.season_id, m.competition_season_id, m.source::text, m.status::text,
           m.match_date, m.kickoff_at, m.home_team_id, m.away_team_id,
           last.schedule_revision, last.schedule_hash
    FROM core.matches m
    LEFT JOIN LATERAL (
        SELECT schedule_revision, schedule_hash FROM ml_shadow.fixture_schedule_revisions
        WHERE season_id=m.season_id AND match_id=m.id
        ORDER BY schedule_revision DESC LIMIT 1
    ) last ON true
    WHERE m.id = ANY(%s::integer[])
    ORDER BY m.id
"""


def capture_schedule_batch(conn, *, match_ids: Sequence[int], received_at=None, initial_only=False) -> int:
    """One bounded read and at most one bulk insert per attempt, including no-op calendars."""
    if len(match_ids) > SCHEDULE_BATCH_LIMIT:
        raise ValueError("schedule batch too large")
    if not match_ids:
        return 0
    received = _ensure_utc_dt(received_at, field_name="received_at") or _utc_now()
    count = 0
    for _ in range(3):
        pending = []
        for mid, sid, eid, src, status, day, kickoff, home, away, revision, previous in conn.execute(
            SCHEDULE_BATCH_SQL, (list(match_ids),)
        ):
            if initial_only and (revision is not None or status not in ("not_started", "postponed")):
                continue
            precision, md, ko = classify_kickoff_precision(day, kickoff)
            status = status or "unknown"
            digest = compute_schedule_hash(
                competition_season_id=eid, status=status, match_date=md, scheduled_kickoff_at=ko,
                kickoff_precision=precision, home_team_id=home, away_team_id=away,
            )
            if previous is not None and bytes(previous) == digest:
                continue
            pending.append((sid, mid, eid, (revision or 0) + 1, src, status, md, ko, precision, home, away, digest))
        if not pending:
            return count
        inserted = conn.execute(
            """INSERT INTO ml_shadow.fixture_schedule_revisions
                 (season_id, match_id, competition_season_id, schedule_revision, source, status,
                  match_date, scheduled_kickoff_at, kickoff_precision, home_team_id, away_team_id,
                  schedule_hash, observed_at, received_at)
               SELECT r.*, %s, %s FROM unnest(
                  %s::smallint[], %s::integer[], %s::integer[], %s::integer[], %s::text[], %s::text[],
                  %s::date[], %s::timestamptz[], %s::text[], %s::integer[], %s::integer[], %s::bytea[]
               ) r ON CONFLICT (season_id, match_id, schedule_revision) DO NOTHING""",
            (received, received, *map(list, zip(*pending))),
        ).rowcount
        count += inserted
        if initial_only or inserted == len(pending):
            return count
        # A concurrent baseline won revision 1. Re-read before deciding on revision 2.
    raise RuntimeError("Concurrent schedule capture retries exhausted")


def seed_initial_schedule_observations(conn, *, before_match_id=2**31, limit=SCHEDULE_BATCH_LIMIT):
    """Seed prospective fixtures as seen now, never dating a baseline back to fixture creation."""
    if not 1 <= limit <= SCHEDULE_BATCH_LIMIT:
        raise ValueError("invalid schedule page size")
    page = conn.execute(SCHEDULE_PAGE_SQL, (before_match_id, limit)).fetchall()
    ids = [mid for mid, status in page if status in ("not_started", "postponed")]
    return {
        "inserted": capture_schedule_batch(conn, match_ids=ids, initial_only=True),
        "next_before_match_id": page[-1][0] if len(page) == limit else None,
    }


def canonicalize_player_ids(player_ids: Sequence[int] | None) -> list[int]:
    """Preserve duplicates. Removing one could turn an invalid XII into an admissible XI."""
    return sorted(int(pid) for pid in (player_ids or ()))


def compute_lineup_hash(
    *, confirmation_status: str, starter_ids: Sequence[int] | None, bench_ids: Sequence[int] | None,
    source: str = "pitchapi", season_id=None, match_id=None, team_id=None, side=None,
    provider_published_at=None, source_player_ids=None, positions=None,
) -> bytes:
    """Hash the canonical provider evidence, excluding local receipt and database clocks."""
    if confirmation_status not in CONFIRMATION_STATUSES:
        raise ValueError(f"Invalid confirmation_status {confirmation_status!r}")
    published = _ensure_utc_dt(provider_published_at, field_name="provider_published_at")
    payload = {
        "source": source, "season_id": season_id, "match_id": match_id, "team_id": team_id, "side": side,
        "provider_published_at": published.isoformat() if published else None,
        "confirmation_status": confirmation_status,
        "starter_ids": canonicalize_player_ids(starter_ids),
        "bench_ids": canonicalize_player_ids(bench_ids),
        "source_player_ids": source_player_ids or {}, "positions": positions or {},
    }
    raw = json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(raw).digest()


def _clock(value, alias, field):
    canonical = _ensure_utc_dt(value, field_name=field)
    legacy = _ensure_utc_dt(alias, field_name=field)
    if canonical and legacy and canonical != legacy:
        raise ValueError(f"Conflicting values for {field}")
    return canonical or legacy


def record_lineup_observation(
    conn, *, season_id: int, match_id: int, team_id: int, confirmation_status: str,
    starter_ids: Sequence[int] | None, bench_ids: Sequence[int] | None,
    side: str | None = None, source: str = "pitchapi",
    source_player_ids: Mapping | None = None, positions: Mapping | None = None,
    provider_published_at: datetime | None = None, collector_received_at: datetime | None = None,
    source_snapshot_id: UUID | str | None = None,
    observed_at: datetime | None = None, published_at: datetime | None = None, received_at: datetime | None = None,
) -> dict[str, Any]:
    """Append changed provider evidence.

    The ledger's published_at and received_at denote the provider and collector
    clocks respectively. The legacy observed_at argument is never proof of either.
    """
    from psycopg.types.json import Jsonb

    source = source.strip()
    if not source:
        raise ValueError("source must be non-empty")
    pub = _clock(provider_published_at, published_at, "provider_published_at")
    rec = _clock(collector_received_at, received_at, "collector_received_at")
    if rec is None:
        raise ValueError("collector_received_at is required")
    starters = canonicalize_player_ids(starter_ids)
    bench = canonicalize_player_ids(bench_ids)
    ids = {str(k): v for k, v in (source_player_ids or {}).items()}
    slots = {str(k): v for k, v in (positions or {}).items()}
    digest = compute_lineup_hash(
        source=source, season_id=season_id, match_id=match_id, team_id=team_id, side=side,
        provider_published_at=pub, confirmation_status=confirmation_status,
        starter_ids=starters, bench_ids=bench, source_player_ids=ids, positions=slots,
    )
    key = (season_id, match_id, team_id)
    for _ in range(4):
        # A single indexed probe plus conditional append. Equal retries do not
        # allocate an identity or update xmin. A competing writer can win the key.
        row = conn.execute(
            """WITH latest AS (
                 SELECT observation_id, source_revision, payload_sha256 FROM ml_shadow.lineup_observations
                 WHERE season_id=%s AND match_id=%s AND team_id=%s ORDER BY source_revision DESC LIMIT 1
               ), added AS (
                 INSERT INTO ml_shadow.lineup_observations (
                   season_id, match_id, team_id, source_revision, side, source, provider_published_at,
                   collector_received_at, confirmation_status, starter_ids, bench_ids, source_player_ids,
                   positions, payload_sha256, source_snapshot_id
                 )
                 SELECT %s,%s,%s,COALESCE((SELECT source_revision FROM latest),0)+1,
                        %s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s
                 WHERE (SELECT payload_sha256 FROM latest) IS DISTINCT FROM %s
                 ON CONFLICT (season_id, match_id, team_id, source_revision) DO NOTHING
                 RETURNING observation_id,source_revision
               )
               SELECT true, observation_id, source_revision FROM added
               UNION ALL
               SELECT false, observation_id, source_revision FROM latest WHERE payload_sha256=%s""",
            (*key, *key, side, source, pub, rec, confirmation_status, starters, bench,
             Jsonb(ids), Jsonb(slots), digest, source_snapshot_id, digest, digest),
        ).fetchone()
        if row:
            return {"inserted": row[0], "observation_id": row[1], "source_revision": row[2],
                    "payload_sha256": digest, "lineup_hash": digest}
    raise RuntimeError(f"Concurrent revision exhaustion for lineup {key}")


def _confirmation(lineup, evidence, starters, consistent):
    kind = evidence.provider_status or str(lineup.get("lineup_type") or "").strip().lower()
    if kind == "withdrawn":
        return "withdrawn"
    if not starters or kind == "unavailable":
        return "unavailable"
    if evidence.invalid or not consistent:
        return "unconfirmed"
    if kind in ("predicted", "probable", "unconfirmed"):
        return kind
    if lineup.get("confirmed") is True or (lineup.get("confirmed") is None and kind == "confirmed"):
        return "confirmed"
    return "unconfirmed" if lineup.get("confirmed") is False else "probable"


def capture_match_lineup_snapshot(
    conn, *, season_id: int, match_id: int, home_team_id, away_team_id,
    batch: NormalizedFamily, resolve, received_at: datetime,
) -> list[dict[str, Any]]:
    """Use Store's locked fixture and resolved identities, never a later mutable core snapshot.

    Always visit both expected sides. A one-sided response, a removed block or
    an explicit provider gap replaces the previous confirmation for that side.
    """
    sides = {"home": home_team_id, "away": away_team_id}
    lineups = {item["side"]: item for item in batch.rows.get("core.lineups", ())}
    players = batch.rows.get("core.lineup_players", ())
    results = []
    for side, tid in sides.items():
        if tid is None:
            continue
        evidence = getattr(batch, "lineup_evidence", {}).get(side, LineupEvidence())
        lineup = lineups.get(side, {})
        key = lineup.get("team_id")
        team = resolve("team", key) if key else None
        starters, bench, raw_ids, positions = [], [], {}, {}
        for player in players:
            if key is None or player.get("team_id") != key:
                continue
            raw = player["player_id"]
            pid = resolve("player", raw)
            (starters if player.get("is_starter") else bench).append(pid)
            raw_ids[str(pid)] = raw
            position = player.get("position_id")
            positions[str(pid)] = {
                "team_id": team, "side": side, "position_id": position,
                "is_goalkeeper": position in (0, 11),
                "pitch_x": player.get("pitch_x"), "pitch_y": player.get("pitch_y"),
            }
        status = _confirmation(lineup, evidence, starters, team == tid and home_team_id != away_team_id)
        results.append(record_lineup_observation(
            conn, season_id=season_id, match_id=match_id, team_id=tid, side=side,
            confirmation_status=status, starter_ids=starters, bench_ids=bench,
            source_player_ids=raw_ids, positions=positions,
            provider_published_at=evidence.provider_published_at, collector_received_at=received_at,
        ))
    return results


SCHEDULE_AS_OF_SQL = """
    SELECT revision_id, schedule_revision, competition_season_id, source, status,
           match_date, scheduled_kickoff_at, kickoff_precision, home_team_id, away_team_id,
           schedule_hash, observed_at, received_at, db_recorded_at
    FROM ml_shadow.fixture_schedule_revisions
    WHERE season_id=%s AND match_id=%s AND received_at<=%s AND db_recorded_at<=%s
    ORDER BY schedule_revision DESC LIMIT 1
"""


def get_latest_schedule_as_of(conn, *, season_id: int, match_id: int, as_of: datetime) -> dict[str, Any] | None:
    """Return the latest schedule revision both received and recorded by the cutoff."""
    cutoff = _ensure_utc_dt(as_of, field_name="as_of")
    cur = conn.execute(SCHEDULE_AS_OF_SQL, (season_id, match_id, cutoff, cutoff))
    row = cur.fetchone()
    if row is None:
        return None
    return {col.name: val.astimezone(timezone.utc) if isinstance(val, datetime) else val
            for col, val in zip(cur.description, row)}


LINEUP_AS_OF_SQL = """
    SELECT observation_id, source_revision, source, side, provider_published_at, collector_received_at,
           db_recorded_at, confirmation_status, starter_ids, bench_ids, source_player_ids, positions,
           payload_sha256, source_snapshot_id
    FROM ml_shadow.lineup_observations
    WHERE season_id=%s AND match_id=%s AND team_id=%s
      AND collector_received_at<=%s AND db_recorded_at<=%s
    ORDER BY source_revision DESC LIMIT 1
"""


def current_opta_players(conn, players):
    """Resolve canonical roots independently of the provider keys on the sheet."""
    rows = conn.execute("""SELECT canonical_id,provider_key,valid_from FROM ml_shadow.current_opta_players
                           WHERE canonical_id=ANY(%s::integer[])""", (players,))
    return {pid: (key, valid_from) for pid, key, valid_from in rows}


def bound_opta_players(conn, players, identity, stamp=None):
    """Read only the links frozen under this digest by the publication clock."""
    rows = conn.execute("""
        SELECT m.canonical_id,m.provider_key,m.valid_from
        FROM ml_shadow.opta_identity_mappings m
        JOIN ml_shadow.input_players p ON p.id=m.canonical_id AND p.merged_into IS NULL
        WHERE m.identity_map_sha256=%(identity)s AND m.entity_type='player'
          AND m.canonical_id=ANY(%(players)s::integer[])
          AND m.bound_at<=coalesce(%(stamp)s::timestamptz,statement_timestamp())
          AND (m.valid_until IS NULL OR coalesce(%(stamp)s::timestamptz,statement_timestamp())<m.valid_until)
    """, dict(identity=identity, players=players, stamp=stamp))
    return {pid: (key, valid_from) for pid, key, valid_from in rows}


def _xi_rejection(row, team_id, cutoff, require_published_at):
    status = row["confirmation_status"]
    if status != "confirmed":
        return f"NOT_CONFIRMED:{status}"
    pub = row["provider_published_at"]
    if pub is None and require_published_at:
        return "MISSING_PROVIDER_PUBLICATION"
    if pub is not None and (pub > cutoff or pub > row["collector_received_at"]):
        return "INVALID_PROVIDER_PUBLICATION"
    starters, bench = row["starter_ids"], row["bench_ids"]
    if len(starters) != 11 or len(set(starters)) != 11:
        return f"INVALID_STARTER_COUNT:{len(set(starters))}"
    if not set(starters).isdisjoint(bench):
        return "STARTER_BENCH_OVERLAP"
    ids = starters + bench
    raw, positions = row["source_player_ids"], row["positions"]
    keys = {str(pid) for pid in ids}
    if (any(type(pid) is not int or pid <= 0 for pid in ids)
            or len(keys) != len(ids) or set(raw) != keys or set(positions) != keys
            or any(not isinstance(v, str) or not v.strip() for v in raw.values())
            or len(set(raw.values())) != len(ids)):
        return "INVALID_PLAYER_EVIDENCE"
    keepers = 0
    for pid in ids:
        pos = positions[str(pid)]
        if (row["side"] not in ("home", "away") or not isinstance(pos, dict)
                or pos.get("team_id") != team_id or pos.get("side") != row["side"]):
            return "INCONSISTENT_SIDE"
        if pid in starters:
            slot = pos.get("position_id")
            if type(slot) is not int or slot < 0 or pos.get("is_goalkeeper") is not (slot in (0, 11)):
                return "INVALID_STARTER_POSITION"
            keepers += pos["is_goalkeeper"]
    if keepers != 1:
        return "INVALID_STARTING_GOALKEEPER"
    return None


def get_admissible_lineup_as_of(
    conn, *, season_id: int, match_id: int, team_id: int, deadline_at: datetime,
    require_published_at: bool = True,
) -> dict[str, Any]:
    """Resolve the latest revision first. Only the explicit operational fallback can omit publication."""
    cutoff = _ensure_utc_dt(deadline_at, field_name="deadline_at")
    cur = conn.execute(LINEUP_AS_OF_SQL, (season_id, match_id, team_id, cutoff, cutoff))
    row = cur.fetchone()
    result = {col.name: val.astimezone(timezone.utc) if isinstance(val, datetime) else val
              for col, val in zip(cur.description, row or [None] * len(cur.description))}
    result["starter_ids"] = tuple(result["starter_ids"] or ())
    result["bench_ids"] = tuple(result["bench_ids"] or ())
    if row is None:
        result["confirmation_status"] = "missing"
        reason = "NO_OBSERVATION_BY_DEADLINE"
    else:
        reason = _xi_rejection(result, team_id, cutoff, require_published_at)
        if reason is None:
            fixture = get_latest_schedule_as_of(conn, season_id=season_id, match_id=match_id, as_of=cutoff)
            if fixture and fixture[result["side"] + "_team_id"] != team_id:
                reason = "INCONSISTENT_SIDE"
    # Ledger aliases. Neither receipt alias denotes the database clock.
    result.update(season_id=season_id, match_id=match_id, team_id=team_id,
                  admissible=reason is None, reason=reason,
                  published_at=result["provider_published_at"], received_at=result["collector_received_at"],
                  observed_at=result["collector_received_at"], lineup_hash=result["payload_sha256"])
    return result


def opta_identities(conn, kind, *, as_of, keys=None, ids=None):
    """Bidirectionally unique identities provable at the requested instant.

    008 permits many retired aliases. Neither retired aliases, merged roots nor
    a current link established after the observation can supply an older key.
    """
    if (keys is None) == (ids is None) or kind not in ("competition", "match", "team", "player"):
        raise ValueError("Invalid Opta identity request")
    values = list(keys if keys is not None else ids)
    if len(values) > 512 or len(values) != len(set(values)) or None in values:
        raise ValueError("Ambiguous Opta identity request")
    query = """SELECT provider_key,entity_id,valid_from FROM ml_shadow.input_opta_ids
               WHERE entity_type=%s AND valid_from<=%s AND """
    query += "provider_key=ANY(%s::text[])" if keys is not None else "entity_id=ANY(%s::int[])"
    rows = conn.execute(query, (kind, as_of, values)).fetchall()
    if (len(rows) != len(values) or len({r[0] for r in rows}) != len(rows)
            or len({r[1] for r in rows}) != len(rows)):
        raise ValueError("Missing or ambiguous dated Opta identity")
    return {(key if keys is not None else eid): (eid if keys is not None else key)
            for key, eid, valid_from in rows}


def capture_opta_lineup(conn, document, *, collector_received_at):
    """One complete, provider-stamped F9 snapshot. Never infer publication
    from the HTTP Date header, a release's mtime or a persisted confirmed flag.
    A known fixture receives a negative revision on either-side mapping failure.
    """
    from .ml_matchnet_inputs import _opta
    from .panna.catalog import opta_position_id

    source = document.get("source")
    if source not in ("opta", "opta_f9"):
        raise ValueError("Not an Opta feed")
    received = _ensure_utc_dt(collector_received_at, field_name="collector_received_at")
    key = _opta(document["match_id"])
    with conn.transaction():
        mid = opta_identities(conn, "match", keys=[key], as_of=received)[key]
        conn.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,233))", (key,))
        fixture = conn.execute("""SELECT season_id,home_team_id,away_team_id,kickoff_at,competition_season_id,
                                         match_date,status,clock_timestamp()
                                  FROM ml_shadow.input_fixtures WHERE id=%s""", (mid,)).fetchone()
        if not fixture:
            raise ValueError("Missing Opta fixture")
        sid, home, away, kickoff, edition, day, status, now = fixture
        if status != "not_started" or not kickoff or home == away or not home or not away or received > now:
            raise ValueError("Invalid prospective fixture or collector clock")
        record_schedule_revision(conn, season_id=sid, match_id=mid, competition_season_id=edition,
                                 home_team_id=home, away_team_id=away, scheduled_kickoff_at=kickoff,
                                 status=status, match_date=day, source=source, observed_at=received, received_at=received)
        pub, evidence = None, {}
        try:
            pub = _ensure_utc_dt(document.get("provider_published_at"), field_name="provider_published_at")
            if (not pub or pub > received or document.get("confirmed") is not True
                    or len(document["teams"]) != 2 or pub >= kickoff):
                raise ValueError("Unconfirmed or missing Opta publication")
            opta_identities(conn, "match", keys=[key], as_of=pub)
            sides = {team["side"]: team for team in document["teams"]}
            if set(sides) != {"home", "away"}:
                raise ValueError("Invalid Opta sides")
            teams = opta_identities(conn, "team", as_of=pub, keys=[_opta(t["team_id"]) for t in sides.values()])
            people = opta_identities(conn, "player", as_of=pub,
                keys=[_opta(p["player_id"]) for t in sides.values() for p in t["players"]])
            for side, tid in (("home", home), ("away", away)):
                team = sides[side]
                if teams[team["team_id"]] != tid:
                    raise ValueError("Wrong Opta team")
                starters, bench, raw, positions = [], [], {}, {}
                for player in team["players"]:
                    pid = people[player["player_id"]]
                    starter = player["is_starter"]
                    role = player["position"]
                    if type(starter) is not bool or (starter and (
                            role.lower() == "substitute" or player.get("sub_on_minute") not in (None, 0))):
                        raise ValueError("Conflicting starter")
                    slot = opta_position_id(role, player.get("position_side"), player.get("sub_position"),
                                            team.get("formation"))
                    (starters if starter else bench).append(pid)
                    raw[str(pid)] = player["player_id"]
                    positions[str(pid)] = dict(side=side, team_id=tid, position_id=slot,
                                               is_goalkeeper=slot == 11, opta_position=role)
                row = dict(starter_ids=starters, bench_ids=bench, source_player_ids=raw, positions=positions,
                           confirmation_status="confirmed", side=side, collector_received_at=received,
                           provider_published_at=pub)
                if _xi_rejection(row, tid, received, True):
                    raise ValueError("Invalid Opta XI")
                evidence[side] = row
        except (ValueError, KeyError, TypeError, AttributeError):
            evidence.clear()
        results = []
        for side, tid in (("home", home), ("away", away)):
            row = evidence.get(side, dict(starter_ids=[], bench_ids=[], side=side,
                confirmation_status="withdrawn" if document.get("confirmed") is False else "unavailable",
                provider_published_at=pub, collector_received_at=received))
            results.append(record_lineup_observation(conn, season_id=sid, match_id=mid, team_id=tid,
                                                       source=source, **row))
        return dict(match_id=mid, confirmed=bool(evidence), inserted=sum(r["inserted"] for r in results))
