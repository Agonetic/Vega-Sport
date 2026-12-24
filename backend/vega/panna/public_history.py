"""Opt-in historical replay. Only public player handles leave the reader.

Use current ownership to inspect historical appearances, never to claim what
the API served then. A first observed appearance is not a career debut.
"""
from collections import defaultdict
from datetime import date, datetime, timezone
from http.client import HTTPException, HTTPSConnection
import json
import re
from urllib.parse import urlencode

from psycopg import Error as DatabaseError
from psycopg.pq import TransactionStatus
from psycopg.rows import namedtuple_row

_ORIGIN = "dngp6kh9jx2bl.cloudfront.net"
_MAX_BODY = 2 * 1024 * 1024

# The latest snapshot must itself be evaluated. An old successful observation
# cannot stand in for a newer pending one. Retain the original public handle
# and every private name alias, excluding rejected or disputed ownership.
_POOL = """
WITH roster AS (
    SELECT r.*,count(*) OVER (PARTITION BY r.player_key) AS clubs
    FROM ops.native_squad_memberships r
    WHERE observed_at=%s AND membership_type='club'
), moves AS (
    SELECT t.*,count(*) OVER (PARTITION BY t.player_id) AS moves
    FROM core.player_transfers t
    WHERE t.source='transfermarkt' AND NOT t.pending AND t.absent_since IS NULL
      AND t.transfer_date BETWEEN %s AND %s
), candidates AS (
    SELECT r.player_id, r.team_id, r.player_key, r.club_key,
           r.decision='confirmed' AND (r.lineup_confirmed OR r.tm_confirmed) AS confirmed,
           t.transfer_date, t.kind::text AS kind, t.from_team_id
    FROM roster r
    JOIN core.teams c ON c.id=r.team_id AND c.is_national IS NOT TRUE
    LEFT JOIN moves t ON t.player_id=r.player_id
    WHERE r.clubs=1 AND r.decision IN ('confirmed','unresolved') AND r.player_id IS NOT NULL
      AND (t.player_id IS NULL OR (t.moves=1 AND t.to_team_id=r.team_id AND t.from_team_id<>r.team_id
           AND t.source_key IS NOT NULL AND t.from_provider_club<>t.to_provider_club
           AND t.kind IN ('transfer','free')))
), ranked AS (
    SELECT *,row_number() OVER (PARTITION BY transfer_date IS NULL,confirmed ORDER BY player_id DESC) AS n
    FROM candidates
), sample AS MATERIALIZED (
    SELECT * FROM ranked WHERE n<=128
), requested AS MATERIALIZED (
    SELECT 'player'::core.entity_type AS entity_type,player_id AS entity_id FROM sample
    UNION SELECT 'team',team_id FROM sample
    UNION SELECT 'team',from_team_id FROM sample WHERE from_team_id IS NOT NULL
), held AS MATERIALIZED (
    SELECT entity_type,entity_id FROM ops.identity_blocked_entities
), owners AS MATERIALIZED (
    -- Probe only the sampled owners and their exact baseline keys.
    -- Resolve each provider once, before combining the different endpoints.
    SELECT r.entity_type,r.entity_id,
           max(k.provider_key) FILTER (WHERE k.provider='pitchapi') AS pitch,
           max(k.provider_key) FILTER (WHERE k.provider='opta') AS opta,
           max(k.provider_key) FILTER (WHERE k.provider='transfermarkt') AS tm
    FROM requested r
    CROSS JOIN LATERAL (
        SELECT p.provider,p.provider_key FROM core.provider_ids p
        WHERE p.entity_type=r.entity_type AND p.entity_id=r.entity_id AND p.is_current
          AND p.provider IN ('pitchapi','opta','transfermarkt')
        OFFSET 0
    ) k
    CROSS JOIN LATERAL (
        SELECT 1 FROM ops.identity_baseline_keys b
        WHERE b.entity_type=r.entity_type AND b.provider=k.provider AND b.provider_key=k.provider_key
          AND b.entity_id=r.entity_id AND b.is_current AND NOT b.withheld
        LIMIT 1
    ) approved
    WHERE (r.entity_type,r.entity_id) NOT IN (SELECT * FROM held)
      AND NOT EXISTS (SELECT 1 FROM ops.identity_review i WHERE i.status='ignored'
                      AND i.entity_type=r.entity_type AND i.provider=k.provider AND i.provider_key=k.provider_key)
    GROUP BY r.entity_type,r.entity_id
)
SELECT s.player_id,s.team_id,s.confirmed,s.transfer_date,s.kind,s.from_team_id,
       p.pitch AS actor,c.pitch AS club,old.pitch AS former
FROM sample s
JOIN owners p ON p.entity_type='player' AND p.entity_id=s.player_id AND p.opta=s.player_key
JOIN owners c ON c.entity_type='team' AND c.entity_id=s.team_id AND c.opta=s.club_key
LEFT JOIN owners old ON old.entity_type='team' AND old.entity_id=s.from_team_id
WHERE p.pitch ~ '^p_[A-Za-z0-9]{6}$' AND c.pitch IS NOT NULL
  AND (s.transfer_date IS NULL OR (old.pitch IS NOT NULL AND EXISTS (
       SELECT 1 FROM ops.transfermarkt_reads WHERE kind='transfers'
         AND provider_key=p.tm AND read_at IS NOT NULL)))
  AND NOT EXISTS (
       SELECT 1 FROM ops.identity_baseline_names b
       LEFT JOIN core.entity_names a USING(entity_type,entity_id,normalized)
       WHERE b.entity_type='player' AND b.entity_id=s.player_id AND a.entity_id IS NULL)
ORDER BY s.confirmed DESC,s.player_id DESC
"""

