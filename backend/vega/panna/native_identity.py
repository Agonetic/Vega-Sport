"""Dated Agonetic roster observations and independently corroborated, additive Opta links."""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
import hashlib
import re

from psycopg import sql

from ..sources import normalize
from .catalog import COMPETITIONS


@dataclass
class NativeHolds:
    """The provider key and the whole entity have separate hold policies."""
    blocked_keys: set
    blocked_entities: set
    provider_keys: set

    def blocked(self, key, entity):
        return key in self.blocked_keys or entity in self.blocked_entities


def native_holds(conn, entity_type):
    if not conn.execute("SELECT nullif(current_setting('vega.native_identity_batch',true),'') IS NOT NULL").fetchone()[0]:
        return None
    return _identity_holds(conn, entity_type)


# Mirror ops.identity_live_keys. Only a live guard block (including the
# actual owner of a disputed key) can quarantine an entity. Withheld keys
# in the baseline also include ignored aliases, so they are key-only.
# An operator removed a wrong key: only a supported command may link it again.
_HOLDS_SQL = """
    SELECT b.provider,b.provider_key,b.entity_id
    FROM ops.identity_guard_blocks b WHERE b.entity_type=%(kind)s
    UNION ALL SELECT NULL,NULL,p.entity_id FROM ops.identity_guard_blocks b
      JOIN core.provider_ids p USING(entity_type,provider,provider_key) WHERE b.entity_type=%(kind)s
    UNION ALL SELECT provider,provider_key,NULL FROM ops.identity_review
      WHERE entity_type=%(kind)s AND status='ignored'
    UNION ALL SELECT provider,provider_key,NULL FROM ops.native_identity_conflicts
      WHERE entity_type=%(kind)s
    UNION ALL SELECT provider,provider_key,NULL FROM ops.identity_baseline_keys
      WHERE entity_type=%(kind)s AND withheld
    UNION ALL SELECT provider,provider_key,NULL FROM ops.native_identity_additions
      WHERE entity_type=%(kind)s AND retired_at IS NOT NULL
    UNION ALL SELECT provider,provider_key,NULL FROM ops.identity_corrected_keys
      WHERE entity_type=%(kind)s AND entity_id IS NULL
    UNION ALL SELECT 'opta',provider_key,NULL FROM ops.native_identity_candidates
      WHERE entity_type=%(kind)s AND reason='contradictory_lineup'
"""


def _identity_holds(conn, kind):
    """Apply identical policy during a protected sync and standalone evidence evaluation."""
    blocked_keys, blocked_entities, provider_keys = set(), set(), set()
    for provider, key, entity in conn.execute(_HOLDS_SQL, {"kind": kind}):
        if provider == "opta":
            blocked_keys.add(key)
        if key:
            provider_keys.add((provider, key))
        if entity is not None:
            blocked_entities.add(entity)
    return NativeHolds(blocked_keys, blocked_entities, provider_keys)


def pitch_team_spellings(conn, ids):
    """PitchAPI-only candidate pool, including owners without an Opta key."""
    holds = _identity_holds(conn, "team")
    names = defaultdict(set)
    ids = sorted(set(ids))
    for pos in range(0, len(ids), 512):
        for entity, pitch, name in conn.execute(
            """
            SELECT p.entity_id,p.provider_key,n.name FROM core.provider_ids p
            JOIN core.entity_names n ON n.entity_type=p.entity_type AND n.entity_id=p.entity_id
                AND n.source='pitchapi'
            WHERE p.entity_type=%s AND p.provider='pitchapi' AND p.is_current
              AND p.entity_id=ANY(%s::int[])
              AND NOT EXISTS (SELECT 1 FROM ops.identity_blocked_entities b
                              WHERE b.entity_type=p.entity_type AND b.entity_id=p.entity_id)
            """,
            ("team", ids[pos:pos+512]),
        ):
            if ("pitchapi", pitch) not in holds.provider_keys:
                names[entity].add(name)
    return names


PLAYER_SPELLINGS_SQL = """
    SELECT p.entity_id, p.provider_key, n.name
    FROM core.provider_ids p
    JOIN core.players v ON v.id=p.entity_id AND v.merged_into IS NULL
    JOIN core.entity_names n ON n.entity_type=p.entity_type AND n.entity_id=p.entity_id
        AND n.source='pitchapi'
    WHERE p.entity_type='player' AND p.provider='pitchapi' AND p.is_current
      AND p.entity_id=ANY(%s::integer[])
"""


def pitch_player_spellings(conn, player_ids, *, holds=None):
    """Independent spellings of active lineup players, shared by replay and new claims."""
    names = defaultdict(set)
    ids = sorted(set(player_ids))
    if not ids:
        return names
    holds = holds or _identity_holds(conn, "player")
    for pos in range(0, len(ids), 512):
        for pid, pitch, name in conn.execute(PLAYER_SPELLINGS_SQL, (ids[pos:pos+512],)):
            if pid in holds.blocked_entities or ("pitchapi", pitch) in holds.provider_keys:
                continue
            if name and name.strip():
                names[pid].add(name.strip())
    return names


