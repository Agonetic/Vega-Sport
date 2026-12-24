"""The score of an Opta match that went to extra time (FAILURE_MODES.md section 23).

`opta_fixtures.parquet` gives the score after 90 minutes. The goals say what extra time added: the first ones give that
score, the others come after it. A match they do not prove keeps the file's score.
"""

from collections import Counter
from typing import NamedTuple

from .halves import (Row, _by_season, _kicks, _last_shots, _own_goal_evidence, _without_raw, _events, event_rank, facts_of, seat_events,
                     went_to_extra_time)
from .own_goals import _by_figures, _named


class ShootOut(NamedTuple):
    """The kicks of a match, (player, minute), and whether it had any: a shoot-out follows a level score."""

    kicks: frozenset = frozenset()
    held: bool = False


def after_extra_time(rows, facts, evidence, shoot_out: ShootOut, went: bool | None) -> tuple[int, int] | None:
    """The score after extra time, or None when the goals `rows` (halves.Row, each with its scorer's team) prove none.
    `facts.at_90`: the file's score."""
    goals = [i for i, row in enumerate(rows) if row.kind == "goal" and row.period != "penalties"]
    if not went or None in facts.at_90 or len(goals) <= sum(facts.at_90):
        return None
    if any(rows[i].minute is None or rows[i].team not in (facts.home, facts.away) for i in goals):
        return None
    signed = [(rows[i].team, rows[i].player, rows[i].minute) for i in goals if rows[i].player is not None]
    if len(set(signed)) < len(signed):  # a goal counted twice
        return None
    own = _named(rows, goals, evidence.shots) or {i for i in goals if rows[i].own} or _by_figures(rows, goals, evidence.figures)

    def total(some) -> tuple[int, int]:
        home = sum((rows[i].team == facts.home) != (i in own) for i in some)
        return home, len(some) - home

    def read(some) -> tuple[int, int] | None:
        some = sorted(some, key=lambda i: (event_rank(rows[i].period, rows[i].minute), rows[i].minute, i))
        regular, extra = some[:sum(facts.at_90)], some[sum(facts.at_90):]
        if total(regular) != tuple(facts.at_90) or not all(
                rows[i].period == "extra_time" or (rows[i].period is None and rows[i].minute > 90) for i in extra):
            return None
        return total(some) if extra else None

    score = read(goals)
    if not shoot_out.held or (score and score[0] == score[1]):
        return score
    # A kick may be filed as a goal (PN-152). Level after 90 minutes, the match is level when the shoot-out starts.
    real = [i for i in goals if not any(player == rows[i].player and abs(minute - rows[i].minute) <= 1 for player, minute in shoot_out.kicks)]
    if facts.at_90[0] != facts.at_90[1]:  # two legs: nothing tells a kick from a goal
        return score if len(real) == len(goals) else None
    score = read(real)
    return score if score and score[0] == score[1] else None


# Opta's own finished matches whose goals may say more than the score: either as the file gave it, or already deduced.
_TO_READ = """SELECT m.id, m.home_score, m.away_score, m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et
   FROM core.matches m
   JOIN ops.family_provenance p ON p.match_id = m.id AND p.family = 'events' AND p.provider = 'opta'
   WHERE m.id = ANY(%(mids)s) AND m.season_id = %(sid)s AND m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM ops.family_provenance s WHERE s.match_id = m.id AND s.family = 'summary' AND s.provider <> 'opta')
     AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
     AND CASE WHEN num_nulls(m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et) = 4 THEN
           (SELECT count(*) FROM core.match_events e WHERE e.season_id = %(sid)s AND e.match_id = m.id AND e.event_type = 'goal'
              AND e.period IS DISTINCT FROM 'penalties') > m.home_score + m.away_score
         ELSE num_nulls(m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et) = 0 AND NOT EXISTS (
           SELECT 1 FROM core.provider_ids o WHERE o.entity_type = 'match' AND o.provider = 'pitchapi' AND o.entity_id = m.id) END
   ORDER BY m.id"""


def _shoot_outs(conn, sid: int, mids, facts) -> dict[int, ShootOut]:
    late = {}
    for mid, player, minute, period, penalty, goal in conn.execute(
        """SELECT match_id, player_id, minute, period::text, situation = 'penalty', outcome = 'goal' FROM core.shots
           WHERE season_id = %s AND match_id = ANY(%s) AND minute >= 90 ORDER BY match_id, shot_no""", (sid, mids)).fetchall():
        # A deduced second half says nothing here: the run of penalties does (PN-135).
        late.setdefault(mid, []).append((period == "penalties", Row("shot", minute, None, None, player, None, bool(penalty), bool(goal))))
    out = {}
    for mid in mids:
        shots = late.get(mid, [])
        kicks = {i for i, (named, _row) in enumerate(shots) if named} or _kicks([row for _named, row in shots])
        out[mid] = ShootOut(frozenset((shots[i][1].player, shots[i][1].minute) for i in kicks if shots[i][1].player is not None),
                            bool(kicks) or facts[mid].shoot_out)
    return out


