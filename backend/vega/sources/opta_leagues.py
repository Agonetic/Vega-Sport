"""The leagues both Opta's files (vega/panna) and open-matchday bring: one edition holds the league.

Opta's import linked a fixture to open-matchday's match of the same day and score, in open-matchday's edition, which the
league's page does not read: the league kept the others. The matches of the copy the league lacks go to the league, each
with its id and all that hangs on it (docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md, B)."""

from collections import Counter, defaultdict
from datetime import date, timedelta

from ..open_matchday_restore import IDS as RESTORED

# A club of the copy is a club of the league under another identity when this many of its results are the league's, three
# quarters of those that can be compared, and no other club has half as many: the two sources sometimes give two scores of
# one match. The same two clubs do not meet twice on the same ground within MEETING; in a double round-robin, never.
RESULTS, AGREEMENT, MEETING = 3, 0.75, timedelta(days=75)
DOUBLE_ROUND_ROBIN = frozenset({"Ukrainian_Premier_League"})


def edition(conn, key, label):
    """The league's own edition of season `label` ("2026/2027") for Opta's competition `key`; None without one."""
    found = key and conn.execute(
        """SELECT cs.id FROM core.provider_ids p JOIN core.competition_seasons cs ON cs.competition_id = p.entity_id
           JOIN core.seasons s ON s.id = cs.season_id AND s.label = %s
           WHERE p.entity_type = 'competition' AND p.provider = 'opta' AND p.provider_key = %s AND p.is_current
             AND cs.cup_key IS NULL AND cs.archive_key IS NULL""", (label, key)).fetchone()
    return found[0] if found else None


def _matches(conn, edition_id):
    """[{id, home, away, day, status, score, opta}] of an edition, each club under the one it was merged into."""
    return [dict(zip(("id", "home", "away", "day", "status", "score", "opta"), row)) for row in conn.execute(
        """SELECT m.id, coalesce(h.merged_into, h.id), coalesce(a.merged_into, a.id), m.match_date, m.status::text,
             CASE WHEN m.status = 'finished' THEN ARRAY[m.home_score, m.away_score] END,
             EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_type = 'match' AND p.provider = 'opta' AND p.entity_id = m.id AND p.is_current)
           FROM core.matches m JOIN core.teams h ON h.id = m.home_team_id JOIN core.teams a ON a.id = m.away_team_id
           WHERE m.competition_season_id = %s AND m.match_date IS NOT NULL ORDER BY m.id""", (edition_id,))]


def _identities(copy, league):
    """({club of the copy: the league's club it is}, {clubs that cannot be told}) for the clubs the league does not hold.

    A club is recognised by its results: the same score on the same ground, a day apart at most, against the same rival
    when the league holds that rival too. A club is new to the league when the league has no match that could be most of
    its own; when it has them and they differ, it cannot be told."""
    held = {club for m in league for club in (m["home"], m["away"])}
    by_day = defaultdict(list)
    for m in league:
        by_day[m["day"]].append(m)
    votes, compared, played = defaultdict(Counter), Counter(), Counter()
    for m in copy:
        if m["score"] is None:
            continue
        near = [found for shift in (-1, 0, 1) for found in by_day[m["day"] + timedelta(days=shift)]]
        for side, other in (("home", "away"), ("away", "home")):
            club, rival = m[side], m[other]
            if club in held:
                continue
            played[club] += 1
            there = [found for found in near if found[other] == rival] if rival in held else near
            if there:
                compared[club] += 1
                votes[club].update({found[side] for found in there if found["score"] == m["score"]})
    same, unknown = {}, set()
    for club in {club for m in copy for club in (m["home"], m["away"])} - held:
        (best, count), (_, second) = [*votes[club].most_common(2), (None, 0), (None, 0)][:2]
        if count >= max(RESULTS, AGREEMENT * compared[club]) and 2 * second < count:
            same[club] = best
        elif played[club] - compared[club] < RESULTS:
            unknown.add(club)
    # Two clubs of the copy cannot be one club of the league.
    owners = Counter(same.values())
    unknown |= {club for club, found in same.items() if owners[found] > 1}
    return {club: found for club, found in same.items() if club not in unknown}, unknown


def _window(key):
    return timedelta(days=400) if key in DOUBLE_ROUND_ROBIN else MEETING


def split(before):
    """({key: match} the files follow, {key: match} Opta holds) of the stored matches of a folder."""
    held = {key: m for key, m in before.items() if any(provider == "opta" and current for provider, _, current in m["keys"])}
    return {key: m for key, m in before.items() if key not in held}, held


def told(key, held, others, snap):
    """{key in the files: key stored} of the rows of `snap` that are a match of `held`: under one of its keys, or the same
    clubs on the same ground on the nearest day (Opta moves a match, whose key keeps the former day). A row under a key of
    `others` is theirs."""
    names = {name: stored for stored, m in (held | others).items() for provider, name, _ in m["keys"] if provider == "open_matchday"}
    grounds = defaultdict(list)
    for stored, m in held.items():
        if m["match_date"]:
            grounds[(m["home_team_name"], m["away_team_name"])].append((date.fromisoformat(m["match_date"]), stored))
    found = {}
    for name, row in snap.items():
        stored = names.get(name)
        if stored is None:
            gap, stored = min(((abs(date.fromisoformat(row["date"]) - day), k) for day, k in grounds.get((row["home"], row["away"]), ())), default=(None, None))
            if gap is None or gap > _window(key):
                continue
        if stored in held:
            found[name] = stored
    return found