def native_claims(conn, kind, claims):
    """Claim mutually unique, independently corroborated links only.

    Record exactly the inserted keys with their evidence. A competing claim
    never leaks an unpersisted binding into the subsequent fact writers.
    """
    if not claims:
        return {}
    rule = "pitchapi_lineup_name_shirt" if kind == "player" else "pitchapi_schedule_score_name"
    table = sql.Identifier("players" if kind == "player" else "teams")
    with conn.transaction():
        # Recheck the corroborating key at the write boundary. A refused
        # PitchAPI key cannot authorize Opta, even on an otherwise live owner.
        holds = _identity_holds(conn, kind)
        claims = [row for row in claims if not holds.blocked(row[0], row[1])]
        if not claims:
            return {}
        refused = [key for provider, key in holds.provider_keys if provider == "pitchapi"]
        query = sql.SQL("""
            WITH proposals AS (
                SELECT r.* FROM unnest(%s::text[],%s::integer[],%s::integer[]) r(k,e,n)
                JOIN core.{} target ON target.id=r.e AND target.merged_into IS NULL
                JOIN core.provider_ids pitch ON pitch.entity_type=%s AND pitch.entity_id=r.e
                  AND pitch.provider='pitchapi' AND pitch.is_current
                  AND pitch.provider_key<>ALL(%s::text[])
            ), inserted AS (
                INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
                SELECT %s,'opta',k,e,true FROM proposals ORDER BY e,k
                ON CONFLICT DO NOTHING RETURNING entity_type,provider_key,entity_id
            )
            INSERT INTO ops.native_identity_evidence(batch,entity_type,provider_key,entity_id,rule,observations)
            SELECT current_setting('vega.native_identity_batch')::uuid,entity_type,k,e,%s,n
            FROM inserted JOIN proposals ON provider_key=k AND entity_id=e
            RETURNING provider_key,entity_id
        """).format(table)
        return dict(conn.execute(query, (*map(list, zip(*claims)), kind, refused, kind, rule)).fetchall())


def hold_candidates(conn, kind, rows):
    if not rows:
        return
    from psycopg.types.json import Jsonb
    conn.execute("""
        INSERT INTO ops.native_identity_candidates AS h (entity_type,provider_key,candidate_ids,reason)
        SELECT %s,k,candidates,reason FROM jsonb_to_recordset(%s::jsonb) r(k text,candidates integer[],reason text)
        ON CONFLICT (entity_type,provider_key) DO UPDATE SET candidate_ids=excluded.candidate_ids,
            reason=excluded.reason,updated_at=now()
        WHERE (h.candidate_ids,h.reason) IS DISTINCT FROM (excluded.candidate_ids,excluded.reason)
          AND (cardinality(excluded.candidate_ids)>0 OR cardinality(h.candidate_ids)=0)
        """, (kind, Jsonb([dict(k=key,candidates=sorted(set(ids)),reason=reason) for key,ids,reason in rows])))


def _stamp(asset):
    observed = asset.get("updated_at")
    if isinstance(observed, str):
        observed = datetime.fromisoformat(observed.replace("Z", "+00:00"))
    digest = str(asset.get("sha256") or "").lower().removeprefix("sha256:")
    if (not isinstance(observed, datetime) or observed.tzinfo is None
            or not re.fullmatch("[0-9a-f]{64}", digest)):
        raise ValueError("NATIVE_SQUADS_INVALID_STAMP")
    return observed.astimezone(timezone.utc), digest


def _ready(conn):
    return conn.execute("""SELECT to_regclass('ops.native_squad_snapshots') IS NOT NULL
                           AND to_regclass('ops.native_squad_memberships') IS NOT NULL""").fetchone()[0]


def _latest(conn):
    return conn.execute("""SELECT observed_at, asset_sha256, memberships, clubs, evaluated_at
                           FROM ops.native_squad_snapshots ORDER BY observed_at DESC LIMIT 1""").fetchone()


def needs_native_squads(conn, asset):
    """Also true when a pre-migration checkpoint skipped an otherwise unchanged asset."""
    try:
        expected = _stamp(asset)
    except ValueError:
        return True
    latest = _latest(conn) if _ready(conn) else None
    return latest is None or latest[:2] != expected


def _lock(conn):
    conn.execute("SELECT pg_advisory_xact_lock(hashtextextended('vega_native_squads', 0))")


