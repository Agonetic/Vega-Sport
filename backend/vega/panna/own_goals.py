"""The own goals of an Opta match (FAILURE_MODES.md section 22).

`opta_events.parquet` calls every goal "goal" and gives it to the scorer's team. The base credits a goal to the side it
counts for (132_match_scoring.sql). The match's own-goal shots, else its players' figures, else its final score say which
goals to turn over; a match they do not settle stays as the file gives it.
"""

from collections import Counter
from typing import NamedTuple


class Evidence(NamedTuple):
    """What the base says of a match's goals: the own-goal shots and the ordinary goal shots, (team, player, minute); by
    player, his own goals and his goals; by team, both totals."""

    shots: tuple | list = ()
    figures: dict = {}
    goal_shots: tuple | list = ()
    scored: dict = {}
    totals: dict = {}

    def side_total(self, team, opponent) -> int:
        """The goals of a side by the players' figures."""
        return self.totals.get(team, (0, 0))[0] + self.totals.get(opponent, (0, 0))[1]


def other_side(team, facts):
    """The opponent of a team of the match; any other value as it is."""
    return facts.away if team == facts.home else facts.home if team == facts.away else team


def _named(rows, goals, shots) -> set[int]:
    """The goals that the own-goal shots name: same team, player and minute, or one minute away when it leaves one goal."""
    named: set[int] = set()
    for team, player, minute in sorted(shots, key=lambda s: s[2] or 0):
        near = [i for i in goals if i not in named and (rows[i].team, rows[i].player) == (team, player)
                and None not in (minute, rows[i].minute) and abs(rows[i].minute - minute) <= 1]
        near = [i for i in near if rows[i].minute == minute] or near
        if len(near) == 1:
            named.add(near[0])
    return named


def _by_figures(rows, goals, figures) -> set[int]:
    """The goals of the players who have own goals, when none of them also scored for his side (PN-149)."""
    own: set[int] = set()
    for player, count in figures.items():
        his = [i for i in goals if rows[i].player == player]
        if len(his) != count:
            return set()
        own.update(his)
    return own


def own_goals(rows, facts, evidence: Evidence) -> tuple[set[int], str | None]:
    """The own goals proven among the events `rows` of a match, and what the answer rests on.

    `rows`: halves.Row, each goal with its scorer's team; `own` marks one already known. The second value: "shots",
    "known", "figures" or "score" with goals; without, "unproven" or "miscounted" (not as many goals as the score),
    None when nothing is wrong.
    """
    if None in facts.final:
        return set(), None
    goals = [i for i, row in enumerate(rows) if row.kind == "goal" and row.period != "penalties"]
    if len(goals) != sum(facts.final) or any(rows[i].team not in (facts.home, facts.away) for i in goals):
        return set(), "miscounted"

    def gives_the_score(own=()):
        return sum((rows[i].team == facts.home) != (i in own) for i in goals) == facts.final[0]

    as_filed = None if gives_the_score() else "unproven"
    for proof, own in (("shots", _named(rows, goals, evidence.shots)), ("known", {i for i in goals if rows[i].own}),
                       ("figures", _by_figures(rows, goals, evidence.figures))):
        if own and gives_the_score(own):
            return own, proof
        if own and proof != "known":  # named, and refused by the score: the evidence contradicts itself
            return set(), as_filed
    if as_filed and 0 in facts.final:  # a side that ended on nil scored none of the goals its players are given
        return {i for i in goals if rows[i].team == (facts.home, facts.away)[facts.final.index(0)]}, "score"
    return set(), as_filed


# Opta's own events of a season, never an attested archive match.
_OPTA_MATCHES = """SELECT m.id FROM core.matches m
   JOIN ops.family_provenance p ON p.match_id = m.id AND p.family = 'events' AND p.provider = 'opta'
   WHERE m.season_id = %s AND m.status = 'finished' AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
   ORDER BY m.id"""

# Of these, the matches whose goals are not each side's, or that a shot, a figure or a goal says to have an own goal.
_TO_READ = """SELECT m.id FROM core.matches m
   CROSS JOIN LATERAL (
     SELECT count(*) FILTER (WHERE e.team_id = m.home_team_id) AS home, count(*) FILTER (WHERE e.team_id = m.away_team_id) AS away,
            count(*) AS goals, coalesce(bool_or(e.is_own_goal), false) AS own
     FROM core.match_events e
     WHERE e.season_id = %(sid)s AND e.match_id = m.id AND e.event_type = 'goal' AND e.period IS DISTINCT FROM 'penalties') g
   WHERE m.id = ANY(%(mids)s)
     AND ((g.home, g.away, g.goals) IS DISTINCT FROM (m.home_score::bigint, m.away_score::bigint, (m.home_score + m.away_score)::bigint)
          OR g.own OR m.id = ANY(ARRAY(
            SELECT s.match_id FROM core.shots s WHERE s.season_id = %(sid)s AND s.match_id = ANY(%(mids)s) AND s.is_own_goal
            UNION ALL
            SELECT f.match_id FROM core.player_match_stats f
            WHERE f.season_id = %(sid)s AND f.match_id = ANY(%(mids)s) AND f.own_goals > 0
            UNION ALL
            SELECT o.match_id FROM ops.opta_goal_figures o
            WHERE o.season_id = %(sid)s AND o.match_id = ANY(%(mids)s) AND o.own_goals > 0)))
   ORDER BY m.id"""


def repair_opta_own_goals(conn, *, dry_run: bool = False, chunk_size: int = 500) -> dict:
    """Credit the own goals of every stored Opta match, from the database alone (PN-147). Safe to stop and to run again."""
    from .halves import facts_of, seat_events
    from .ingest import _bump_matches_tx
    from .reconcile import _run_tx_with_retry

    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    total: Counter = Counter(matches_read=0, matches=0, own_goals=0, by_shots=0, by_figures=0, by_score=0, unproven=0, miscounted=0)
    try:
        for (sid,) in conn.execute("SELECT id FROM core.seasons ORDER BY id").fetchall():
            season = [mid for mid, in conn.execute(_OPTA_MATCHES, (sid,)).fetchall()]
            total["matches_read"] += len(season)
            for start in range(0, len(season), chunk_size):
                chunk = season[start:start + chunk_size]

                def _credit(sid=sid, chunk=chunk) -> Counter:
                    found: Counter = Counter()
                    mids = [mid for mid, in conn.execute(_TO_READ, {"sid": sid, "mids": chunk}).fetchall()]
                    if not mids:
                        return found
                    facts = facts_of(conn, mids, lock=not dry_run)
                    seated = seat_events(conn, sid, mids, facts=facts, appended=False, only_own_goals=True, dry_run=dry_run)
                    changed = {mid: match for mid, match in seated.items() if match.changes}
                    for proof in ("unproven", "miscounted"):
                        found[proof] = sum(match.proof == proof for match in seated.values())
                    for proof in ("shots", "figures", "score"):
                        found[f"by_{proof}"] = sum(match.proof == proof for match in changed.values())
                    found.update(matches=len(changed), own_goals=sum(
                        new.own and not old.own for match in changed.values() for old, new in match.changes if new.kind == "goal"))
                    if changed and not dry_run:
                        _bump_matches_tx(conn, set(changed), calculate=set(changed), players={
                            p for match in changed.values() for old, _new in match.changes for p in (old.player, old.related) if p is not None})
                    return found

                total.update(_run_tx_with_retry(conn, _credit, label=f"repair_opta_own_goals:{sid}:{start}"))
        return {"status": "ok", "dry_run": dry_run, **total}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
