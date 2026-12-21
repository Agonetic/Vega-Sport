"""PitchAPI's earlier head-to-head meetings, independent of the current match result.

Only the parent fixture bounds the retrieval. The day, sides and goals must
all come from a finished PitchAPI meeting. No Opta match-to-team lookup,
canonical score or current team spelling supplies a vote.
"""

from datetime import timedelta

from .native_identity import _identity_holds

HISTORY_DAYS = 540
PARENTS_PER_SEASON = 4096
_CHUNK = 256

# The calendar index (season_id, match_date, id) bounds the parent sample.
# H2H is usually collected before the parent game and may survive an Opta
# takeover of the summary. Only explicit PitchAPI family provenance qualifies.
PARENT_SQL = """
    SELECT m.id, p.provider_key, o.provider_key
    FROM core.matches m
    JOIN ops.family_state f ON f.match_id=m.id AND f.family='h2h' AND f.status='ok'
    JOIN ops.family_provenance fp ON fp.match_id=m.id AND fp.family='h2h' AND fp.provider='pitchapi'
    JOIN core.provider_ids p ON p.entity_type='match' AND p.entity_id=m.id
        AND p.provider='pitchapi' AND p.is_current
    LEFT JOIN core.provider_ids o ON o.entity_type='match' AND o.entity_id=m.id
        AND o.provider='opta' AND o.is_current
    WHERE m.season_id=%s::smallint AND m.match_date BETWEEN %s AND %s
      AND NOT EXISTS (SELECT 1 FROM core.match_redirects r WHERE r.old_match_id=m.id)
    ORDER BY m.match_date DESC,m.id DESC LIMIT %s
"""

MEETING_SQL = """
    SELECT (h.kickoff_at AT TIME ZONE 'UTC')::date, h.home_team_id, h.away_team_id,
           h.home_score, h.away_score
    FROM core.match_h2h_meetings h
    WHERE h.season_id=%s::smallint AND h.match_id=ANY(%s::integer[]) AND h.finished
      AND (h.kickoff_at AT TIME ZONE 'UTC')::date BETWEEN %s AND %s
      AND h.home_team_id<>h.away_team_id AND h.home_score>=0 AND h.away_score>=0
"""

SIDE_SQL = """
    SELECT t.id,p.provider_key
    FROM core.teams t
    JOIN core.provider_ids p ON p.entity_type='team' AND p.entity_id=t.id
        AND p.provider='pitchapi' AND p.is_current
    WHERE t.id=ANY(%s::int[]) AND t.merged_into IS NULL AND t.is_national IS NOT TRUE
      AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type='team'
                      AND l.entity_id=t.id AND l.rule='reep_bridge')
      AND NOT EXISTS (SELECT 1 FROM ops.reep_links r WHERE r.entity_type='team' AND r.entity_id=t.id)
"""


def _chunks(items):
    for pos in range(0, len(items), _CHUNK):
        yield items[pos:pos + _CHUNK]


def historical_schedule(conn, end, *, metrics=None):
    """Return one uncontroversial (UTC day, home, away, home goals, away goals) per pair.

    Consumers count distinct anchored opponents, never meetings. A second
    copy of a result cannot break a tie or override a contradictory score.
    """
    start = end - timedelta(days=HISTORY_DAYS - 1)
    matches = _identity_holds(conn, "match")
    counts = dict(h2h_parents=0, h2h_held_parents=0, h2h_rows=0, h2h_duplicates=0,
                  h2h_conflicts=0, h2h_untrusted_sides=0, h2h_eligible=0)
    pairs, sides = {}, set()
    for season in (end.year - 1, end.year):
        parents = []
        for mid, pitch, opta in conn.execute(PARENT_SQL, (season, start, end, PARENTS_PER_SEASON)):
            if matches.blocked(opta, mid) or ("pitchapi", pitch) in matches.provider_keys:
                counts["h2h_held_parents"] += 1
                continue
            parents.append(mid)
        counts["h2h_parents"] += len(parents)
        for group in _chunks(parents):
            for row in conn.execute(MEETING_SQL, (season, group, start, end)):
                day, home, away, _, _ = row
                counts["h2h_rows"] += 1
                key = day, min(home,away), max(home,away)
                if key not in pairs:
                    pairs[key] = row
                    sides.update((home,away))
                elif pairs[key] == row:
                    counts["h2h_duplicates"] += 1
                elif pairs[key] is not None:
                    counts["h2h_conflicts"] += 1
                    pairs[key] = None

    trusted = set()
    if sides:
        teams = _identity_holds(conn, "team")
        # Only consult the Opta deny list. The positive candidate set must
        # remain independent of which Vega team has the masked Opta key.
        withheld = set(teams.blocked_entities)
        for keys in _chunks(sorted(teams.blocked_keys)):
            withheld.update(tid for tid, in conn.execute("""
                SELECT entity_id FROM core.provider_ids WHERE entity_type='team'
                    AND provider='opta' AND is_current AND provider_key=ANY(%s::text[])
            """, (keys,)))
        for group in _chunks(sorted(sides)):
            for tid, pitch in conn.execute(SIDE_SQL, (group,)):
                if tid not in withheld and ("pitchapi", pitch) not in teams.provider_keys:
                    trusted.add(tid)
    rows = tuple(row for row in pairs.values() if row and row[1] in trusted and row[2] in trusted)
    counts["h2h_eligible"] = len(rows)
    counts["h2h_untrusted_sides"] = len(pairs) - counts["h2h_conflicts"] - len(rows)
    if metrics is not None:
        metrics.update(counts)
    return rows