def persist_squads(conn, path, asset, members):
    """Inside load_squads' transaction. Publish a whole verified observation or none."""
    stamp, digest = _stamp(asset)
    if asset.get("release_tag") != "opta-latest" or asset.get("name") != "squads.parquet":
        raise ValueError("NATIVE_SQUADS_WRONG_SOURCE")
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != digest:
            raise ValueError("NATIVE_SQUADS_DIGEST_MISMATCH")
    if not members or any(not value or len(value) > 128 for row in members for value in row[:4]):
        raise ValueError("NATIVE_SQUADS_INVALID_MEMBERSHIP")
    keys = {(p, t) for p, t, *_ in members}
    if len(keys) != len(members):
        raise ValueError("NATIVE_SQUADS_DUPLICATE_MEMBERSHIP")
    _lock(conn)
    last = _latest(conn)
    if last and stamp <= last[0]:
        if (stamp, digest, len(members)) == last[:3]:
            return 0
        raise ValueError("NATIVE_SQUADS_STALE_OR_CONFLICTING")
    conn.execute("""INSERT INTO ops.native_squad_snapshots(observed_at, asset_sha256, memberships, clubs)
                    VALUES (%s,%s,%s,%s)""", (stamp, digest, len(members), len({t for _, t in keys})))
    with conn.cursor().copy("""COPY ops.native_squad_memberships
            (observed_at, player_key, club_key, league, source_season, season_id, membership_type, player_name)
            FROM STDIN""") as copy:
        for player, club, league, season, sid, name in members:
            category = "unknown"
            if league in COMPETITIONS:
                category = "national" if COMPETITIONS[league][5] else "club"
            copy.write_row((stamp, player, club, league, season, sid, category, name))
    return len(members)


# Restrict every partitioned read to already selected matches in one season.
# A second provider key alone does not establish independent lineup evidence.
LINEUP_SQL = """
SELECT lp.match_id, lp.team_id, lp.player_id, lp.shirt_number
FROM core.lineup_players lp
JOIN core.matches m ON m.id=lp.match_id AND m.season_id=lp.season_id
JOIN ops.family_state f ON f.match_id=lp.match_id AND f.family='lineups' AND f.status='ok'
LEFT JOIN ops.family_provenance fp ON fp.match_id=lp.match_id AND fp.family='lineups'
WHERE lp.season_id=%s::smallint AND lp.match_id=ANY(%s::int[])
  AND lp.team_id IN (m.home_team_id, m.away_team_id)
  AND NOT EXISTS (
      SELECT 1 FROM core.opta_lineup_details d
      WHERE (m.source='opta' OR EXISTS (
                SELECT 1 FROM core.provider_ids provider WHERE provider.entity_type='match'
                  AND provider.entity_id=m.id AND provider.provider='opta' AND provider.is_current))
        AND d.season_id=lp.season_id AND d.match_id=lp.match_id AND d.player_id=lp.player_id)
  AND (fp.provider='pitchapi' OR (fp.provider IS NULL AND m.source='pitchapi'))
  AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='player'
              AND p.entity_id=lp.player_id AND p.provider='pitchapi' AND p.is_current)
  AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='team'
              AND p.entity_id=lp.team_id AND p.provider='pitchapi' AND p.is_current)
"""

ROSTER_SQL = """
SELECT player_key,club_key,season_id,membership_type,player_name
FROM ops.native_squad_memberships WHERE observed_at=%s
"""


def _lineups(conn, as_of, limit):
    """Independent lineup sources on a bounded set of dual-key fixtures."""
    sid = as_of.year - int(as_of.month < 7)
    ids = [r[0] for r in conn.execute("""
        SELECT m.id FROM core.matches m
        WHERE m.season_id=%s::smallint AND m.match_date BETWEEN %s AND %s AND m.status='finished'
          AND EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type='match'
                      AND p.entity_id=m.id AND p.provider='pitchapi' AND p.is_current)
          AND EXISTS (SELECT 1 FROM core.provider_ids o WHERE o.entity_type='match'
                      AND o.entity_id=m.id AND o.provider='opta' AND o.is_current)
        ORDER BY m.match_date DESC,m.id DESC LIMIT %s
        """, (sid, as_of - timedelta(days=60), as_of, limit))]
    evidence = defaultdict(set)
    games = set()
    for mid, tid, pid, shirt in independent_lineup_rows(conn, ids):
        games.add(mid)
        evidence[tid, pid].add(shirt)
    return len(games), evidence


