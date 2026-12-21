"""Private PitchAPI observations for independent club corroboration.

The collector owns the transaction. No canonical team, match or alias is
consulted for a spelling, side, date or result. Resolve ownership at read time.
"""

from datetime import datetime, timedelta, timezone
import re

from psycopg.types.json import Jsonb

from . import scope
from .normalize import MATCH_STATUSES, normalize_result
from .seasons import season_id, sporting_season
from .store import StoreError


UPSERT = """
    INSERT INTO ops.independent_fixture_results AS old
        (match_key,status,family,observed_at,competition_key,season_label,match_date,
         home_key,away_key,home_name,away_name,home_score,away_score)
    SELECT r.* FROM jsonb_to_recordset(%s::jsonb) AS r(
        match_key text,status text,family text,observed_at timestamptz,competition_key text,season_label text,
        match_date date,home_key text,away_key text,home_name text,away_name text,home_score smallint,away_score smallint)
    WHERE r.status='finished' OR EXISTS (
        SELECT 1 FROM ops.independent_fixture_results f WHERE f.match_key=r.match_key)
    ORDER BY r.match_key
    ON CONFLICT (match_key) DO UPDATE SET
        status=excluded.status, family=excluded.family, observed_at=excluded.observed_at,
        competition_key=excluded.competition_key, season_label=excluded.season_label,
        match_date=excluded.match_date, home_key=excluded.home_key, away_key=excluded.away_key,
        home_name=excluded.home_name, away_name=excluded.away_name,
        home_score=excluded.home_score, away_score=excluded.away_score
    WHERE old.observed_at < excluded.observed_at
      -- A later calendar cannot undo a summary correction for the same
      -- meeting, but it can withdraw the meeting or report a reschedule.
      AND (old.family <> 'summary' OR old.status <> 'finished' OR excluded.family='summary'
           OR (old.match_date,old.home_key,old.away_key)
                IS DISTINCT FROM (excluded.match_date,excluded.home_key,excluded.away_key))
      AND ((old.status, old.home_key, old.away_key, old.home_name, old.away_name,
            old.match_date, old.home_score, old.away_score)
           IS DISTINCT FROM
           (excluded.status, excluded.home_key, excluded.away_key, excluded.home_name, excluded.away_name,
            excluded.match_date, excluded.home_score, excluded.away_score)
           OR (old.family <> 'summary' AND excluded.family='summary' AND excluded.status='finished')
           OR (excluded.status='finished' AND (
               (excluded.competition_key IS NOT NULL AND old.competition_key IS DISTINCT FROM excluded.competition_key)
            OR (excluded.season_label IS NOT NULL AND old.season_label IS DISTINCT FROM excluded.season_label))))
"""


def observations(batch, *, family):
    """A fresh receipt may describe an old game. Expire delayed batches, not historical results."""
    at = batch.collector_received_at
    now = datetime.now(timezone.utc)
    if (batch.coverage != "ok" or not at or at.tzinfo is None
            or not now - timedelta(days=1) <= at <= now + timedelta(minutes=5)):
        return []
    at = at.astimezone(timezone.utc)
    matches = batch.rows.get("core.matches", [])
    # normalize._match emits exactly two team references in home/away order.
    # Require the keys as well. A name from another match is never a fallback.
    teams = [ref for ref in batch.references if ref.entity_type == "team"]
    if len(teams) != len(matches) * 2:
        return []
    unique = {}
    for i, row in enumerate(matches):
        key, status = row["id"], row.get("status")
        competition = row.get("provider_competition_id")
        if competition in scope.REMOVED or status not in MATCH_STATUSES:
            continue
        item = dict(match_key=key, status="withdrawn", family=family, observed_at=at.isoformat())
        if status == "finished":
            home, away = teams[2*i:2*i+2]
            names = [(ref.fields.get("name") or "").strip() for ref in (home, away)]
            scores = (row.get("home_score"), row.get("away_score"))
            kickoff = row.get("kickoff_at")
            day = kickoff.astimezone(timezone.utc).date() if kickoff else row.get("match_date")
            if (home.provider_key != away.provider_key
                    and (home.provider_key, away.provider_key) == (row["home_team_id"], row["away_team_id"])
                    and all(name and len(name) <= 256 and "\0" not in name for name in names)
                    and all(type(n) is int and 0 <= n <= 32767 for n in scores)
                    and day and day <= at.date() and row.get("match_date") in (None, day)):
                item.update(status="finished", home_key=home.provider_key, away_key=away.provider_key,
                            home_name=names[0], away_name=names[1], home_score=scores[0], away_score=scores[1],
                            competition_key=competition, season_label=row.get("provider_season"), match_date=day.isoformat())
            else:
                item = None
        # A conflicting copy vetoes the entire key, regardless of input order.
        unique[key] = item if key not in unique or unique[key] == item else None
    return [item for item in unique.values() if item is not None]


