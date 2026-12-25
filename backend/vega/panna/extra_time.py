"""The score of an Opta match that went to extra time or to a shoot-out (FAILURE_MODES.md sections 23 and 25).

`opta_fixtures.parquet` gives the score after 90 minutes. The goals say what extra time added: the first ones give that
score, the others come after it. A match they do not prove keeps the file's score.
"""

from collections import Counter
from typing import NamedTuple

from .halves import (Row, _by_season, _events, _kicks, _last_shots, _own_goal_evidence, _without_raw, credit_own_goals, event_rank, facts_of,
                     seat_events, went_to_extra_time)
from .own_goals import _by_figures, _named
from .shoot_outs import played_extra_time, shoot_out_score

LATE_PLAY = 112  # from this minute, a row of a cup match proves extra time by itself (PN-194)


class ShootOut(NamedTuple):
    """The kicks of a match, (player, minute), and whether it had any: a shoot-out follows a level score. `score`: when the
    kicks prove it; `first`: the minute they start."""

    kicks: frozenset = frozenset()
    held: bool = False
    score: tuple[int, int] | None = None
    first: int | None = None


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

    def side_is_proven(i, some) -> bool:
        """An own goal is; an ordinary one by its shot, or when its player's figures leave no doubt (PN-157)."""
        goal = rows[i]
        if i in own or any((team, player) == (goal.team, goal.player) and minute is not None and abs(minute - goal.minute) <= 1
                           for team, player, minute in evidence.goal_shots):
            return True
        his = [j for j in some if rows[j].player == goal.player]
        against = sum(j in own for j in his)
        return (goal.player is not None and evidence.scored.get(goal.player, 0) >= len(his) - against
                and evidence.figures.get(goal.player, 0) == against)

    def total(some) -> tuple[int, int]:
        home = sum((rows[i].team == facts.home) != (i in own) for i in some)
        return home, len(some) - home

    def read(some) -> tuple[int, int] | None:
        some = sorted(some, key=lambda i: (event_rank(rows[i].period, rows[i].minute), rows[i].minute, i))
        regular, extra = some[:sum(facts.at_90)], some[sum(facts.at_90):]
        if total(regular) != tuple(facts.at_90) or not all(
                rows[i].period == "extra_time" or (rows[i].period is None and rows[i].minute > 90) for i in extra):
            return None
        return total(some) if extra and all(side_is_proven(i, some) for i in extra) else None

    score = read(goals)
    if not shoot_out.held or (score and score[0] == score[1]):
        return score
    # A kick may be filed as a goal (PN-152). Level after 90 minutes, the match is level when the shoot-out starts.
    real = [i for i in goals if not _is_kick(rows[i], shoot_out)]
    if facts.at_90[0] != facts.at_90[1]:  # two legs: nothing tells a kick from a goal
        return score if len(real) == len(goals) else None
    score = read(real)
    return score if score and score[0] == score[1] else None



def _is_kick(goal, shoot_out: ShootOut) -> bool:
    return any(player == goal.player and abs(minute - goal.minute) <= 1 for player, minute in shoot_out.kicks)


def goalless_extra_time(rows, facts, evidence, shoot_out: ShootOut, last: int, raw: bool) -> bool:
    """Whether extra time was played and had no goal (PN-194). `last`: the last minute of play; `raw`: a raw row is in extra time."""
    played = played_extra_time(shoot_out.first)
    if played is None:
        played = raw or (not facts.league and last >= LATE_PLAY)
    if not played or None in facts.at_90 or facts.at_90[0] != facts.at_90[1]:
        return False
    goals = [i for i, row in enumerate(rows) if row.kind == "goal" and row.period != "penalties"]
    if any(rows[i].minute is None or rows[i].team not in (facts.home, facts.away) for i in goals):
        return False
    goals = [i for i in goals if not _is_kick(rows[i], shoot_out)]
    own = _named(rows, goals, evidence.shots) or {i for i in goals if rows[i].own} or _by_figures(rows, goals, evidence.figures)
    home = sum((rows[i].team == facts.home) != (i in own) for i in goals)
    return (home, len(goals) - home) == tuple(facts.at_90) and all(rows[i].period != "extra_time" for i in goals)


# Opta's own finished matches whose rows may say more than the score: as the file gave it, or with scores deduced already.
_ALONE = """m.source = 'opta' AND NOT EXISTS (
           SELECT 1 FROM core.provider_ids o WHERE o.entity_type = 'match' AND o.provider = 'pitchapi' AND o.entity_id = m.id)"""