# Scope provider lookups to each touched fixture and its two sides, before
# loading partitioned lineup data. A disputed side cannot vouch for a player.
LINEUP_ANCHORS_SQL = """
    SELECT m.id, m.season_id, t.id AS team_id, mo.provider_key AS match_opta,
           mp.provider_key AS match_pitch, ot.provider_key AS team_opta, pt.provider_key AS team_pitch
    FROM core.matches m
    JOIN core.provider_ids mo ON mo.entity_type='match' AND mo.entity_id=m.id
        AND mo.provider='opta' AND mo.is_current
    JOIN core.provider_ids mp ON mp.entity_type='match' AND mp.entity_id=m.id
        AND mp.provider='pitchapi' AND mp.is_current
    JOIN core.teams t ON t.id IN (m.home_team_id,m.away_team_id) AND t.merged_into IS NULL
    JOIN core.provider_ids ot ON ot.entity_type='team' AND ot.entity_id=t.id
        AND ot.provider='opta' AND ot.is_current
    JOIN core.provider_ids pt ON pt.entity_type='team' AND pt.entity_id=t.id
        AND pt.provider='pitchapi' AND pt.is_current
    WHERE m.id=ANY(%s::integer[]) AND m.status='finished'
      AND NOT EXISTS (SELECT 1 FROM core.match_redirects r WHERE r.old_match_id=m.id)
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type='team'
                      AND l.entity_id=t.id AND l.rule='reep_bridge' AND l.provider IN ('opta','transfermarkt'))
      AND NOT EXISTS (SELECT 1 FROM ops.reep_links r WHERE r.entity_type='team'
                      AND r.entity_id=t.id AND r.status='active')
"""


INDEPENDENT_MINUTES_SQL = """
SELECT p.match_id,p.team_id,p.player_id,p.minutes_played>0
FROM core.player_match_stats p
JOIN core.matches m ON m.id=p.match_id AND m.season_id=p.season_id
JOIN ops.family_state f ON f.match_id=p.match_id AND f.family='player_stats' AND f.status='ok'
LEFT JOIN ops.family_provenance fp ON fp.match_id=p.match_id AND fp.family='player_stats'
WHERE p.season_id=%s::smallint AND p.match_id=ANY(%s::integer[]) AND p.minutes_played>=0
  AND (fp.provider='pitchapi' OR (fp.provider IS NULL AND m.source='pitchapi'))
"""


def independent_lineup_rows(conn, touched, *, with_minutes=False):
    """Require live keys for both the fixture and the player's side, even in audits."""
    if not touched or not conn.execute("SELECT to_regclass('ops.identity_guard_blocks') IS NOT NULL").fetchone()[0]:
        return
    matches = _identity_holds(conn, "match")
    teams = _identity_holds(conn, "team")
    for pos in range(0, len(touched), 512):
        batches = defaultdict(set)
        sides = set()
        for mid, sid, tid, mo, mp, ot, pt in conn.execute(LINEUP_ANCHORS_SQL, (touched[pos:pos+512],)):
            if (matches.blocked(mo, mid) or ("pitchapi", mp) in matches.provider_keys
                    or teams.blocked(ot, tid) or ("pitchapi", pt) in teams.provider_keys):
                continue
            batches[sid].add(mid)
            sides.add((mid, tid))
        for sid, ids in batches.items():
            # Compare participation only. Feeds can count stoppage time differently.
            minutes = {r[:3]: r[3] for r in conn.execute(
                INDEPENDENT_MINUTES_SQL, (sid, sorted(ids)))} if with_minutes else {}
            for row in conn.execute(LINEUP_SQL, (sid, sorted(ids))):
                if row[:2] in sides:
                    yield (*row, minutes.get(row[:3])) if with_minutes else row


def native_identity_health(conn):
    """Aggregate-only audit, including independent evidence before the first snapshot."""
    report = dict(status="missing", schema_ready=_ready(conn), observed_at=None,
                  memberships=0, clubs=0, linked_players=0, linked_clubs=0,
                  lineup_confirmed=0, tm_confirmed=0, move_confirmed=0, candidates=0, conflicts=0, unresolved=0)
    today, registry = conn.execute("""SELECT current_date,
        EXISTS (SELECT 1 FROM core.provider_ids WHERE entity_type='player' AND provider='opta' AND is_current)
        AND EXISTS (SELECT 1 FROM core.provider_ids WHERE entity_type='player' AND provider='pitchapi' AND is_current)
    """).fetchone()
    report.update(registry_ready=registry, recent_lineup_matches=_lineups(conn, today, 64)[0])
    latest = _latest(conn) if report["schema_ready"] else None
    if latest is None:
        return report
    stamp, _, total, clubs, evaluated = latest
    report.update(status="pending", observed_at=stamp.astimezone(timezone.utc).isoformat(), memberships=total, clubs=clubs)
    if evaluated is None:
        return report
    counts = conn.execute("""
        SELECT count(*), count(*) FILTER (WHERE decision='pending'),
               count(DISTINCT player_id), count(DISTINCT team_id),
               count(*) FILTER (WHERE lineup_confirmed), count(*) FILTER (WHERE tm_confirmed),
               count(*) FILTER (WHERE reason='completed_move'), count(*) FILTER (WHERE decision='candidate'), count(*) FILTER (WHERE decision='conflict'),
               count(*) FILTER (WHERE decision='unresolved')
        FROM ops.native_squad_memberships WHERE observed_at=%s""", (stamp,)).fetchone()
    if counts[:2] == (total, 0):
        report.update(status="ok", **dict(zip(("linked_players", "linked_clubs", "lineup_confirmed",
                     "tm_confirmed", "move_confirmed", "candidates", "conflicts", "unresolved"), counts[2:])))
    return report


