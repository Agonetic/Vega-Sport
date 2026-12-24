"""The score of a shoot-out, from the kicks the base holds (FAILURE_MODES.md section 25)."""

from collections import Counter

AFTER_EXTRA_TIME, AT_ONCE = 115, 106  # the first kick: from this minute, extra time was played; before that one, it was not


def shoot_out_score(kicks) -> tuple[int, int] | None:
    """The score of `kicks`, (home side?, scored?) in order, when they prove that none is missing (PN-190)."""
    taken, scored, over = [0, 0], [0, 0], False
    for i, (home, goal) in enumerate(kicks):
        if over or (i % 2 and home == kicks[i - 1][0]):
            return None  # a kick after the end, or two of one side in a round
        side = 0 if home else 1
        taken[side] += 1
        scored[side] += bool(goal)
        left = [max(5 - n, 0) for n in taken]
        over = (scored[0] > scored[1] + left[1] or scored[1] > scored[0] + left[0]) and (min(taken) < 5 or taken[0] == taken[1])
    return (scored[0], scored[1]) if over else None


def played_extra_time(first_kick: int | None) -> bool | None:
    """Whether the kicks came after extra time (PN-193)."""
    if first_kick is None or AT_ONCE <= first_kick < AFTER_EXTRA_TIME:
        return None
    return first_kick >= AFTER_EXTRA_TIME


# The matches with kicks and no shoot-out score that Opta does not cover alone: extra_time.py settles the others.
_TO_READ = """SELECT m.id, m.home_team_id, m.away_team_id, m.home_score, m.away_score,
     num_nulls(m.home_score_90, m.away_score_90, m.home_score_et, m.away_score_et) = 4
   FROM core.matches m
   WHERE m.season_id = %(sid)s AND (%(mids)s::integer[] IS NULL OR m.id = ANY(%(mids)s)) AND m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
     AND m.home_penalty_score IS NULL AND m.away_penalty_score IS NULL
     AND (%(days)s::integer IS NULL OR m.match_date >= current_date - %(days)s::integer)
     AND (m.source IS DISTINCT FROM 'opta' OR EXISTS (
       SELECT 1 FROM core.provider_ids o WHERE o.entity_type = 'match' AND o.provider = 'pitchapi' AND o.entity_id = m.id))
     AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
     AND EXISTS (SELECT 1 FROM core.shots s WHERE s.season_id = %(sid)s AND s.match_id = m.id AND s.period = 'penalties')
   ORDER BY m.id"""


def _after_90(final, home, away, played, goals):
    """(after 90 minutes, after extra time) of a match whose final score counts extra time, or Nones (PN-195)."""
    unknown = (None, None), (None, None)
    if played is None:
        return unknown
    if not played:
        return final, (None, None)
    sides = [[period for team, _minute, period in goals if team == side] for side in (home, away)]
    if tuple(map(len, sides)) != final or any(period is None and (minute is None or minute > 90) for _team, minute, period in goals):
        return unknown
    return tuple(sum(period != "extra_time" for period in side) for side in sides), final


def _settle(conn, sid: int, rows, dry_run: bool) -> Counter:
    from .ingest import _bump_matches_tx

    found: Counter = Counter(matches=0, unproven=0)
    ids = [row[0] for row in rows]
    kicks, goals = {}, {}
    for mid, *kick in conn.execute(
        """SELECT match_id, team_id, outcome = 'goal', minute FROM core.shots
           WHERE season_id = %s AND match_id = ANY(%s) AND period = 'penalties' ORDER BY match_id, shot_no""", (sid, ids)).fetchall():
        kicks.setdefault(mid, []).append(kick)
    for mid, *goal in conn.execute(
        """SELECT match_id, team_id, minute, period::text FROM core.match_events
           WHERE season_id = %s AND match_id = ANY(%s) AND event_type = 'goal' AND period IS DISTINCT FROM 'penalties'""", (sid, ids)).fetchall():
        goals.setdefault(mid, []).append(goal)
    writes = []
    for mid, home, away, *final, bare in rows:
        taken = kicks.get(mid, [])
        score = shoot_out_score([(team == home, goal) for team, goal, _m in taken]) if all(team in (home, away) for team, _g, _m in taken) else None
        if score is None:
            found["unproven"] += 1
            continue
        minutes = [minute for _t, _g, minute in taken]
        played = played_extra_time(None if None in minutes else min(minutes))
        at_90, after = _after_90(tuple(final), home, away, played, goals.get(mid, [])) if bare else ((None, None), (None, None))
        writes.append((mid, *score, *at_90, *after))
    found["matches"] = len(writes)
    if writes and not dry_run:
        changed = {mid for mid, in conn.execute(
            """UPDATE core.matches m
               SET home_penalty_score = n.hp, away_penalty_score = n.ap,
                   home_score_90 = coalesce(m.home_score_90, n.h90), away_score_90 = coalesce(m.away_score_90, n.a90),
                   home_score_et = coalesce(m.home_score_et, n.het), away_score_et = coalesce(m.away_score_et, n.aet)
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[], %s::smallint[])
                 AS n(id, hp, ap, h90, a90, het, aet)
               WHERE m.id = n.id AND m.season_id = %s AND m.home_penalty_score IS NULL AND m.away_penalty_score IS NULL
               RETURNING m.id""", (*map(list, zip(*writes)), sid)).fetchall()}
        _bump_matches_tx(conn, changed, calculate=changed)
    return found


def settle_shoot_outs(conn, *, recent_days: int | None = None, dry_run: bool = False, chunk_size: int = 500) -> dict[str, int]:
    """Deduce the shoot-out scores the first source leaves out. `recent_days`: leave the older matches to the repair."""
    from .reconcile import _run_tx_with_retry

    total: Counter = Counter(matches=0, unproven=0)
    for (sid,) in conn.execute("SELECT id FROM core.seasons ORDER BY id").fetchall():
        todo = [row[0] for row in conn.execute(_TO_READ, {"sid": sid, "mids": None, "days": recent_days}).fetchall()]
        for start in range(0, len(todo), chunk_size):
            chunk = todo[start:start + chunk_size]

            def _settle_chunk(sid=sid, chunk=chunk) -> Counter:
                if not dry_run:
                    conn.execute("SELECT id FROM core.matches WHERE id = ANY(%s) ORDER BY id FOR NO KEY UPDATE", (chunk,))
                return _settle(conn, sid, conn.execute(_TO_READ, {"sid": sid, "mids": chunk, "days": recent_days}).fetchall(), dry_run)

            total.update(_run_tx_with_retry(conn, _settle_chunk, label=f"settle_shoot_outs:{sid}:{start}"))
    return dict(total)


def repair_shoot_outs(conn, *, dry_run: bool = False) -> dict:
    """The command `--mode repair-shoot-outs`, under the sync's lock (PN-198)."""
    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    try:
        return {"status": "ok", "dry_run": dry_run, **settle_shoot_outs(conn, dry_run=dry_run)}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
