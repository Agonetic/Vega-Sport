"""Entire scorer lists for which the goal feed used 00:00 as a placeholder.

The supplied keys and the order in the match reports are independent of
the arbitrary sort order of the stored zeroes. A missing row, a second
occurrence of one scorer, or a disputed credit rules out this repair.
"""

from datetime import date
import json
from pathlib import Path
from typing import NamedTuple

from . import halves, reviewed_results as results


_PHASES = ("first_half", "second_half", "extra_time")
_SOURCE = Path(__file__).parents[1] / "sources/data/reviewed_untimed_goals.json"


def include(book):
    for sheet in json.loads(_SOURCE.read_text()):
        key, goals, clubs = sheet["match"], sheet["untimed"], sheet["clubs"]
        final, regular, extra, penalties = results._line(sheet["result"])
        date.fromisoformat(sheet["date"])
        if (not key or key in book or not sheet["competition"] or not goals or None in regular
                or len(clubs) != 2 or not all(clubs) or len(set(clubs)) != 2 or final != extra
                or len(set(sheet["sources"])) < 2 or not all(results._reference(url) for url in sheet["sources"])
                or len({actor for _, actor, *_ in goals}) != len(goals)):
            raise ValueError("Incomplete untimed fixture")
        last = 0
        for side, actor, period, kind in goals:
            if (not actor or side not in ("home", "away") or period not in _PHASES
                    or kind not in ("goal", "penalty", "own_goal") or _PHASES.index(period) < last):
                raise ValueError("Invalid untimed goal")
            last = _PHASES.index(period)
        for index, expected in enumerate((sheet["half"], regular, final)):
            counted = [0, 0]
            for side, _, period, kind in goals:
                if _PHASES.index(period) <= index:
                    counted[(side == "away") != (kind == "own_goal")] += 1
            if tuple(counted) != tuple(expected):
                raise ValueError("Scoring order disagrees with the reported score")
        book[key] = sheet | dict(clocks=[], result=(final, regular, extra, penalties))


class Goal(NamedTuple):
    team: int
    player: int
    beneficiary: int
    phase: str
    penalty: bool


def bind(sheet, owners):
    teams = [owners.get(("team", k)) for k in sheet["clubs"]]
    goals = []
    for side, actor, period, kind in sheet["untimed"]:
        goals.append(Goal(teams[side == "away"], owners.get(("player", actor)),
                          teams[(side == "away") != (kind == "own_goal")], period, kind == "penalty"))
    if not all(teams) or len(set(teams)) != 2 or any(not g.player for g in goals):
        return None
    if len({g.player for g in goals}) != len(goals):
        return None
    return tuple(goals)


def agrees(goals, report, home, owners):
    """Compare another provider's goal order, including 90+N before the restart.

    The report can support the sequence without settling a disputed minute.
    Never use a missing cross-provider link to assign a player.
    """
    entries = sorted((a for a in report if a.kind == "goal"),
                     key=lambda a: (_PHASES.index(a.period), a.clock))
    actors = [a.player for a in entries if a.player]
    if (len(entries) != len(goals) or len({(a.period, a.clock) for a in entries}) != len(goals)
            or len(actors) != len(set(actors))):
        return False
    return all((a.period, a.home, a.own) == (g.phase, g.beneficiary == home, g.team != g.beneficiary)
               and owners.get(("player", a.player), g.player) == g.player
               for a, g in zip(entries, goals))


def project(goals, stored, facts, flags):
    """Match and move existing rows only. A complete previously applied list is a no-op."""
    if not goals or len(goals) != len(stored):
        return None
    changes = []
    by_player = {e.player: e for e in stored}
    applied = all(e.minute is None for e in stored)
    for seat, goal in zip(stored, goals, strict=True):
        e = by_player.get(goal.player)
        if (not e or e.kind != "goal" or e.related is not None or e.scorer(facts) != goal.team
                or e.seq not in flags or (flags[e.seq] and not goal.penalty)):
            return None
        new = e._replace(seq=seat.seq, period=goal.phase, minute=None, team=goal.beneficiary,
                         own=goal.team != goal.beneficiary)
        if applied:
            if new != e or bool(flags[e.seq]) != goal.penalty:
                return None
        elif e.minute != 0 or e.period not in (None, "first_half") or e.own:
            return None
        else:
            changes.append((e, new))
    return changes


def ordered(goals, rows):
    """Replay only the verified original signatures, or a complete timed replacement in the same order."""
    scored = [row for row in rows if row[3] == "goal"]
    if len(goals) != len(scored):
        return None
    by_player = {row[6]: row for row in scored}
    untimed = all(row[4] == row[1] == 0 for row in scored)
    out = []
    previous = None
    for goal in goals:
        row = by_player.get(goal.player)
        if (not row or row[2:4] != (goal.team, "goal") or row[7] is not None or row[8] or row[9]):
            return None
        minute, second = row[4], row[1]
        if not untimed:
            if minute is None or (minute, second) == (0, 0):
                return None
            if (goal.phase == "first_half" and minute > 60 or
                    goal.phase == "second_half" and not 45 <= minute <= 105 or
                    goal.phase == "extra_time" and minute < 90):
                return None
            if previous and previous[0] == goal.phase and (minute, second) < previous[1:]:
                return None
            previous = goal.phase, minute, second
        out.append((*row[:2], goal.beneficiary, "goal", None if untimed else minute,
                    goal.phase, goal.player, None, goal.team != goal.beneficiary, goal.penalty, row[10]))
    if len(rows) == len(scored):
        return out
    # A richer file can add independently timed cards and substitutions.
    # Their position must not rely on ordering equal or missing clocks.
    seen = {(r[5], r[4], r[1]) for r in out}
    sides = {g.player: g.team for g in goals}
    for row in rows:
        if row[3] == "goal":
            continue
        phase = halves.clock_half(halves.Row(row[3], row[4], row[1]), extra=True)
        stamp = phase, row[4], row[1]
        if (not phase or not row[2] or not row[6] or (row[4], row[1]) == (0, 0)
                or row[3] == "substitution" and (not row[7] or row[6] == row[7])
                or stamp in seen or untimed and any(g.phase == phase for g in goals)):
            return None
        # A booking follows the player, never the beneficiary of an own goal.
        for player in row[6:8]:
            if player and sides.setdefault(player, row[2]) != row[2]:
                return None
        seen.add(stamp)
        out.append((*row[:5], phase, *row[6:]))
    return sorted(out, key=lambda row: (_PHASES.index(row[5]), row[4], row[1]))


def published(goals, stored):
    """Recognize the full reviewed sequence even after real clocks arrive."""
    events = [e for e in stored if e.kind == "goal"]
    return len(events) == len(goals) and all(
        (e.player, e.team, e.period, bool(e.own)) == (g.player, g.beneficiary, g.phase, g.team != g.beneficiary)
        for g, e in zip(goals, events))