@dataclass(frozen=True)
class _Binding:
    entity: int | None = None
    name: str | None = None
    tm: str | None = None
    blocked: bool = False
    legacy: bool = False
    pitch_held: bool = False


def _bindings(conn, kind, keys, *, holds=None):
    """Only current, non-merged endpoints. Preserve quarantine on either side."""
    holds = holds or _identity_holds(conn, kind)
    table = sql.Identifier("players" if kind == "player" else "teams")
    stmt = sql.SQL("""
        SELECT o.provider_key, o.entity_id, e.name, t.provider_key, pitch.provider_key,
               EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type=o.entity_type
                       AND l.entity_id=o.entity_id AND l.rule='reep_bridge' AND l.provider IN ('opta','transfermarkt'))
               OR EXISTS (SELECT 1 FROM ops.reep_links r WHERE r.entity_type=o.entity_type
                          AND r.entity_id=o.entity_id AND r.status='active')
        FROM core.provider_ids o
        JOIN core.{} e ON e.id=o.entity_id AND e.merged_into IS NULL
        LEFT JOIN core.provider_ids t ON t.entity_type=o.entity_type AND t.entity_id=o.entity_id
              AND t.is_current AND t.provider='transfermarkt'
        LEFT JOIN core.provider_ids pitch ON pitch.entity_type=o.entity_type AND pitch.entity_id=o.entity_id
              AND pitch.is_current AND pitch.provider='pitchapi'
        WHERE o.entity_type=%s AND o.provider='opta' AND o.is_current AND o.provider_key=ANY(%s::text[])
    """).format(table)
    result = {key: _Binding(blocked=True) for key in keys if key in holds.blocked_keys}
    ordered = sorted(keys)
    for pos in range(0, len(ordered), 512):
        for key, entity, name, tm, pitch, legacy in conn.execute(stmt, (kind, ordered[pos:pos+512])):
            if holds.blocked(key, entity):
                result[key] = _Binding(blocked=True)
                continue
            if ("transfermarkt", tm) in holds.provider_keys:
                tm = None
            result[key] = _Binding(entity, name, tm, legacy=legacy,
                                   pitch_held=("pitchapi", pitch) in holds.provider_keys)
    return result


def _tm_rosters(conn, stamp, scopes, *, holds=None):
    """Successful squad observations near the source date, never stale or absent rows."""
    by_name = defaultdict(list)
    if not scopes:
        return by_name
    holds = holds or _identity_holds(conn, "player")
    clubs, years = zip(*sorted(scopes))
    for club, year, key, name, shirt, owner, blocked in conn.execute("""
        SELECT q.club_key, q.season_year, q.player_key, pp.name, q.shirt_number, p.entity_id,
               p.is_current IS FALSE OR pl.quarantined_at IS NOT NULL OR rl.status='quarantined'
        FROM unnest(%s::text[],%s::smallint[]) s(club,yr)
        JOIN ops.transfermarkt_reads r ON r.kind='squad' AND r.provider_key=s.club || ':' || s.yr::text
        JOIN core.provider_squads q ON q.provider='transfermarkt' AND q.club_key=s.club
             AND q.season_year=s.yr AND q.absent_since IS NULL
        JOIN core.provider_players pp ON pp.provider=q.provider AND pp.provider_key=q.player_key
        LEFT JOIN core.provider_ids p ON p.entity_type='player' AND p.provider=q.provider AND p.provider_key=q.player_key
        LEFT JOIN ops.provider_links pl ON pl.entity_type='player' AND pl.provider=q.provider AND pl.provider_key=q.player_key
        LEFT JOIN ops.reep_links rl ON rl.entity_type='player' AND rl.target_provider=q.provider AND rl.target_key=q.player_key
        WHERE r.read_at BETWEEN %s AND %s AND r.error_code IS NULL AND pp.name IS NOT NULL
        """, (list(clubs), list(years), stamp-timedelta(days=30), stamp+timedelta(days=30))):
        blocked = blocked or owner in holds.blocked_entities
        if not blocked and ("transfermarkt", key) in holds.provider_keys:
            continue
        by_name[club, year, normalize(name)].append((key, shirt, owner, blocked))
    return by_name