def _goals_of_players(conn, sid: int, mids) -> dict[tuple[int, int], int]:
    """{(match, side): goals} by the players' figures, own goals counted for the other side."""
    return {(mid, team): count for mid, team, count in conn.execute(
        """SELECT m.id, side.team, sum(CASE WHEN f.team_id = side.team THEN f.goals ELSE f.own_goals END)::integer
           FROM core.matches m
           CROSS JOIN LATERAL (VALUES (m.home_team_id), (m.away_team_id)) side(team)
           JOIN core.player_match_stats f ON f.season_id = %s AND f.match_id = m.id
           WHERE m.id = ANY(%s) GROUP BY 1, 2""", (sid, mids)).fetchall()}


def settle_extra_time(conn, pairs, *, dry_run: bool = False) -> Counter:
    """Deduce the scores of the matches `pairs` of (season, match) from their stored goals, then what reads them: own
    goals, halves, order (PN-155). Call it with the matches locked. Counts: matches changed, goals of extra time added,
    matches with goals left out of a score that nothing explains."""
    from .ingest import _bump_matches_tx

    found: Counter = Counter(matches=0, goals=0, unproven=0)
    for sid, mids in _by_season(pairs).items():
        stored = {mid: (tuple(row[:2]), tuple(row[2:4]), tuple(row[4:])) for mid, *row in
                  conn.execute(_TO_READ, {"sid": sid, "mids": mids}).fetchall()}
        if not stored:
            continue
        ids = list(stored)
        # Deduced scores must not prove themselves: judge again from the 90 minutes.
        facts = {mid: f._replace(extra=False) for mid, f in facts_of(conn, ids).items()}
        events, evidence, last = _events(conn, sid, ids), _own_goal_evidence(conn, sid, ids), _last_shots(conn, sid, ids)
        players = _goals_of_players(conn, sid, ids)
        bare, shoot_outs = _without_raw(conn, [(sid, mid) for mid in ids]), _shoot_outs(conn, sid, ids, facts)
        changed = {}
        for mid, (final, at_90, _after) in stored.items():
            rows = [Row(e.kind, e.minute, None, e.scorer(facts[mid]), e.player,
                        None if mid in bare and e.period != "penalties" else e.period, own=bool(e.own)) for e in events[mid]]
            kicks = shoot_outs[mid]
            minutes = [row.minute for row in rows if row.period != "penalties" and (row.player, row.minute) not in kicks.kicks]
            went = any(row.period == "extra_time" for row in rows) or went_to_extra_time(
                [*([] if kicks.held else [last.get(mid)]), *minutes], facts[mid])
            score = after_extra_time(rows, facts[mid], evidence[mid], kicks, went)
            if score and any((players.get((mid, team)) or 0) > goals for team, goals in zip((facts[mid].home, facts[mid].away), score)):
                score = None  # a goal the events do not have
            regular = tuple(facts[mid].at_90)
            new = (score, regular, score) if score else (regular, (None, None), (None, None))
            found["unproven"] += score is None and sum(row.kind == "goal" and row.period != "penalties" for row in rows) > sum(regular)
            if new != stored[mid]:
                changed[mid] = new
                found["goals"] += sum(score) - sum(regular) if score else 0
        found["matches"] += len(changed)
        if not changed or dry_run:
            continue
        conn.execute(
            """UPDATE core.matches m
               SET home_score = n.h, away_score = n.a, home_score_90 = n.h90, away_score_90 = n.a90, home_score_et = n.het, away_score_et = n.aet
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[])
                 AS n(id, h, a, h90, a90, het, aet)
               WHERE m.id = n.id""",
            (list(changed), *map(list, zip(*(sum(new, ()) for new in changed.values())))))
        seat_events(conn, sid, list(changed), appended=False)
        _bump_matches_tx(conn, set(changed), calculate=set(changed))
    return found


def repair_opta_extra_time(conn, *, dry_run: bool = False, chunk_size: int = 500) -> dict:
    """Deduce the scores of every stored Opta match, from the database alone (PN-156). Safe to stop and to run again."""
    from .reconcile import _run_tx_with_retry

    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    total: Counter = Counter(matches_read=0, matches=0, goals=0, unproven=0)
    try:
        for (sid,) in conn.execute("SELECT id FROM core.seasons ORDER BY id").fetchall():
            season = [mid for mid, in conn.execute(
                """SELECT m.id FROM core.matches m
                   JOIN ops.family_provenance p ON p.match_id = m.id AND p.family = 'events' AND p.provider = 'opta'
                   WHERE m.season_id = %s AND m.status = 'finished' ORDER BY m.id""", (sid,)).fetchall()]
            total["matches_read"] += len(season)
            for start in range(0, len(season), chunk_size):
                chunk = season[start:start + chunk_size]

                def _settle(sid=sid, chunk=chunk) -> Counter:
                    if not dry_run:
                        conn.execute("SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE", (chunk,))
                    return settle_extra_time(conn, [(sid, mid) for mid in chunk], dry_run=dry_run)

                total.update(_run_tx_with_retry(conn, _settle, label=f"repair_opta_extra_time:{sid}:{start}"))
        return {"status": "ok", "dry_run": dry_run, **total}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