# All finished matches count when excluding an earlier debut. Only those
# visible in api.home_match_dates (201) can be verified by /api/read/player.
_PLAYED = """
WITH picked_matches AS MATERIALIZED (
    SELECT s.player_id,s.match_id,s.team_id,s.minutes_played,m.match_date,
           m.home_team_id,m.away_team_id,cs.archive_key IS NULL AND cs.cup_key IS NULL AS visible
    FROM core.player_match_stats s
    JOIN core.matches m ON m.season_id=s.season_id AND m.id=s.match_id
    JOIN core.competition_seasons cs ON cs.id=m.competition_season_id
    WHERE s.season_id=%(sid)s::smallint AND s.player_id=ANY(%(players)s::int[])
      AND s.minutes_played>0 AND m.status='finished' AND (m.match_date<=%(end)s OR m.match_date IS NULL)
)
SELECT m.player_id,m.match_date,m.minutes_played,m.team_id,
       CASE WHEN m.visible THEN k.provider_key END AS match_key,
       l.team_id=m.team_id AND m.team_id IN (m.home_team_id,m.away_team_id) AS lined_up
FROM picked_matches m
LEFT JOIN core.lineup_players l ON l.season_id=%(sid)s::smallint
   AND l.match_id=ANY(ARRAY(SELECT match_id FROM picked_matches))
   AND l.match_id=m.match_id AND l.player_id=m.player_id
LEFT JOIN core.provider_ids k ON k.entity_type='match' AND k.provider='pitchapi'
   AND k.entity_id=m.match_id AND k.is_current
ORDER BY m.match_date NULLS FIRST, m.match_id
"""


def _examples(conn, since, through, report):
    with conn.cursor(row_factory=namedtuple_row) as cur:
        report["stage"] = "snapshot"
        stamp = cur.execute("""
            SELECT observed_at, evaluated_at, (observed_at AT TIME ZONE 'UTC')::date AS day
            FROM ops.native_squad_snapshots ORDER BY observed_at DESC LIMIT 1
        """).fetchone()
        if not stamp or not stamp.evaluated_at or stamp.day < since:
            return {}
        end = min(through, stamp.day)
        report["stage"] = "pool"
        pool = cur.execute(_POOL, (stamp.observed_at, since, end)).fetchall()
        if not pool:
            return {}
        report["stage"] = "appearances"
        history = defaultdict(list)
        players = [r.player_id for r in pool]
        for sid, season in cur.execute("SELECT id,label FROM core.seasons ORDER BY id").fetchall():
            for game in cur.execute(_PLAYED, {"sid": sid, "players": players, "end": end}):
                history[game.player_id].append((game, season))
    found = {}
    for person in pool:
        played = history[person.player_id]
        if not played or any(g.match_date is None for g, _ in played):
            continue
        played.sort(key=lambda pair: pair[0].match_date)
        if not person.transfer_date:
            game, season = played[0]
            if game.match_date >= since and game.team_id == person.team_id and game.lined_up and game.match_key:
                found.setdefault("newcomer", (person, [(game, season, person.club)]))
        else:
            before = [(g, s, person.former) for g, s in played if g.match_date < person.transfer_date
                      and g.team_id == person.from_team_id and g.lined_up and g.match_key]
            after = [(g, s, person.club) for g, s in played if g.match_date >= person.transfer_date
                     and g.team_id == person.team_id and g.lined_up and g.match_key]
            if before and after:
                found.setdefault("transfer", (person, [before[-1], after[-1]]))
        if len(found) == 2:
            break
    return found