def roster_vetoes(conn, claims):
    """A positive lineup must not override a competing current TM roster owner.

    Re-read the current observation, including snapshots awaiting evaluation.
    An absent player is never treated as negative evidence.
    """
    latest = _latest(conn) if claims else None
    if not latest:
        return set()
    proposed = {key: pid for key, pid, _ in claims}
    rows = conn.execute("""
        SELECT player_key,club_key,season_id,player_name
        FROM ops.native_squad_memberships
        WHERE observed_at=%s AND player_key=ANY(%s::text[]) AND membership_type='club'
        """, (latest[0], list(proposed))).fetchall()
    if not rows:
        return set()
    team_holds = _identity_holds(conn, "team")
    player_holds = _identity_holds(conn, "player")
    clubs = _bindings(conn, "team", {c for _,c,_,_ in rows}, holds=team_holds)
    scopes = {(clubs[c].tm, year) for _,c,year,_ in rows if year and c in clubs and clubs[c].tm}
    tm = _tm_rosters(conn, latest[0], scopes, holds=player_holds)
    owners = conn.execute("""
        SELECT p.entity_id,p.provider_key,
               EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type='player'
                       AND l.entity_id=p.entity_id AND l.rule='reep_bridge' AND l.provider IN ('opta','transfermarkt'))
               OR EXISTS (SELECT 1 FROM ops.reep_links r WHERE r.entity_type='player'
                          AND r.entity_id=p.entity_id AND r.status='active')
        FROM core.provider_ids p WHERE p.entity_type='player' AND p.provider='transfermarkt'
            AND p.is_current AND p.entity_id=ANY(%s::integer[])
        """, (list(proposed.values()),)).fetchall()
    owned = {pid: key for pid, key, legacy in owners}
    independent = {pid: _Binding(entity=pid, tm=key) for pid, key, legacy in owners
                   if not legacy and pid not in player_holds.blocked_entities
                   and ("transfermarkt", key) not in player_holds.provider_keys}
    arrivals = _arrivals(conn, latest[0], independent, team_holds)
    contested = {key for key, n in Counter(k for k,_,_,_ in rows).items() if n > 1}
    matches = defaultdict(set)
    for key,club,year,name in rows:
        team = clubs.get(club, _Binding())
        targets = tm.get((team.tm, year, normalize(name or "")), [])
        arrival = arrivals.get(proposed[key])
        if team.blocked or len(targets) > 1 or (arrival and arrival[0] != team.entity):
            contested.add(key)
        for target, _, owner, blocked in targets:
            matches[target].add(key)
            if blocked or owner not in (None, proposed[key]) or owned.get(proposed[key], target) != target:
                contested.add(key)
    for keys in matches.values():
        if len(keys) > 1:
            contested.update(keys)
    return contested


ARRIVALS_SQL = """
WITH bounds AS (SELECT %s::int[] AS players, %s::text[] AS keys, %s::timestamptz AS stamp, %s::date AS day)
SELECT p.id,destination.id,t.to_provider_club,t.source_key,t.kind,t.from_provider_club
FROM bounds b CROSS JOIN LATERAL unnest(b.players,b.keys) AS p(id,tm)
JOIN ops.transfermarkt_reads r ON r.kind='transfers' AND r.provider_key=p.tm
  AND r.read_at BETWEEN b.stamp-interval '30 days' AND b.stamp+interval '30 days'
  AND r.error_code IS NULL
CROSS JOIN LATERAL (
    SELECT * FROM core.player_transfers m
    WHERE m.player_id=p.id AND m.source='transfermarkt'
      AND m.transfer_date BETWEEN b.day-90 AND least(b.day,current_date)
      AND NOT m.pending AND m.absent_since IS NULL
    ORDER BY m.transfer_date DESC FETCH FIRST ROW WITH TIES
) t
LEFT JOIN core.provider_ids d ON d.entity_type='team' AND d.provider='transfermarkt'
    AND d.provider_key=t.to_provider_club AND d.entity_id=t.to_team_id AND d.is_current
LEFT JOIN core.teams destination ON destination.id=d.entity_id AND destination.merged_into IS NULL
"""


def _arrivals(conn, stamp, players, team_holds):
    """Use only the last unique completed move. Never infer a departure from absence."""
    owners = [(p.entity, p.tm) for p in players.values() if p.tm and not p.blocked and not p.legacy]
    moves = defaultdict(list)
    for start in range(0, len(owners), 512):
        ids, keys = zip(*owners[start:start+512])
        for pid, team, club, source_key, kind, former in conn.execute(
                ARRIVALS_SQL, (list(ids), list(keys), stamp, stamp.date())):
            # A later departure, unknown destination or a same-day ambiguity
            # invalidates an earlier positive. Filter only after ranking.
            valid = (team is not None and team not in team_holds.blocked_entities
                     and ("transfermarkt", club) not in team_holds.provider_keys
                     and source_key and kind and club and club != former)
            moves[pid].append((team, club) if valid else None)
    return {pid: records[0] for pid, records in moves.items() if len(records) == 1 and records[0]}