def in_league(conn, key, copy_id, league_id):
    """{id} of the copy's matches the league has from Opta under another id."""
    copy, league = _matches(conn, copy_id), _matches(conn, league_id)
    same, _ = _identities(copy, league)
    days = defaultdict(list)
    for m in league:
        if m["opta"]:
            days[(m["home"], m["away"])].append(m["day"])
    return {m["id"] for m in copy for pair in [(same.get(m["home"], m["home"]), same.get(m["away"], m["away"]))]
            if any(abs(day - m["day"]) <= _window(key) for day in days.get(pair, ()))}


def settle(conn, key, copy_id, league_id, today, report):
    """Move each match of the copy the league `key` lacks into it, and back one the league has since had from Opta.
    Returns the matches moved. `report` gains the clubs left aside. A fixture whose day is over without a result is the
    copy's oversight (the match was moved): it stays there."""
    copy, league = _matches(conn, copy_id), _matches(conn, league_id)
    window = _window(key)
    own = [m for m in league if m["opta"]]
    same, unknown = _identities(copy, league)
    meetings = defaultdict(list)
    for m in league:
        meetings[(m["home"], m["away"])].append(m)

    def twin(m, rows):
        pair = (same.get(m["home"], m["home"]), same.get(m["away"], m["away"]))
        return any(other["id"] != m["id"] and abs(other["day"] - m["day"]) <= window for other in rows.get(pair, ()))

    incoming, left = [], set()
    for m in copy:
        if m["id"] in RESTORED or twin(m, meetings) or (m["status"] == "not_started" and m["day"] < today - timedelta(days=1)):
            continue
        aside = {m["home"], m["away"]} & unknown
        if aside:
            left |= aside
        else:
            incoming.append(m["id"])
    # A match that came from the copy, and that Opta has brought since.
    renamed, _ = _identities([m for m in league if not m["opta"]], own)
    same = {**same, **renamed}
    of_opta = defaultdict(list)
    for m in own:
        of_opta[(m["home"], m["away"])].append(m)
    outgoing = [m["id"] for m in league if not m["opta"] and twin(m, of_opta)]
    if left:
        names = [name for (name,) in conn.execute("SELECT name FROM core.teams WHERE id = ANY(%s) ORDER BY name", (sorted(left),))]
        report.append(("COPY_CLUB_UNKNOWN", f"matches left in the copy, clubs not told: {', '.join(names)}"))
    # A match of a club the league knows under another identity takes the league's.
    for m in copy:
        if m["id"] in incoming:
            for side in ("home", "away"):
                if m[side] in same:
                    conn.execute(f"UPDATE core.matches SET {side}_team_id = %s WHERE id = %s", (same[m[side]], m["id"]))
                    conn.execute("UPDATE core.team_match_stats s SET team_id = %s FROM core.matches m WHERE m.id = %s AND s.season_id = m.season_id AND s.match_id = m.id AND s.team_id = %s",
                                 (same[m[side]], m["id"], m[side]))
    for ids, target in ((incoming, league_id), (outgoing, copy_id)):
        if ids:
            conn.execute("""UPDATE core.matches SET competition_season_id = %s, round_id = NULL, archive_position = NULL,
                              revision = revision + 1, updated_at = now() WHERE id = ANY(%s)""", (target, ids))
            conn.execute("""INSERT INTO core.team_seasons(team_id, competition_season_id)
                            SELECT DISTINCT x.team, %s FROM core.matches m CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) x(team)
                            WHERE m.id = ANY(%s) ON CONFLICT DO NOTHING""", (target, ids))
    if incoming or outgoing:
        _changed(conn, sorted((copy_id, league_id)), sorted(incoming + outgoing))
    return len(incoming) + len(outgoing)


def _changed(conn, editions, matches):
    """Have both editions worked out again and their kept answers renewed, as the Opta import does (reconcile_matches)."""
    conn.execute("""INSERT INTO ops.dirty_scopes(scope_kind, competition_season_id) SELECT 'competition_season', e FROM unnest(%s::integer[]) e
                    ON CONFLICT (scope_kind, player_id, team_id, competition_season_id, cohort_id) DO UPDATE
                    SET revision = ops.dirty_scopes.revision + 1, queued_at = now()""", (editions,))
    conn.execute("""INSERT INTO ops.resource_versions(resource_kind, resource_id)
                    SELECT k::ops.resource_kind, i FROM (SELECT 'competition_season' k, e i FROM unnest(%s::integer[]) e
                      UNION ALL SELECT 'match', m FROM unnest(%s::integer[]) m UNION ALL SELECT 'home', 1) x ORDER BY 1, 2
                    ON CONFLICT (resource_kind, resource_id) DO UPDATE SET version = ops.resource_versions.version + 1, updated_at = now()""",
                 (editions, matches))