def _get(path):
    # HTTPSConnection follows no redirects and adds no cookies, credentials or proxy.
    client = HTTPSConnection(_ORIGIN, timeout=6)
    try:
        client.request("GET", path, headers={"Accept": "application/json"})
        response = client.getresponse()
        if response.status != 200:
            raise ValueError("unexpected status")
        body = response.read(_MAX_BODY + 1)
        if len(body) > _MAX_BODY:
            raise ValueError("oversized response")
        return json.loads(body)["data"]
    finally:
        client.close()


def _verify(person, games):
    actor = person.actor
    if not re.fullmatch(r"p_[A-Za-z0-9]{6}", actor):
        return False
    seasons = {}
    for game, season, club in games:
        if not re.fullmatch(r"[0-9]{4}/[0-9]{4}", season):
            return False
        if season not in seasons:
            params = urlencode(dict(player=actor, season=season, leagues="all", detail="summary", limit=100))
            data = _get("/api/read/player?" + params)
            meta = data["meta"]
            if (meta["actor"] != {"kind": "player", "id": actor} or meta["currentSeason"] != season
                    or meta["appearancesLoaded"] is not True):
                return False
            seasons[season] = data["appearances"]
        matches = [a for a in seasons[season] if a.get("matchId") == game.match_key]
        if len(matches) != 1:
            return False
        a, = matches
        if (a["playerId"] != actor or a["teamId"] != club or a["date"] != game.match_date.isoformat()
                or a["id"] != game.match_key + ":" + actor or a.get("minutes") != game.minutes_played):
            return False
    if not person.transfer_date:
        return True
    data = _get(f"/api/players/{actor}/transfers")
    return data["id"] == actor and sum(
        t.get("date") == person.transfer_date.isoformat() and t.get("kind") == person.kind
        and not t.get("absentSince") and (t.get("from") or {}).get("id") == person.former
        and (t.get("to") or {}).get("id") == person.club for t in data["transfers"]
    ) == 1


def verify_public_history(conn, *, since: date, through: date):
    """Check up to two historical examples against today's public API, with at most four GETs."""
    if not 0 <= (through - since).days < 366:
        raise ValueError("NATIVE_REPLAY_RANGE")
    if conn.info.transaction_status != TransactionStatus.IDLE:
        raise ValueError("HISTORY_REQUIRES_IDLE_CONNECTION")
    report = {"scope": "historical_replay", "live_ingestion_proven": False,
              "newcomer_definition": "first_observed_positive_minutes_in_vega"}
    try:
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            conn.execute("SET LOCAL lock_timeout='2s'")
            conn.execute("SET LOCAL statement_timeout='15s'")
            examples = _examples(conn, since, min(through, datetime.now(timezone.utc).date()), report)
    except DatabaseError as exc:
        return {**report, "status": "failed", "ok": False, "reason": "history_selection_failed",
                "sqlstate": exc.sqlstate}
    report.pop("stage", None)
    for kind in ("newcomer", "transfer"):
        if kind not in examples:
            report[kind] = {"status": "no_evidence"}
            continue
        person, games = examples[kind]
        try:
            ok = _verify(person, games)
        except (HTTPException, OSError, ValueError, TypeError, KeyError, AttributeError):
            ok = False  # Never include response bodies, paths, provider keys or exception text.
        report[kind] = {"status": "verified" if ok else "failed", "native_confirmed": person.confirmed,
                        "matched_appearances": len(games) if ok else 0, "same_public_id": ok}
    states = {report[k]["status"] for k in ("newcomer", "transfer")}
    report["ok"] = states == {"verified"}
    report["status"] = "verified" if report["ok"] else "failed" if "failed" in states else "no_evidence"
    return report