_TO_READ = f"""SELECT m.id, m.home_score, m.away_score, m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et,
     m.home_penalty_score, m.away_penalty_score
   FROM core.matches m
   JOIN ops.family_provenance p ON p.match_id = m.id AND p.family = 'events' AND p.provider = 'opta'
   WHERE m.id = ANY(%(mids)s) AND m.season_id = %(sid)s AND m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM ops.family_provenance s WHERE s.match_id = m.id AND s.family = 'summary' AND s.provider <> 'opta')
     AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
     AND CASE WHEN num_nulls(m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et) = 4 THEN
           (SELECT count(*) FROM core.match_events e WHERE e.season_id = %(sid)s AND e.match_id = m.id AND e.event_type = 'goal'
              AND e.period IS DISTINCT FROM 'penalties') > m.home_score + m.away_score
           OR (num_nulls(m.home_penalty_score, m.away_penalty_score) = 2 AND {_ALONE} AND (
             EXISTS (SELECT 1 FROM core.shots s WHERE s.season_id = %(sid)s AND s.match_id = m.id
                       AND (s.period = 'penalties' OR (m.home_score = m.away_score AND (s.period = 'extra_time' OR s.minute >= {LATE_PLAY}))))
             OR (m.home_score = m.away_score AND EXISTS (
               SELECT 1 FROM core.match_events e WHERE e.season_id = %(sid)s AND e.match_id = m.id AND (e.period = 'extra_time' OR e.minute >= {LATE_PLAY})))))
         ELSE num_nulls(m.home_score_90, m.away_score_90) = 0
           AND (num_nulls(m.home_score_et, m.away_score_et) = 0
                OR (num_nulls(m.home_score_et, m.away_score_et) = 2 AND num_nulls(m.home_penalty_score, m.away_penalty_score) = 0))
           AND {_ALONE} END
   ORDER BY m.id"""


def _shoot_outs(conn, sid: int, mids, facts) -> dict[int, ShootOut]:
    late = {}
    for mid, player, minute, period, penalty, goal, team in conn.execute(
        """SELECT match_id, player_id, minute, period::text, situation = 'penalty', outcome = 'goal', team_id FROM core.shots
           WHERE season_id = %s AND match_id = ANY(%s) AND (minute >= 90 OR period = 'penalties') ORDER BY match_id, shot_no""", (sid, mids)).fetchall():
        # A deduced second half says nothing here: the run of penalties does (PN-135).
        late.setdefault(mid, []).append((period == "penalties", Row("shot", minute, None, team, player, None, bool(penalty), bool(goal))))
    out = {}
    for mid in mids:
        shots = late.get(mid, [])
        kicks = {i for i, (named, _row) in enumerate(shots) if named} or _kicks([row for _named, row in shots])
        taken, sides = [shots[i][1] for i in sorted(kicks)], (facts[mid].home, facts[mid].away)
        minutes = [row.minute for row in taken]
        out[mid] = ShootOut(
            frozenset((row.player, row.minute) for row in taken if row.player is not None and row.minute is not None),
            bool(kicks) or facts[mid].shoot_out,
            shoot_out_score([(row.team == sides[0], row.goal) for row in taken]) if all(row.team in sides for row in taken) else None,
            None if None in minutes else min(minutes, default=None))
    return out