def _decisions(conn, stamp, rows):
    player_holds = _identity_holds(conn, "player")
    players = _bindings(conn, "player", {r[0] for r in rows}, holds=player_holds)
    team_holds = _identity_holds(conn, "team")
    clubs = _bindings(conn, "team", {r[1] for r in rows}, holds=team_holds)
    arrivals = _arrivals(conn, stamp, players, team_holds)
    _, lineups = _lineups(conn, stamp.date(), 4096)
    scopes = {(clubs[c].tm, year) for _, c, year, kind, _ in rows
              if kind == "club" and year and c in clubs and clubs[c].tm and not clubs[c].blocked}
    tm = _tm_rosters(conn, stamp, scopes, holds=player_holds)
    multiplicity = Counter((p, kind) for p, _, _, kind, _ in rows)
    provisional = {}
    claims = Counter()
    for key, club, year, kind, name in rows:
        player, team = players.get(key, _Binding()), clubs.get(club, _Binding())
        # Snapshot evidence is positive only: absence does not contradict a link.
        shirts = set() if team.pitch_held or player.pitch_held else lineups.get((team.entity, player.entity), set())
        target = None
        lineup_ok = bool(shirts) and not (player.legacy or team.legacy)
        tm_ok = False
        matches = tm.get((team.tm, year, normalize(name or player.name or "")), []) if kind == "club" else []
        issue = None
        if multiplicity[key, kind] != 1:
            issue = "multiple_memberships"
        elif player.blocked or team.blocked:
            issue = "quarantined"
        elif len(matches) > 1:
            issue = "ambiguous_roster"
        elif len(matches) == 1:
            target, shirt, owner, blocked = matches[0]
            claims[target] += 1
            if blocked or (owner and owner != player.entity) or (player.tm and player.tm != target):
                issue = "provider_disagreement"
            elif shirt and any(s and s != shirt for s in shirts):
                issue = "shirt_disagreement"
            elif name and not (player.legacy or team.legacy):
                tm_ok = bool(player.entity and player.tm == target and owner == player.entity)
        # A previous appearance and stale squad can both survive a completed
        # move. Preserve those facts but withhold the conflicting club claim.
        arrival = arrivals.get(player.entity) if kind == "club" else None
        if not issue and arrival and team.entity is not None and arrival[0] != team.entity:
            issue = "completed_move_elsewhere"
        moved = (team.entity is not None and team.tm is not None and not team.legacy
                 and arrival == (team.entity, team.tm))
        provisional[key, club] = (player.entity, team.entity, target, issue, lineup_ok, tm_ok, moved)

    for (key, club), (pid, tid, target, issue, lineup, tm_match, moved) in provisional.items():
        if target and claims[target] != 1:
            issue = "competing_claims"
        if issue:
            decision, reason, lineup, tm_match = "conflict", issue, False, False
        elif moved:
            decision, reason, tm_match = "confirmed", "completed_move", True
        elif target and not tm_match:
            decision, reason = "candidate", "roster_name"
        elif lineup or tm_match:
            decision, reason = "confirmed", "independent_membership"
        else:
            decision, reason = "unresolved", "insufficient_evidence"
        yield key, club, pid, tid, target, decision, reason, lineup, tm_match


def refresh_native_identity(conn):
    """Re-evaluate open evidence after normal ingestion. No claims, merges or retirements."""
    with conn.transaction():
        _lock(conn)
        latest = _latest(conn)
        if latest:
            stamp = latest[0]
            rows = conn.execute(ROSTER_SQL, (stamp,)).fetchall()
            if len(rows) != latest[2]:
                raise ValueError("NATIVE_SQUADS_INCOMPLETE")
            changes = list(_decisions(conn, stamp, rows))
            result = conn.execute("""
                UPDATE ops.native_squad_memberships m SET
                    (player_id,team_id,candidate_tm_key,decision,reason,lineup_confirmed,tm_confirmed)
                    = (v.pid,v.tid,v.tm,v.decision,v.reason,v.lineup,v.matched)
                FROM unnest(%s::text[],%s::text[],%s::integer[],%s::integer[],%s::text[],
                            %s::text[],%s::text[],%s::boolean[],%s::boolean[])
                     v(player,club,pid,tid,tm,decision,reason,lineup,matched)
                WHERE m.observed_at=%s AND (m.player_key,m.club_key)=(v.player,v.club)
                  AND (m.player_id,m.team_id,m.candidate_tm_key,m.decision,m.reason,m.lineup_confirmed,m.tm_confirmed)
                      IS DISTINCT FROM (v.pid,v.tid,v.tm,v.decision,v.reason,v.lineup,v.matched)
            """, (*map(list, zip(*changes)), stamp))
            if result.rowcount or latest[4] is None:
                conn.execute("UPDATE ops.native_squad_snapshots SET evaluated_at=now() WHERE observed_at=%s", (stamp,))
        return native_identity_health(conn)