def capture(conn, batch, *, family):
    rows = observations(batch, family=family)
    return conn.execute(UPSERT, (Jsonb(rows),)).rowcount if rows else 0


def _editions(conn, keys):
    rows = conn.execute("""
        SELECT p.provider_key,cs.id,cs.native_label,cs.season_id
        FROM core.provider_ids p JOIN core.competition_seasons cs ON cs.competition_id=p.entity_id
        JOIN core.competitions c ON c.id=cs.competition_id
        WHERE p.entity_type='competition' AND p.provider='pitchapi' AND p.is_current
          AND p.provider_key=ANY(%s::text[]) AND cs.is_current AND cs.archive_key IS NULL
          AND (c.kind='league' OR c.kind IS NULL)
    """, (keys,)).fetchall()
    if (len(rows) != len(keys) or {r[0] for r in rows} != set(keys)
            or any(season_id(sporting_season(label)) != sid for _, _, label, sid in rows)):
        raise StoreError("FIXTURE_SELECTION_INVALID")
    return {key: (eid, label) for key, eid, label, _ in rows}


def _calendar(result, key, label):
    data = result.data
    league = data.get("league") if isinstance(data, dict) else None
    if not isinstance(league, dict) or league.get("id") != key:
        raise StoreError("CALENDAR_IDENTITY_MISMATCH")
    seasons = [source["season"] for source in (league, data) if "season" in source]
    if any(s != label for s in seasons):
        raise StoreError("CALENDAR_IDENTITY_MISMATCH")
    batch = normalize_result("league_matches", result)
    matches = batch.rows.get("core.matches", [])
    if not 1 <= len(matches) <= 2048:
        raise StoreError("CALENDAR_SIZE_INVALID")
    for row in matches:
        if (row.get("provider_competition_id", key) != key
                or row.get("provider_season", label if seasons else None) != label):
            raise StoreError("CALENDAR_IDENTITY_MISMATCH")
        row.setdefault("provider_competition_id", key)
        row.setdefault("provider_season", label)
    rows = observations(batch, family="league_matches")
    if any(row["match_date"][:4] not in label.split("/") for row in rows if row["status"] == "finished"):
        raise StoreError("CALENDAR_IDENTITY_MISMATCH")
    if not any(row["status"] == "finished" for row in rows):
        raise StoreError("CALENDAR_NO_RESULTS")
    return rows


def capture_leagues(conn, client, selection):
    """Validate all responses outside the write transaction, then recheck the selected editions."""
    keys = selection.split(",")
    if (not 1 <= len(keys) <= 8 or len(set(keys)) != len(keys)
            or any(not re.fullmatch(r"l_[A-Za-z0-9]{6}", key) or key in scope.REMOVED for key in keys)):
        raise StoreError("FIXTURE_SELECTION_INVALID")
    editions = _editions(conn, keys)
    pending = {}
    for key in keys:
        _, label = editions[key]
        result = client.fetch("/leagues/" + key + "/matches", {"season": label, "status": "all"})
        for row in _calendar(result, key, label):
            if row["match_key"] in pending:
                raise StoreError("CALENDAR_OVERLAP")
            pending[row["match_key"]] = row
    with conn.transaction():
        if _editions(conn, keys) != editions:
            raise StoreError("FIXTURE_SELECTION_CHANGED")
        written = conn.execute(UPSERT, (Jsonb(list(pending.values())),)).rowcount
    return dict(status="ok", leagues=len(keys), written=written,
                finished=sum(row["status"] == "finished" for row in pending.values()))