def settle_extra_time(conn, pairs, *, dry_run: bool = False, changed_out: set | None = None) -> Counter:
    """Deduce the scores of the matches `pairs` of (season, match) from their stored goals, then what reads them: own
    goals, halves, order (PN-155). Call it with the matches locked. Counts: matches changed, goals of extra time added,
    shoot-out scores and goalless extra times among them, matches with goals left out of a score that nothing explains.

    `changed_out` receives the (season, match) changed, for a caller with more to publish in its transaction: published
    here, their versions would be held while it queues the others, and the calculator does the reverse (deadlock)."""
    from .ingest import _bump_matches_tx

    found: Counter = Counter(matches=0, goals=0, goalless=0, shoot_outs=0, unproven=0)
    moved: set[tuple[int, int]] = set()
    for sid, mids in _by_season(pairs).items():
        stored = {mid: (tuple(row[:2]), tuple(row[2:4]), tuple(row[4:6]), tuple(row[6:])) for mid, *row in
                  conn.execute(_TO_READ, {"sid": sid, "mids": mids}).fetchall()}
        if not stored:
            continue
        ids = list(stored)
        # Deduced scores must not prove themselves: judge again from the 90 minutes.
        facts = {mid: f._replace(extra=False) for mid, f in facts_of(conn, ids).items()}
        events, evidence, last = _events(conn, sid, ids), _own_goal_evidence(conn, sid, ids), _last_shots(conn, sid, ids)
        bare, shoot_outs = _without_raw(conn, [(sid, mid) for mid in ids]), _shoot_outs(conn, sid, ids, facts)
        changed = {}
        for mid in stored:
            rows = [Row(e.kind, e.minute, None, e.scorer(facts[mid]), e.player,
                        None if mid in bare and e.period != "penalties" else e.period, own=bool(e.own)) for e in events[mid]]
            kicks = shoot_outs[mid]
            minutes = [row.minute for row in rows if row.period != "penalties" and (row.player, row.minute) not in kicks.kicks]
            went = any(row.period == "extra_time" for row in rows) or went_to_extra_time(
                [*([] if kicks.held else [last.get(mid)]), *minutes], facts[mid])
            score = after_extra_time(rows, facts[mid], evidence[mid], kicks, went)
            regular, none, before = tuple(facts[mid].at_90), (None, None), stored[mid]
            if score is None and goalless_extra_time(
                    rows, facts[mid], evidence[mid], kicks, max((m for m in (last.get(mid), *minutes) if m is not None), default=0),
                    any(row.period == "extra_time" for row in rows)):
                score = regular
            home, away = facts[mid].home, facts[mid].away
            if score and (evidence[mid].side_total(home, away) > score[0] or evidence[mid].side_total(away, home) > score[1]):
                score = None  # a goal the events do not have
            given = before[3] if before[1] == none and before[3] != none else None  # by another source (PN-192)
            shoot_out = given or kicks.score or none
            # The file's score is the one after 90 minutes, and a match whose shoot-out is deduced says so (PN-195).
            new = (score, regular, score, shoot_out) if score else (regular, regular if kicks.score and not given else none, none, shoot_out)
            found["unproven"] += score is None and sum(row.kind == "goal" and row.period != "penalties" for row in rows) > sum(regular)
            if new != before:
                changed[mid] = new
                found["goals"] += sum(score) - sum(regular) if score else 0
                found["goalless"] += score == regular and before[2] != regular
                found["shoot_outs"] += new[3] not in (none, before[3])
        found["matches"] += len(changed)
        if not changed or dry_run:
            continue
        conn.execute(
            """UPDATE core.matches m
               SET home_score = n.h, away_score = n.a, home_score_90 = n.h90, away_score_90 = n.a90, home_score_et = n.het, away_score_et = n.aet,
                   home_penalty_score = n.hp, away_penalty_score = n.ap
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[],
                           %s::smallint[], %s::smallint[]) AS n(id, h, a, h90, a90, het, aet, hp, ap)
               WHERE m.id = n.id""",
            (list(changed), *map(list, zip(*(sum(new, ()) for new in changed.values())))))
        seat_events(conn, sid, list(changed), appended=False)
        moved.update((sid, mid) for mid in changed)
    if changed_out is not None:
        changed_out |= moved
    elif moved:
        mids = {mid for _sid, mid in moved}
        _bump_matches_tx(conn, mids, calculate=mids)
    return found


def settle_scores(conn, pairs, *, recent_days: int | None = None, chunk_size: int = 500) -> int:
    """Judge again the scores and the own goals of matches whose figures have changed; returns the matches changed.
    `recent_days`: leave the older ones to the repairs, as the rest of the nightly import does."""
    from .ingest import _bump_matches_tx
    from .reconcile import _run_tx_with_retry

    if recent_days:
        recent = {mid for mid, in conn.execute(
            "SELECT id FROM core.matches WHERE id = ANY(%s) AND match_date >= current_date - %s::integer",
            ([mid for _sid, mid in pairs], int(recent_days))).fetchall()}
        pairs = {pair for pair in pairs if pair[1] in recent}
    ordered, changed = sorted(pairs), 0
    for start in range(0, len(ordered), chunk_size):
        chunk = ordered[start:start + chunk_size]

        def _settle(chunk=chunk) -> int:
            conn.execute("SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE", ([mid for _sid, mid in chunk],))
            moved: set[tuple[int, int]] = set()
            scores = settle_extra_time(conn, chunk, changed_out=moved)["matches"]
            credited = credit_own_goals(conn, chunk)
            if mids := {mid for _sid, mid in moved} | credited:
                _bump_matches_tx(conn, mids, calculate=mids)
            return scores + len(credited)

        changed += _run_tx_with_retry(conn, _settle, label=f"settle_scores:{start}")
    return changed


def repair_opta_extra_time(conn, *, dry_run: bool = False, chunk_size: int = 500) -> dict:
    """Deduce the scores of every stored Opta match, from the database alone (PN-156). Safe to stop and to run again."""
    from .reconcile import _run_tx_with_retry

    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    total: Counter = Counter(matches_read=0, matches=0, goals=0, goalless=0, shoot_outs=0, unproven=0)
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