APPEARANCE_SQL = """
SELECT p.match_id, p.player_id, p.team_id
FROM core.player_match_stats p
JOIN core.teams t ON t.id=p.team_id AND t.is_national IS NOT TRUE AND t.merged_into IS NULL
JOIN core.players player ON player.id=p.player_id AND player.merged_into IS NULL
WHERE p.season_id=%s::smallint AND p.match_id=ANY(%s::integer[]) AND p.minutes_played>0
"""


def _fixture_replay(conn, since, through):
    """Positive club appearances against a bounded 90-day pre-period.

    The historical facts describe participation, not roster registration,
    contract dates or the first appearance of a player's entire career.
    """
    first = since - timedelta(days=90)
    stats = dict(fixture_baseline_days=90, fixture_baseline_players=0, fixture_players=0,
                 fixture_new_players=0, fixture_club_changes=0, fixture_club_returns=0,
                 fixture_conflicted_days=0)
    seen = defaultdict(set)
    previous = {}
    active = set()
    cursor = first
    while cursor <= through:
        end = min(cursor + timedelta(days=13), through)
        observations = defaultdict(set)
        for season in range(cursor.year-1, end.year+1):
            picked = {mid: (day, home, away) for mid, day, home, away in conn.execute("""
                SELECT id,match_date,home_team_id,away_team_id FROM core.matches
                WHERE season_id=%s::smallint AND match_date BETWEEN %s AND %s AND status='finished'
            """, (season, cursor, end))}
            ids = list(picked)
            for offset in range(0, len(ids), 256):
                for mid, player, team in conn.execute(APPEARANCE_SQL, (season, ids[offset:offset+256])):
                    day, home, away = picked[mid]
                    if team in (home, away):
                        observations[day, player].add(team)
        for (day, player), teams in sorted(observations.items()):
            if len(teams) != 1:
                stats["fixture_conflicted_days"] += int(day >= since)
                continue
            club, = teams
            if day >= since:
                active.add(player)
                if player not in previous:
                    stats["fixture_new_players"] += 1
                elif previous[player] != club:
                    stats["fixture_club_changes"] += 1
                    stats["fixture_club_returns"] += int(club in seen[player])
            elif player not in previous:
                stats["fixture_baseline_players"] += 1
            seen[player].add(club)
            previous[player] = club
        cursor = end + timedelta(days=1)
    stats["fixture_players"] = len(active)
    return stats


def native_identity_replay(conn, *, since: date, through: date):
    """Replay positive observations only. Transfer dates and snapshot dates stay distinct."""
    if not 0 <= (through-since).days < 366:
        raise ValueError("NATIVE_REPLAY_RANGE")
    start = datetime.combine(since, datetime.min.time(), timezone.utc)
    end = datetime.combine(through, datetime.min.time(), timezone.utc) + timedelta(days=1)
    result = dict(new_players=0, club_changes=0, club_returns=0, snapshots=0)
    result.update(_fixture_replay(conn, since, through))
    # Historical transfer dates come from the accepted provider ledger. Announced,
    # undated, superseded and internal moves cannot establish a change of club.
    transfers, loans, returns = conn.execute("""
        SELECT count(*) FILTER (WHERE kind IN ('transfer','free')),
               count(*) FILTER (WHERE kind='loan'), count(*) FILTER (WHERE kind='loan_return')
        FROM core.player_transfers
        WHERE source='transfermarkt' AND transfer_date BETWEEN %s AND least(%s,current_date)
          AND NOT pending AND absent_since IS NULL AND source_key IS NOT NULL
          AND from_provider_club <> to_provider_club
    """, (since, through)).fetchone()
    result.update(transfers=transfers, loans=loans, loan_returns=returns)
    if not _ready(conn):
        return result
    # Bound memory to the last observed club and the clubs visited per player.
    # The first snapshot is a baseline, never counted as a wave of new arrivals.
    seen, visited, last = set(), defaultdict(set), {}
    stamps = conn.execute("""SELECT observed_at FROM ops.native_squad_snapshots
                             WHERE observed_at >= %s AND observed_at < %s ORDER BY observed_at""",
                          (start-timedelta(days=90), end)).fetchall()
    result["roster_baseline_snapshots"] = sum(stamp < start for stamp, in stamps)
    for index, (stamp,) in enumerate(stamps):
        obs = defaultdict(set)
        players = set()
        for key, club, category in conn.execute("""
                SELECT player_key,club_key,membership_type FROM ops.native_squad_memberships
                WHERE observed_at=%s""", (stamp,)):
            players.add(key)
            if category == "club":
                obs[key].add(club)
        if stamp >= start:
            result["snapshots"] += 1
            if index:
                result["new_players"] += len(players-seen)
        seen.update(players)
        for key, choices in obs.items():
            if len(choices) != 1:
                continue
            club, = choices
            if stamp >= start and key in last and last[key] != club:
                result["club_changes"] += 1
                result["club_returns"] += int(club in visited[key])
            visited[key].add(club)
            last[key] = club
    return result
