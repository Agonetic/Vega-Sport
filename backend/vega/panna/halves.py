"""The half of an Opta event or shot (FAILURE_MODES.md section 21).

`opta_events.parquet` and `opta_shot_events.parquet` give a minute and no period. Between 45 and 60 the minute belongs
to either half, and from 91 to 102 to stoppage time or extra time. The raw files (`events_<competition>.parquet`) say
which, in `period_id`; without one, `settle` gives the halves that are certain and leaves the others NULL.
"""

from collections import Counter, defaultdict
from itertools import groupby
from pathlib import Path
from typing import NamedTuple

from .. import match_reports
from . import reviewed_own_goals, shot_boundaries
from . import shot_clock_proof as clocks
from ._repair_lock import repair_lock
from .catalog import normalize_opta_shot_coords, safe_bigint, safe_real, safe_smallint, safe_str
from .own_goals import Evidence, other_side, own_goals
from .shot_evidence import (PERIODS, has_review, recheck_taker, reviewed_fixtures, reviewed_goal_keys,
                            reviewed_goal_period, reviewed_period, shot_outcome, supported_period)
from .shoot_outs import (confirmed_conversions, confirmed_periods, conversion_owners, first_kick_minute,
                        played_extra_time, rebound_periods)

ACTIONS = {13: "shot", 14: "shot", 15: "shot", 16: "goal", 17: "card", 18: "substitution", 19: "substitution"}
EVENTS = {"goal": "goal", "substitution": "substitution", "yellow_card": "card", "second_yellow": "card", "red_card": "card"}
_RANK = {"first_half": 1, "second_half": 2, "extra_time": 3, "penalties": 4}


def event_rank(period: str | None, minute: int | None, late: bool = False) -> float:
    """Where an event stands in its match; an unknown half at its likely place, no minute first (PN-127).

    `late`: in the second period of extra time, whose clock starts again at 105.
    """
    if period is None and minute is not None:
        period = "first_half" if minute <= 46 else "second_half" if minute <= 90 else "extra_time"
    return _RANK.get(period, 0) + (0.5 if late and period == "extra_time" else 0)


class Facts(NamedTuple):
    """What core.matches says of a match, for the halves its files do not give."""

    home: int | None = None
    away: int | None = None
    at_break: tuple = (None, None)
    at_90: tuple = (None, None)
    extra: bool = False
    shoot_out: bool = False
    league: bool = False
    final: tuple = (None, None)  # of a finished match only: the score of an awarded one is a decision (PN-143)
    first_kick: int | None = None  # the minute the stored shoot-out starts (PN-193)
    penalties: tuple = (None, None)


# A score that counts extra time says nothing of the first 90 minutes.
FACTS = """m.home_team_id, m.away_team_id, m.home_score_ht, m.away_score_ht,
  CASE WHEN m.home_score_et IS NULL AND m.away_score_et IS NULL THEN coalesce(m.home_score_90, m.home_score) ELSE m.home_score_90 END,
  CASE WHEN m.home_score_et IS NULL AND m.away_score_et IS NULL THEN coalesce(m.away_score_90, m.away_score) ELSE m.away_score_90 END,
  m.home_score_et IS NOT NULL OR m.away_score_et IS NOT NULL,
  m.home_penalty_score IS NOT NULL OR m.away_penalty_score IS NOT NULL,
  (SELECT co.kind = 'league' FROM core.competition_seasons cs JOIN core.competitions co ON co.id = cs.competition_id
   WHERE cs.id = m.competition_season_id),
  CASE WHEN m.status = 'finished' THEN m.home_score END, CASE WHEN m.status = 'finished' THEN m.away_score END,
  (SELECT CASE WHEN min(s.shot_no) = min(s.shot_no) FILTER (WHERE s.minute IS NOT NULL) THEN min(s.minute) END FROM core.shots s
   WHERE s.season_id = m.season_id AND s.match_id = m.id AND s.period = 'penalties'),
  m.home_penalty_score, m.away_penalty_score"""


def _facts(row) -> Facts:
    home, away, h1, a1, h90, a90, extra, shoot_out, league, h, a, first_kick, hp, ap = row
    return Facts(home, away, (h1, a1), (h90, a90), extra, shoot_out, bool(league), (h, a), first_kick, (hp, ap))


def facts_of(conn, mids, *, lock: bool = False) -> dict[int, Facts]:
    return {mid: _facts(row) for mid, *row in conn.execute(
        f"SELECT m.id, {FACTS} FROM core.matches m WHERE m.id = ANY(%s) ORDER BY m.id {'FOR NO KEY UPDATE OF m' if lock else ''}",
        (sorted(mids),)).fetchall()}


class Row(NamedTuple):
    """An event or a shot to settle. `kind`: an event type or "shot"; `second`: None for a minute-only clock.
    `team`: the scorer's for a goal, as in the file, own goal or not."""

    kind: str
    minute: int | None
    second: int | None = None
    team: int | None = None
    player: int | None = None
    period: str | None = None
    penalty: bool = False
    goal: bool = False
    own: bool = False
    outcome: str | None = None
    x: float | None = None
    y: float | None = None


def went_to_extra_time(minutes, facts: Facts) -> bool | None:
    """Whether the match went to extra time, from its shoot-out, else its last minute; None when nothing tells (PN-135, PN-193)."""
    played = played_extra_time(facts.first_kick)
    if played is not None and not facts.extra:
        return played
    last = max((m for m in minutes if m is not None), default=0)
    level = None in facts.at_90 or facts.at_90[0] == facts.at_90[1]
    if facts.extra or last >= (112 if facts.league else 106 if level else 109):
        return True
    return None if facts.shoot_out or last >= 106 or (level and last >= 98 and not facts.league) else False


def clock_half(row: Row, extra: bool | None = False, minute_only: bool = False) -> str | None:
    """The half the clock alone proves, None when it proves none (PN-123, PN-134, PN-135)."""
    minute = row.minute
    if minute is None:
        return None
    if minute < 45:
        return "first_half"
    change = row.kind == "substitution"
    if change and row.second == 0 and (minute == 45 or (minute == 46 and minute_only)):
        return "second_half"
    if minute < (54 if change else 58):
        return None
    if minute <= 90 or extra is False:
        return "second_half"
    return "extra_time" if extra and minute > 102 else None


def _by_score(rows: list[Row], halves: list, facts: Facts) -> None:
    """Settle in place the goals whose half only one answer of the official scores fits (PN-132)."""
    goals = [i for i, row in enumerate(rows) if row.kind == "goal" and halves[i] != "penalties"]
    if any(rows[i].minute is None or rows[i].team not in (facts.home, facts.away) for i in goals):
        return
    sides = [[i for i in goals if rows[i].team == team] for team in (facts.home, facts.away)]

    def fill(some, missing, before, after, open_):
        waiting = [i for i in some if i in open_ and halves[i] is None]
        if missing == 0 or missing == len(waiting):
            for i in waiting:
                halves[i] = before if missing else after

    if None not in facts.at_break:
        open_ = {i for i in goals if halves[i] is None and rows[i].minute <= 60}
        first = lambda some: sum(halves[i] == "first_half" for i in some)  # noqa: E731
        if None not in facts.at_90 and len(goals) == sum(facts.at_90):
            # The file gives an own goal to the scorer's team: the two sides together come first.
            fill(goals, sum(facts.at_break) - first(goals), "first_half", "second_half", open_)
        if None not in facts.at_90:
            for side, score, total in zip(sides, facts.at_break, facts.at_90):
                if len(side) == total:
                    fill(side, score - first(side), "first_half", "second_half", open_)
        if tuple(map(first, sides)) == facts.at_break:
            fill(goals, 0, None, "second_half", open_)
    if None not in facts.at_90:
        open_ = {i for i in goals if halves[i] is None and rows[i].minute > 90}
        early = sum(rows[i].minute <= 90 or halves[i] == "second_half" for i in goals)
        fill(goals, sum(facts.at_90) - early, "second_half", "extra_time", open_)


def settle(rows: list[Row], facts: Facts, extra: bool | None = None) -> list[str | None]:
    """The periods of all the events of a match: the known ones, then those that are certain without a raw file."""
    halves = [row.period for row in rows]
    if extra is None:
        extra = "extra_time" in halves or went_to_extra_time((r.minute for r in rows if r.period != "penalties"), facts)
    minute_only = all(row.second == 0 for row in rows)
    clock = [clock_half(row, extra, minute_only) for row in rows]
    # The score knows better than a late minute: the few first halves that ran past 58 show in it.
    halves = [known or (None if row.kind == "goal" and 45 <= (row.minute or 0) <= 60 else guess)
              for known, row, guess in zip(halves, rows, clock)]
    _by_score(rows, halves, facts)
    halves = [known or guess for known, guess in zip(halves, clock)]
    _by_score(rows, halves, facts)
    return halves


class Settled(NamedTuple):
    """The events of a match once settled: their halves, the side each counts for, the own goals and their proof."""

    halves: list
    teams: list
    own: set
    proof: str | None


def settle_match(rows: list[Row], facts: Facts, evidence: Evidence, extra: bool | None = None) -> Settled:
    """The own goals of a match, then its halves: the score at the break settles them once the sides are right (PN-145)."""
    own, proof = own_goals(rows, facts, evidence)
    teams = [other_side(row.team, facts) if i in own else row.team for i, row in enumerate(rows)]
    return Settled(settle([row._replace(team=team) for row, team in zip(rows, teams)], facts, extra), teams, own, proof)


def _seat_goals(reviews, mid, rows, facts, evidence, extra):
    """Keep the other sources' rules separate from a complete, verified list of goals."""
    if mid not in reviews:
        return settle_match(rows, facts, evidence, extra)
    review = reviews[mid]
    verified = review.place(rows, evidence) if review else None
    if verified is None:
        return None
    return settle_match(verified, facts, Evidence(), extra)._replace(proof="reviewed_own_goal")


def _kicks(rows: list[Row]) -> set[int]:
    """The kicks of a shoot-out no raw file names: the last run of five penalties or more after 90 (PN-135)."""
    late = sorted((r.minute, r.second or 0, i) for i, r in enumerate(rows)
                  if r.penalty and r.period is None and r.minute is not None and r.minute >= 90)
    run = late[-1:]
    for kick in reversed(late[:-1]):
        if run[0][0] - kick[0] > 3:
            break
        run.insert(0, kick)
    return {i for _m, _s, i in run} if len(run) >= 5 else set()


def _goal_key(team, player, minute):
    return (player, minute) if player is not None else (None, minute, team)


def _remember_goal(goals, team, player, minute, period):
    """Only one goal by this scorer or, for an unnamed scorer, by this side can establish a period."""
    if minute is None or (player is None and team is None) or period == "penalties":
        return
    key = _goal_key(team, player, minute)
    goals[key] = None if key in goals else period


def settle_shots(rows: list[Row], facts: Facts, goals: dict, extra: bool | None = None, last: int | None = None,
                 *, keys=None, raw=None, previous=None, game_goals=None, takers=None, guarded=None,
                 clock_links=None, retained=None, clubs=None) -> list[str | None] | None:
    """The periods of all the shots of a match. `goals` holds its goal periods by scorer, `last` their last minute."""
    clocks = raw.kick_clocks(rows, keys, takers, facts, previous=previous) if raw and keys else {}
    played = (raw.played_goal_clocks(rows, keys, takers, facts, game_goals, clock_links, previous=previous, clubs=clubs)
              if raw and keys and game_goals else {})
    timed = rows
    if (clocks or played) and previous is not None:
        # A previous import may not have stored the seconds. Consult only
        # a matching action, solely to order the decision. Never write a tick.
        timed = []
        for key, row in zip(keys, rows):
            tick = row.second
            if tick is None and row.penalty:
                if key in clocks:
                    tick = clocks[key]
                elif key in played:
                    tick = raw.unlinked_clocks[key].second
                elif raw.shot(key, row) is not None:
                    tick = raw.shots[key][-1]
            timed.append(row._replace(second=tick))
    phases = confirmed_periods(timed, facts, goals, keys, raw, previous=previous, clocks=clocks, played_clocks=played,
                               takers=takers, clubs=clubs, verified_score=game_goals is not None)
    if raw and keys and facts.shoot_out and raw.kick_keys and raw.held_goal_keys():
        if not phases or not raw.agrees_on_decision(timed, keys, takers, played, clubs=clubs, stored=previous is not None):
            # Do not let a heuristic or partial publication move an existing
            # decision after the independent evidence has contradicted it.
            return previous  # None tells a whole-file importer to keep the current publication.
    if phases is None and game_goals and not played:
        phases = confirmed_conversions(rows, facts, game_goals, keys, raw, by_clock=previous is not None,
                                       clocks=clocks, retained=retained)
    # Keep a disputed full publication intact. A partial player correction
    # instead carries its own per-attempt guard, including the empty map
    # when all its actors have just acquired verified local links.
    if phases is None and guarded is None and raw and facts.shoot_out and len(raw.kick_keys) >= 6:
        counts = Counter(keys or ())
        if raw.unlinked_kicks or any(counts[key] != 1 for key in raw.kick_keys):
            return previous
    # A partial player correction cannot decide an unresolved kick from
    # the number of unlinked players or the minute after the clock reset.
    # Keep only an identical prior attempt until the whole decision agrees.
    hold = guarded and (not clocks or phases is None)
    if phases is None:
        phases = dict.fromkeys(_kicks(rows), "penalties")
        if phases:
            phases.update(rebound_periods(rows, goals, keys, raw, previous))
    halves = [phases.get(i, row.period) for i, row in enumerate(rows)]
    if facts.first_kick is None and "penalties" in halves:  # the kicks of a file not stored yet
        first = [row.minute for row, half in zip(rows, halves) if half == "penalties"]
        facts = facts._replace(first_kick=first_kick_minute(first))
    if extra is None:
        minutes = [row.minute for row, half in zip(rows, halves) if half != "penalties"]
        extra = "extra_time" in halves or went_to_extra_time([*minutes, last], facts)
    return [guarded[keys[i]] if hold and keys[i] in guarded else
            half or (goals.get(_goal_key(row.team, row.player, row.minute)) if row.goal else None) or clock_half(row, extra)
            for i, (half, row) in enumerate(zip(halves, rows))]


class RawHalves:
    """The periods of one match's raw shots, goals, cards and substitutions."""

    __slots__ = ("shots", "actions", "actors", "extra", "kick_keys", "unlinked_kicks", "linked_kick_sources",
                 "kick_clubs", "unlinked_clocks", "late_actions")

    def __init__(self, whole: bool = True):
        self.shots: dict[str, tuple | None] = {}
        self.kick_keys: list[str | None] = []
        self.unlinked_kicks: dict[str, tuple] = {}
        self.linked_kick_sources: dict[str, str] = {}
        self.kick_clubs: dict[str, str] = {}
        self.unlinked_clocks: dict[str, clocks.Clock] = {}
        self.actions: dict[tuple, set[int | None]] = defaultdict(set)
        self.late_actions = None
        self.actors: set[tuple] = set()
        self.extra = False if whole else None  # extra time played; unknown when the match has no raw action

    def add(self, type_code, event_id, team, player, minute, period_code, second=None, x=None, y=None, *,
            source_player=None, source_team=None) -> None:
        kind = ACTIONS.get(type_code)
        if kind is None:
            if event_id is not None:
                self.discard(str(event_id))
            return
        if period_code in (3, 4):
            self.extra = True
        if period_code == 5 and kind in ("shot", "goal"):
            # Keep even a missing or repeated key. The shot map alone loses
            # the evidence that a kick is missing from the provider's file.
            self.kick_keys.append(str(event_id) if event_id is not None else None)
            if source_team and event_id is not None:
                self.kick_clubs[str(event_id)] = source_team
        if event_id is not None:
            # Only one raw action can attest a shot. File order must never resolve a collision.
            key = str(event_id)
            # A goal with a reported but unresolved actor is not an anonymous goal.
            unresolved = kind == "goal" and player is None and bool(source_player)
            if key in self.shots:
                self.discard(key)
            elif (period_code == 5 and type_code in (13, 14, 15, 16)
                  and player is None and source_player):
                # This cannot supply a player link or prove a shot on its own.
                self.unlinked_kicks[key] = (team, source_player, minute, second, x, y, type_code)
            elif period_code == 5 and player is not None and source_player:
                self.linked_kick_sources[key] = source_player
            elif (period_code in (1, 2, 3, 4) and type_code in (13, 14, 15, 16)
                  and (team is None or player is None) and minute is not None
                  and (45 <= minute <= 57 or minute >= 90 or player is None and source_player)):
                self.unlinked_clocks[key] = clocks.Clock(
                    team, player, minute, type_code, period_code, x, y, second, source_team, source_player)
            self.shots[key] = (None if key in self.shots or kind not in ("shot", "goal") or unresolved
                               else (team, player, minute, type_code, period_code, x, y, second))
        if kind == "shot" or minute is None:
            return
        # The period sets below lose the second and the link between team
        # and actor. Keep these for checking disputed restart sequences.
        if minute >= 89:
            if self.late_actions is None:
                self.late_actions = []
            self.late_actions.append((type_code, team, player, minute, period_code, second))
        if player is not None:
            self.actors.add((kind, player))
            self.actions[(kind, "player", player, minute)].add(period_code)
        if team is not None:
            self.actions[(kind, "team", team, minute)].add(period_code)

    def discard(self, key):
        self.shots[key] = None
        self.unlinked_kicks.pop(key, None)
        self.linked_kick_sources.pop(key, None)
        self.kick_clubs.pop(key, None)
        self.unlinked_clocks.pop(key, None)

    def matching_kick_clock(self, key, row, taker, *, retain=False, stored=False):
        """A single clock can reject a replay. Only a complete series can prove the phase."""
        linked_only = False
        if key in self.unlinked_kicks:
            team, actor, minute, second, x, y, kind = self.unlinked_kicks[key]
        else:
            # A profile may have appeared since the pair replay was planned.
            # Both links must still describe the selected shot.
            action = self.shots.get(key)
            if not action or action[4] != 5 or action[1] is None or action[1] != row.player:
                return None
            team, _, minute, kind, _, x, y, second = action
            actor = self.linked_kick_sources.get(key, taker)
            # A stored pair may identify the same local player on both
            # rows without either file retaining a provider player key.
            linked_only = stored and actor is None and taker is None
        if ((not actor and not linked_only) or (not retain and taker != actor) or team is None or team != row.team
                or row.goal != (kind == 16) or row.outcome != shot_outcome(False, kind) or row.own or not row.penalty
                or minute is None or minute < 90 or row.minute != minute or second is None
                or not 0 <= second < 60 or row.second not in (None, second)):
            return None
        # A thin event sheet uses two zeroes for a missing location.
        if (x, y) == (0, 0) and (row.x, row.y) == (None, None):
            return second
        mx, my, _, _ = normalize_opta_shot_coords(x, y, None, None)
        if None in (mx, my, row.x, row.y) or abs(mx - row.x) > 0.00011 or abs(my - row.y) > 0.00011:
            return None
        return second

    def kick_clocks(self, rows, keys, takers, facts, *, previous=None):
        """Only for verifying the whole decision. Never fill a local actor."""
        if (not self.unlinked_kicks or not takers or not facts.shoot_out or None in facts.penalties
                or facts.penalties[0] == facts.penalties[1] or len(rows) != len(keys)
                or len(set(keys)) != len(keys) or len(self.kick_keys) != len(set(self.kick_keys))):
            return {}
        clocks = {}
        for i, (key, row) in enumerate(zip(keys, rows)):
            if key not in self.unlinked_kicks:
                continue
            # A legacy, entirely unlinked shot may keep a confirmed period,
            # never acquire one from the sole unresolved action. A conflicting
            # key is not missing evidence. The entire series must still agree.
            retain = (previous is not None and previous[i] == "penalties" and row.player is None
                      and key in takers and takers[key] is None)
            second = self.matching_kick_clock(key, row, takers.get(key), retain=retain)
            if second is None:
                return {}
            clocks[key] = second
        return clocks if clocks.keys() == self.unlinked_kicks.keys() else {}

    def played_goal_clocks(self, rows, keys, takers, facts, events, links, *, previous=None, clubs=None):
        """Recognize an already credited late goal, without resolving the raw action's player."""
        if (not self.unlinked_clocks or not self.kick_keys or not facts.shoot_out or not links or not takers
                or len(rows) != len(keys) or len(set(keys)) != len(keys)):
            return {}
        found = {}
        for i, (key, row) in enumerate(zip(keys, rows)):
            c = self.unlinked_clocks.get(key)
            if (not c or c.kind != 16 or c.player is not None or not c.actor or c.actor != takers.get(key)
                    or c.team is None or c.team != row.team or row.own or row.minute is None or row.minute < 90
                    or row.period not in ("second_half", "extra_time") or row.period == "extra_time" and not facts.extra
                    or None in (row.x, row.y) or previous is not None and previous[i] != row.period):
                continue
            player = links.get(("player", c.actor))
            if player is None or row.player not in (None, player):
                continue
            credits = [(phase, team) for p, minute, phase, team, own in events
                       if not own and (p, minute) == (player, row.minute)]
            if credits != [(row.period, row.team)]:
                continue
            phase = clocks.clock_period(c, row, links, (facts.home, facts.away), actor=c.actor,
                                        club=clubs[i] if clubs else None,
                                        previous=previous[i] if previous is not None else None)
            if phase == row.period:
                found[key] = phase
        return found

    def held_goal_keys(self):
        return {key for key, c in self.unlinked_clocks.items()
                if c.kind == 16 and c.player is None and c.actor and c.minute >= 90}

    def agrees_on_decision(self, rows, keys, takers, played, *, clubs=None, stored=False):
        """A missing in-play credit or a conflict on any kick invalidates the entire proof."""
        if self.held_goal_keys() != set(played):
            return False
        for i, (key, row) in enumerate(zip(keys, rows)):
            if key not in self.kick_keys:
                continue
            if key in self.kick_clubs and clubs and clubs[i] != self.kick_clubs[key]:
                return False
            if not played:
                continue
            if stored and key not in self.unlinked_kicks:
                if self.shot(key, row) != "penalties":
                    return False
            elif (row.second is None or not takers
                  or self.matching_kick_clock(key, row, takers.get(key)) != row.second):
                return False
        return True

    def event(self, event_type, team, player, related, minute, counts) -> int | None:
        """The period code of an event, None when the raw file does not settle it (PN-125)."""
        kind = EVENTS.get(event_type)
        if kind is None or minute is None:
            return None
        actor = next((p for p in (player, related) if p is not None and (kind, p) in self.actors), None)
        who = ("team", team) if actor is None else ("player", actor)
        for at in (minute, minute - 1):  # some feeds print the minute being played, one above the clock
            codes = self.actions.get((kind, *who, at))
            if codes:
                # A team clock must identify just one candidate under either minute convention.
                if actor is None and counts[kind, team, at] + counts[kind, team, at + 1] > 1:
                    return None
                return next(iter(codes)) if len(codes) == 1 else None
        return None

    def unlinked_clock(self, key, row):
        if key in self.unlinked_clocks:
            c = self.unlinked_clocks[key]
            # Other minutes are only used to verify an existing credit on
            # a less precise reissue. They cannot establish a new period.
            return c if 45 <= c.minute <= 57 or c.minute >= 90 else None
        # A later hold may affect only the shot file. The stored action still
        # knows the side and player, but has no external keys to look up.
        if row.team is None and (action := self.shots.get(key)):
            if action[4] in (1, 2, 3, 4) and action[0] and action[1]:
                return clocks.Clock(*action, None, None)
        return None

    def shot(self, key, row: Row) -> str | None:
        action = self.shots.get(key)
        if action is None:
            return None
        return supported_period(action, row.team, row.player, row.minute, row.outcome, row.x, row.y, row.second)


def read_raw_halves(path: Path, match_map: dict, team_map: dict, player_map: dict) -> dict[tuple[int, int], RawHalves]:
    """{(season, match): RawHalves} of a raw file, including the shot evidence available in it."""
    import pyarrow as pa
    import pyarrow.dataset as ds

    columns = ["match_id", "event_id", "type_id", "period_id", "minute", "team_id", "player_id"]
    data = ds.dataset(path, format="parquet")
    optional = ["second", "x", "y"]
    out: dict[tuple[int, int], RawHalves] = defaultdict(RawHalves)
    # A pass reusing a reviewed event id must be seen even in an otherwise empty file.
    event_type = data.schema.field("event_id").type
    identifier = str if pa.types.is_string(event_type) or pa.types.is_large_string(event_type) else int
    relevant = ds.field("type_id").isin(list(ACTIONS)) | ds.field("event_id").isin(list(map(identifier, shot_boundaries.catalog())))
    for batch in data.to_batches(columns=columns + [c for c in optional if c in data.schema.names], filter=relevant):
        values = batch.to_pydict()
        for col in optional:
            if col not in values:
                values[col] = [None] * batch.num_rows
        for match, event, kind, period, minute, team, player, second, x, y in zip(*(values[c] for c in columns + optional)):
            target = match_map.get(safe_str(match))
            if target is None:
                continue
            mid, sid = target
            out[(sid, mid)].add(
                safe_smallint(kind, strict_exact=True), safe_bigint(event, strict_exact=True), team_map.get(safe_str(team)),
                player_map.get(safe_str(player)), safe_smallint(minute, strict_exact=True), safe_smallint(period, strict_exact=True),
                safe_smallint(second, strict_exact=True), safe_real(x), safe_real(y), source_player=safe_str(player),
                source_team=safe_str(team))
    # Avoid keeping a season of passes in memory. Probe the two key columns only
    # for possible collisions with an attempt from the first pass.
    keys = {identifier(k) for raw in out.values() for k, action in raw.shots.items()
            if action is not None or k in raw.unlinked_kicks or k in raw.unlinked_clocks}
    if keys:
        others = ~ds.field("type_id").isin(list(ACTIONS)) & ds.field("event_id").isin(list(keys))
        for batch in data.to_batches(columns=["match_id", "event_id"], filter=others):
            for match, event in zip(*batch.to_pydict().values()):
                target = match_map.get(safe_str(match))
                if target and (raw := out.get((target[1], target[0]))) is not None:
                    raw.discard(str(safe_bigint(event, strict_exact=True)))
    shot_boundaries.check_file(data, match_map, out)
    return out


def _by_season(pairs) -> dict[int, list[int]]:
    out: dict[int, set[int]] = defaultdict(set)
    for sid, mid in pairs:
        out[int(sid)].add(int(mid))
    return {sid: sorted(mids) for sid, mids in sorted(out.items())}


def _without_raw(conn, pairs) -> set[int]:
    """The matches of `pairs` with no row in core.match_actions (one index probe each)."""
    from .ingest import _mark_present_in_partitioned_table

    present: dict[int, bool] = {}
    _mark_present_in_partitioned_table(conn, "match_actions", {s: set(m) for s, m in _by_season(pairs).items()}, present)
    return {mid for mid, found in present.items() if not found}


def _own_goal_evidence(conn, sid: int, mids) -> dict[int, Evidence]:
    """What the stored shots and player figures say of the goals of each match."""
    out: dict[int, Evidence] = defaultdict(lambda: Evidence([], {}, [], {}, {}, Counter(), Counter()))
    # A goal shot the file does not mark is stored as no own goal, known or not; an own goal never has an xG (PN-157).
    for mid, own, measured, unresolved, *shot in conn.execute(
        """SELECT match_id, is_own_goal IS TRUE, xg IS NOT NULL,
                  player_id IS NULL AND (reported_player_key IS NOT NULL OR reported_player_name IS NOT NULL),
                  team_id, player_id, minute FROM core.shots
           WHERE season_id = %s AND match_id = ANY(%s) AND period IS DISTINCT FROM 'penalties'
             AND (is_own_goal OR outcome = 'goal')""",
        (sid, list(mids))).fetchall():
        out[mid].goal_counts[shot[0], shot[2]] += 1
        out[mid].shot_sides[shot[0], own] += 1
        # A player whose key we cannot resolve is not an anonymous scorer.
        if not unresolved and (own or measured):
            (out[mid].shots if own else out[mid].goal_shots).append(tuple(shot))
    # The first table says all that the file says of its matches (PN-158); the second can keep a row under a wrong player (PN-197).
    for mid, player, team, goals, own in conn.execute(
        """SELECT match_id, player_id, team_id, goals, own_goals FROM ops.opta_goal_figures
           WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s)
           UNION ALL
           SELECT s.match_id, s.player_id, s.team_id, coalesce(s.goals, 0), coalesce(s.own_goals, 0) FROM core.player_match_stats s
           WHERE s.season_id = %(sid)s AND s.match_id = ANY(%(mids)s) AND (s.goals > 0 OR s.own_goals > 0)
             AND NOT EXISTS (SELECT 1 FROM ops.opta_goal_figures f WHERE f.season_id = %(sid)s AND f.match_id = s.match_id)""",
        {"sid": sid, "mids": list(mids)}).fetchall():
        evidence = out[mid]
        if own:
            evidence.figures[player] = own
        evidence.scored[player] = goals
        if team is not None:
            before = evidence.totals.get(team, (0, 0))
            evidence.totals[team] = (before[0] + goals, before[1] + own)
    return out


def _last_shots(conn, sid: int, mids) -> dict[int, int]:
    """The minute of the last shot of each match, the shoot-out left out: extra time shows in it (PN-135)."""
    return dict(conn.execute(
        """SELECT match_id, max(minute) FROM core.shots
           WHERE season_id = %s AND match_id = ANY(%s) AND period IS DISTINCT FROM 'penalties' AND minute IS NOT NULL
           GROUP BY match_id""", (sid, list(mids))).fetchall())


def _late_candidates(conn, sid, mids, facts, reports, *, raw=None):
    """A raw file may contain only period markers. Keep direct clocks and explicit added time."""
    selected = [m for m in mids if facts[m].extra and None not in facts[m].at_90 and None not in facts[m].final]
    if not selected:
        return {}
    possible = defaultdict(set)
    blocked = defaultdict(set)
    for mid, kind, minute, team, player, related, added, reported, duration, kicks in conn.execute(
        """SELECT e.match_id,e.event_type::text,e.minute,e.team_id,e.player_id,e.related_player_id,e.minute_added,
                  p.match_id IS NOT NULL,p.minutes,p.shoot_out
           FROM core.match_events e
           LEFT JOIN ops.match_reports p ON p.season_id=e.season_id AND p.match_id=e.match_id
           WHERE e.season_id=%(sid)s AND e.match_id=ANY(%(mids)s) AND e.period='second_half' AND e.minute>=90
             AND (e.event_type<>'goal' OR NOT EXISTS (
               SELECT 1 FROM core.shots s
               WHERE s.season_id=%(sid)s AND s.match_id=e.match_id AND s.outcome='goal'
                 AND s.minute BETWEEN e.minute-1 AND e.minute+1 AND s.period<>'extra_time'
                 AND (s.team_id=e.team_id OR s.player_id=e.player_id)))""",
        {"sid": sid, "mids": selected}).fetchall():
        if kind not in EVENTS or team not in (facts[mid].home, facts[mid].away):
            continue
        if reported:
            if (duration != 120 or kicks != facts[mid].shoot_out or mid not in reports
                    or not match_reports.confirms_extra_time(reports[mid], facts[mid])):
                continue
        elif kind != "goal" or minute <= 90:
            continue
        key = (kind, minute, team, player)
        if added:
            blocked[mid].add(key)
        else:
            possible[mid].add((key, related))
    if not possible:
        return {}
    native = _stored_actions(conn, sid, sorted(possible)) if raw is None else raw
    for mid, entries in possible.items():
        actions = native[sid, mid].actions
        for key, related in entries:
            kind, minute, team, player = key
            # A change has both an outgoing and an incoming player. A split or ambiguous
            # raw clock must not be treated as an absent one.
            actors = (("team", team), ("player", player), ("player", related))
            if any(code not in (3, 4) for by, who in actors if who is not None
                   for at in (minute - 1, minute, minute + 1)
                   for code in actions.get((EVENTS[kind], by, who, at), ())):
                blocked[mid].add(key)
    return {mid: {key for key, _ in entries} - blocked[mid] for mid, entries in possible.items()}


def _all_regulation_goals(rows, facts, late):
    """Only a complete goal list can prove that every later goal was in extra time."""
    goals = [r for r in rows if r.kind == "goal" and r.period != "penalties"]
    # A clock of 90 can be the restart. A conflicting late clock vetoes the whole split.
    if any(r.minute is None or r.minute == 90 or r.team not in (facts.home, facts.away) or r.own
           or (r.minute < 90 and r.period == "extra_time")
           or (r.minute > 90 and r.period != "extra_time" and (r.kind, r.minute, r.team, r.player) not in late)
           for r in goals):
        return False
    teams = facts.home, facts.away
    return (tuple(sum(r.team == t for r in goals) for t in teams) == facts.final
            and tuple(sum(r.team == t and r.minute < 90 for r in goals) for t in teams) == facts.at_90)


def _with_report(rows: list[Row], report, facts: Facts, *, over=(), late=(), confirmed=False) -> list[Row]:
    """The rows with what the match report of a second source gives (section 24): the halves of the unknown ones and of those
    `over` names, and the own goals."""
    own = match_reports.own_goals(rows, report, facts)
    periods = match_reports.halves(rows, report, facts)
    by_score = late and confirmed and not report and _all_regulation_goals(rows, facts, late)
    result = []
    for i, (row, half) in enumerate(zip(rows, periods)):
        period = half if half and (row.period is None or i in over) else row.period
        if (row.period == "second_half" and (row.kind, row.minute, row.team, row.player) in late
                and (half == "extra_time" or by_score and row.kind == "goal")):
            period = "extra_time"
        result.append(row._replace(period=period, own=row.own or i in own))
    return result


class KeptHalves:
    """The periods stored for matches about to be rewritten from the consolidated files, which have none (PN-126).

    Read it before the delete. A match without raw actions keeps nothing: its stored halves are deduced again.
    """

    def __init__(self, conn, pairs, table: str, *, incoming_shots=None, incoming_goals=None, incoming_sources=None):
        bare = _without_raw(conn, pairs)
        self.known: dict[tuple, list] = defaultdict(list)
        self.raw_shots: dict[int, RawHalves] = {}
        self.clock_links = {}
        self.boundaries = {}
        self.reviewed = {}
        self.fixed_duration = set()
        self.goals: dict[int, dict] = defaultdict(dict)
        self.game_goals: dict[int, list] = defaultdict(list)
        self.last: dict[int, int] = {}
        self.extra: dict[int, list[tuple]] = defaultdict(list)
        self.evidence: dict[int, Evidence] = {}
        self.reports: dict[int, list] = {}
        self.clocks = {}
        self.late: dict[int, set] = {}
        self.facts = facts_of(conn, {m for _s, m in pairs})
        self.own_reviews = (reviewed_own_goals.load(conn, self.facts, self.facts, incoming=incoming_goals)
                            if incoming_goals is not None else {})
        self.attested: set[int] = set()  # matches of the archive that the order of a file says nothing of (settle_shots_by_order)
        for sid, mids in _by_season(pairs).items():
            stored = [m for m in mids if m not in bare]
            if table == "shots":
                self.attested.update(mid for mid, in conn.execute(
                    "SELECT match_id FROM core.archive_match_attestations WHERE match_id = ANY(%s)", (mids,)))
                self.reviewed.update(reviewed_fixtures(conn, set(mids) - self.attested, incoming_shots))
                # The action publication might now be missing altogether. Only
                # a reviewed key can carry its unchanged, already published half.
                prior = stored + [m for m in mids if m in bare and m not in self.attested and any(
                    key in shot_boundaries.catalog() for key, _ in (incoming_shots or {}).get(m, ()))]
                for mid, key, *shot in conn.execute(
                    """SELECT match_id, provider_shot_key, team_id, player_id, minute, outcome::text, period::text, second, x, y
                       FROM core.shots WHERE season_id = %s AND match_id = ANY(%s)""",
                    (sid, prior)).fetchall():
                    if mid not in bare or key in shot_boundaries.catalog():
                        self.known[(mid, key)].append(shot)
                # The consolidated file can arrive after raw actions, including after a
                # match merge. Unchanged action files are skipped on the next import.
                # A later action replay may have corrected the only evidence for an ambiguous minute.
                missing = [mid for mid in stored if mid not in self.attested and (
                    incoming_shots is None or mid in self.reviewed or any(key is not None and (
                        self._stored_shot(mid, key, row) is None
                        or row.minute is not None and (45 <= row.minute <= 57 or row.minute > 90))
                        for key, row in incoming_shots.get(mid, ())))]
                if missing:
                    keys = {key for mid in missing for key, _ in (incoming_shots or {}).get(mid, ())}
                    wanted = set(missing)
                    keys.update(key for mid, key in self.known if mid in wanted)
                    for (_, mid), raw in _stored_actions(conn, sid, missing, keys).items():
                        self.raw_shots[mid] = raw
                    self.boundaries.update(shot_boundaries.load(conn, sid, (
                        (mid, key) for mid in missing if mid in self.raw_shots for key in self.raw_shots[mid].shots
                        if key in shot_boundaries.catalog())))
                held_clubs = set()
                if incoming_sources and incoming_shots:
                    for m in missing:
                        sources = incoming_sources.get(m)
                        if sources and m in self.raw_shots:
                            held_clubs.update(sources[k][0] for k, row in incoming_shots.get(m, ())
                                              if row.team is None and k in sources and sources[k][0])
                unresolved = (c for m in missing if m in self.raw_shots for c in self.raw_shots[m].unlinked_clocks.values())
                self.clock_links.update(clocks.bindings(conn, unresolved, clubs=held_clubs))
                independent = conversion_owners(conn, {m for m in missing if m in self.raw_shots
                                                      and self.raw_shots[m].kick_keys and self.facts[m].shoot_out})
                for mid in independent:
                    self.game_goals.setdefault(mid, [])  # also keep a verified 0-0
                for mid, kind, minute, player, period, team, own in conn.execute(
                    """SELECT match_id, event_type::text, minute, player_id, period::text, team_id, is_own_goal
                       FROM core.match_events
                       WHERE season_id = %s AND match_id = ANY(%s) AND minute IS NOT NULL AND period IS DISTINCT FROM 'penalties'""",
                    (sid, mids)).fetchall():
                    self.last[mid] = max(minute, self.last.get(mid, 0))
                    if kind == "goal":
                        scorer = other_side(team, self.facts[mid]) if own and team is not None else team
                        _remember_goal(self.goals[mid], scorer, player, minute, period)
                        if mid in independent:
                            self.game_goals[mid].append((player, minute, period, team, own))
                continue
            self.evidence.update(_own_goal_evidence(conn, sid, mids))
            from . import reviewed_clocks
            self.clocks.update(reviewed_clocks.published(conn, sid, mids, self.facts))
            self.reports.update(match_reports.load(conn, sid, mids))
            self.late.update(_late_candidates(conn, sid, stored, self.facts, self.reports))
            # Losing a file does not erase the confirmed restart or an explicit added minute.
            prior = stored + [m for m in mids if m in bare and self.facts[m].extra]
            for mid, seq, kind, minute, player, period, added in conn.execute(
                """SELECT match_id, seq, event_type::text, minute, player_id, period::text, minute_added
                   FROM core.match_events WHERE season_id = %s AND match_id = ANY(%s) ORDER BY match_id, seq""", (sid, prior)).fetchall():
                if mid in bare and ((minute or 0) < 90 or not (period == "extra_time" or added and period == "second_half")):
                    continue
                self.known[(mid, kind, minute, player)].append(period)
                if mid not in bare:
                    self.known[(mid, kind, minute)].append(period)
                if period == "extra_time" and minute is not None:
                    self.extra[mid].append((seq, (kind, minute, player)))
            self.last.update(_last_shots(conn, sid, mids))

    def _stored(self, *key) -> str | None:
        periods = set(self.known.get(key, ()))
        return periods.pop() if len(periods) == 1 else None

    def _extra(self, mid, rows) -> bool | None:
        if mid in self.fixed_duration:
            return self.facts[mid].extra
        periods = [row.period for row in rows]
        return True if "extra_time" in periods else went_to_extra_time(
            [self.last.get(mid), *(row.minute for row in rows if row.period != "penalties")], self.facts.get(mid, Facts()))

    def event(self, mid, kind, minute, second, player) -> str | None:
        """The half of one event rewritten among the stored ones; `seat_events` then settles the goals."""
        # A partial rewrite can leave another player's event at this minute in place.
        return (self._stored(mid, kind, minute, player)
                or clock_half(Row(kind, minute, second), self._extra(mid, [Row(kind, minute)])))

    def events(self, mid, rows: list[Row], *, partners=None) -> list[tuple] | None:
        """The half, the side credited and whether it is an own goal, for all the events of a match rewritten whole."""
        there = Counter((row.kind, row.minute) for row in rows)
        rows = [row._replace(period=self._stored(mid, row.kind, row.minute, row.player) or (
            # The player of an event may have changed; another event at the same minute is not his.
            self._stored(mid, row.kind, row.minute)
            if (mid, row.kind, row.minute, row.player) not in self.known
            and len(self.known.get((mid, row.kind, row.minute), ())) == there[(row.kind, row.minute)] else None))
                for row in rows]
        facts = self.facts.get(mid, Facts())
        flagged = any(row.own for row in rows)
        rows = _with_report(rows, self.reports.get(mid), facts, late=self.late.get(mid, ()), confirmed=mid in self.fixed_duration)
        if mid in self.clocks:
            from . import reviewed_clocks
            rows = reviewed_clocks.place(self.clocks[mid], rows, partners if partners is not None else [None] * len(rows))
            if rows is None:
                return None
        extra = self._extra(mid, rows)
        if flagged and mid not in self.own_reviews:  # a file that flags its own goals is believed as it is
            return [(half, row.team, row.own) for half, row in zip(settle(rows, facts, extra), rows)]
        settled = _seat_goals(self.own_reviews, mid, rows, facts, self.evidence.get(mid, Evidence()), extra)
        if settled is None:
            return None
        halves, teams, own, _proof = settled
        return [(half, team, i in own) for i, (half, team) in enumerate(zip(halves, teams))]

    def rank(self, mid, kind, minute, player, period) -> float:
        """Where an event rewritten from the consolidated files stands in its match. The two periods of extra time have
        one name and share the minutes from 105: its events keep their stored order, a new one follows its minute."""
        place = event_rank(period, minute)
        if period == "extra_time":
            stored = self.extra.get(mid, ())
            place += next((seq for seq, key in stored if key == (kind, minute, player)),
                          max((seq for seq, key in stored if key[1] <= minute), default=0)) / 100_000
        return place

    def _stored_shot(self, mid, key, row) -> str | None:
        seen = self.known.get((mid, key), ())
        if key is None or len(seen) != 1:
            return None
        team, player, minute, outcome, period, second, x, y = seen[0]
        if ((team, player, minute, outcome, second) == (row.team, row.player, row.minute, row.outcome, row.second)
                and all(a == b or (a is not None and b is not None and abs(a - b) <= 0.00011)
                        for a, b in ((x, row.x), (y, row.y)))):
            return period
        return None

    def rejects_joined_shot(self, row, old) -> bool:
        """Missing evidence can be supplied by the other feed. Conflicts cannot."""
        mid, key = row["match_id"], row.get("provider_shot_key")
        raw = self.raw_shots.get(mid)
        if raw is not None and key in raw.shots:
            action = raw.shots[key]
            if action is None:  # reused ID or a non-shot event
                return True
            team, player, minute, kind, code, _, _, second = action
            tick = row.get("second") if row.get("second") is not None else old.get("second")
            facts = ((team, row.get("team_id")), (player, row.get("player_id")), (minute, row.get("minute")),
                     (second, tick), (shot_outcome(False, kind), row.get("outcome")),
                     (PERIODS.get(code), old.get("period")))
            return any(a is not None and b is not None and a != b for a, b in facts)
        return row.get("period") is None and mid in self.reviewed and has_review(self.reviewed[mid][0], key)

    def _shot_period(self, mid, key, row, source=None) -> str | None:
        raw = self.raw_shots.get(mid)
        if key in shot_boundaries.catalog():
            if raw is not None and key in raw.shots:
                return shot_boundaries.period(key, self.boundaries.get((mid, key)), row, raw=raw, source=source)
            if not shot_boundaries.same_attempt(key, row, source=source):
                return None
            # A partial action publication may omit the shot. Preserve its verified
            # half even if the consolidated file adds a previously missing second.
            previous = self._stored_shot(mid, key, row)
            if previous is None and source:
                previous = self._stored_shot(mid, key, row._replace(second=None))
            return previous if previous == PERIODS[shot_boundaries.catalog()[key][2]["phase"]] else None
        if row.goal and mid in self.reviewed:
            phase = reviewed_goal_period(self.reviewed[mid], key, row, raw)
            if phase:
                return phase
        if raw is not None and key in raw.shots:
            if mid in self.facts and (clock := raw.unlinked_clock(key, row)):
                facts = self.facts[mid]
                club, actor = source[:2] if source else (None, None)
                return clocks.clock_period(clock, row, self.clock_links, (facts.home, facts.away),
                                           club=club, actor=actor, previous=self._stored_shot(mid, key, row))
            return raw.shot(key, row)
        if mid in self.reviewed and has_review(self.reviewed[mid][0], key):
            return reviewed_period(self.reviewed[mid], key, row.team, row.player, row.minute, row.outcome,
                                   row.x, row.y, row.second)
        old = self._stored_shot(mid, key, row)
        if row.goal and row.player is None and old in ("first_half", "second_half") and 45 <= (row.minute or 0) <= 57:
            return self.goals[mid].get(_goal_key(row.team, row.player, row.minute)) or old
        return old

    def replay_second(self, mid, key, row, taker, club=None):
        """Check the clock of the very same stored attempt. Never publish borrowed seconds."""
        raw = self.raw_shots.get(mid)
        if row.second is not None or not raw or not taker or mid not in self.facts or row.minute is None:
            return None
        if key in raw.kick_keys:
            if club and key in raw.kick_clubs and raw.kick_clubs[key] != club:
                return None
            tick = raw.matching_kick_clock(key, row, taker)
            phase = "penalties"
        elif (c := raw.unlinked_clocks.get(key)) and c.actor == taker:
            facts = self.facts[mid]
            tick = c.second
            phase = clocks.clock_period(c, row._replace(second=tick), self.clock_links,
                                        (facts.home, facts.away), actor=taker, club=club)
        elif row.penalty and (action := raw.shots.get(key)) and row.player is not None:
            tick = action[-1]
            phase = raw.shot(key, row)
        else:
            return None
        if tick is None or not 0 <= tick < 60 or not phase:
            return None
        if (self._stored_shot(mid, key, row) == phase
                or self._stored_shot(mid, key, row._replace(second=tick)) == phase):
            return tick
        return None

    def _confirmed_kick(self, mid, key, row, raw):
        """A reissued conversion may add or omit its second. Reject two different clocks."""
        if key in raw.unlinked_kicks:
            tick = raw.unlinked_kicks[key][3]
        elif action := raw.shots.get(key):
            tick = action[-1]
        else:
            return False
        return (tick is not None and row.second in (None, tick) and
                any(self._stored_shot(mid, key, row._replace(second=v)) == "penalties" for v in (None, tick)))

    def shots(self, mid, rows, *, takers=None, sources=None, guarded=None, whole_file=False) -> list[str | None] | None:
        """Time the shots together. A contradicted whole file cannot replace the published list."""
        keys = Counter(key for key, _ in rows)
        raw = self.raw_shots.get(mid)
        extra = self.facts[mid].extra if mid in self.fixed_duration else (True if raw and raw.extra else None)
        taken, retained = [], set()
        clubs = None
        if raw and raw.kick_keys and (raw.held_goal_keys() or raw.kick_clubs):
            takers = dict(takers or {})
            clubs = []
            for key, _ in rows:
                source = sources.get(key) if sources else None
                clubs.append(source[0] if source else None)
                if source and source[1]:
                    takers.setdefault(key, source[1])
        for key, row in rows:
            source = sources.get(key) if sources else None
            phase = None
            if keys[key] == 1:
                if raw and raw.kick_keys and row.second is None and takers:
                    tick = self.replay_second(mid, key, row, takers.get(key), source[0] if source else None)
                    if tick is not None:
                        row = row._replace(second=tick)
                if raw and key in raw.kick_keys and self._confirmed_kick(mid, key, row, raw):
                    retained.add(key)
                phase = self._shot_period(mid, key, row, source)
            taken.append(row._replace(period=phase))
        phases = settle_shots(taken, self.facts.get(mid, Facts()),
                              self.goals.get(mid, {}), extra=extra, last=self.last.get(mid),
                              keys=[key for key, _ in rows], raw=raw, game_goals=self.game_goals.get(mid),
                              takers=takers, guarded=guarded, clock_links=self.clock_links, retained=retained, clubs=clubs)
        if phases is not None or whole_file:
            return phases
        # A partial identity repair only needs the prior phases of its
        # own rows. A single missing second is not a contradictory tick.
        prior = []
        for key, row in rows:
            known = self.known.get((mid, key), ())
            phase = None
            if keys[key] == 1 and len(known) == 1:
                tick = known[0][5]
                if row.second is None or tick in (None, row.second):
                    phase = self._stored_shot(mid, key, row._replace(second=tick))
            prior.append(phase)
        return prior


class Event(NamedTuple):
    """An event as stored: `team` is the side credited (132_match_scoring.sql)."""

    seq: int
    kind: str
    team: int | None
    player: int | None
    related: int | None
    minute: int | None
    period: str | None
    own: bool | None

    def scorer(self, facts: Facts) -> int | None:
        """The team as the files give it: the scorer's own, for an own goal."""
        return other_side(self.team, facts) if self.own else self.team


class Match(NamedTuple):
    """A match seated again: [(stored event, new event)] of the rows that change, and what its own goals rest on."""

    changes: list
    proof: str | None


def _events(conn, sid, mids, *, added_time=None) -> dict[int, list[Event]]:
    """The events of the matches of `mids` whose events are Opta's."""
    out: dict[int, list[Event]] = defaultdict(list)
    for mid, added, *row in conn.execute(
        """SELECT e.match_id, e.minute_added, e.seq, e.event_type::text, e.team_id, e.player_id, e.related_player_id,
                  e.minute, e.period::text, e.is_own_goal
           FROM core.match_events e
           JOIN ops.family_provenance p ON p.match_id = e.match_id AND p.family = 'events' AND p.provider = 'opta'
           WHERE e.season_id = %s AND e.match_id = ANY(%s)
           ORDER BY e.match_id, e.seq""", (sid, list(mids))).fetchall():
        event = Event(*row)
        out[mid].append(event)
        if added and added_time is not None:
            added_time.add((mid, event.seq))
    return out


def _confirms_order(raw, event, team, code):
    """Both the side and the actual participants must support a new order across the restart."""
    if not raw or code not in (3, 4) or event.player is None or team is None:
        return False
    if event.kind == "substitution":
        if event.related in (None, event.player):
            return False
        expected = {event.player: 18, event.related: 19}
    else:
        expected = {event.player: 16 if event.kind == "goal" else 17}
    matches = [(who, side, period, kind) for kind, side, who, m, period, _ in raw.late_actions or ()
               if ACTIONS[kind] == EVENTS.get(event.kind) and who in expected and m in (event.minute, event.minute - 1)]
    return Counter(matches) == Counter((actor, team, code, kind) for actor, kind in expected.items())


def _restart_order(late, events, seats, inserted, place, raw, codes, facts):
    """Keep 105+3 before 106 unless fresh actions prove which events crossed the restart."""
    def direct(i):
        return bool(codes) and _confirms_order(raw, events[i], events[i].scorer(facts), codes[i])

    def sequence(i):
        return seats.get(events[i].seq, events[i].seq)

    # An unconfirmed event is a boundary even if a swap would leave its own index unchanged.
    new = {i for i in late if events[i].seq in inserted and events[i].seq not in seats}
    prior = sorted((i for i in late if i not in new), key=sequence)
    result = []
    for known, indices in groupby(prior, key=direct):
        result.extend(sorted(indices, key=place) if known else indices)
    # Insert from the right: a 107th-minute arrival goes after 106, even
    # when the first period ended at 108. A gap in seq is not a new event.
    for i in late:
        if i in new:
            pos = len(result)
            while pos and place(result[pos-1]) > place(i):
                pos -= 1
            result.insert(pos, i)
    return result


def _seat(events: list[Event], settled: Settled, codes=None, appended: bool = True, *,
          seats=None, raw=None, facts=None, inserted=()) -> list[tuple[Event, Event]]:
    """The events of one match that change half, side or seat, in the order of play (PN-127). `codes`: their raw period
    codes. Without `appended` events, extra time keeps its stored order: its two periods share one name (PN-146)."""
    def place(i):
        event, half, code = events[i], settled.halves[i], codes[i] if codes else None
        rank = event_rank(half, event.minute, appended and (code == 4 if code in (3, 4) else (event.minute or 0) >= 106))
        seq = seats.get(event.seq, event.seq) if seats else event.seq
        return rank, -1 if event.minute is None or (rank == 3 and not appended) else event.minute, seq

    order = sorted(range(len(events)), key=place)
    if appended and seats is not None:
        slots = [j for j, i in enumerate(order) if events[i].period == settled.halves[i] == "extra_time"
                 and (events[i].minute or 0) >= 105]
        if len(slots) > 1:
            late = _restart_order([order[j] for j in slots], events, seats, inserted, place, raw, codes, facts)
            for j, i in zip(slots, late, strict=True):
                order[j] = i
    out = []
    for seat, i in zip(events, order):
        old = events[i]
        own = i in settled.own if old.kind == "goal" and (i in settled.own or old.own) else old.own
        new = old._replace(seq=seat.seq, period=settled.halves[i], team=settled.teams[i], own=own)
        if new != old:
            out.append((old, new))
    return out


def _reviewed_seats(stored, settled, extra, *, codes=None, appended=True, seats=None, raw=None, facts=None, inserted=()):
    """Keep an ambiguous period when still compatible with the reviewed duration."""
    # Restore a compatible known half before sorting so added time stays ahead
    # of extra time. An absent period is no evidence against a known half.
    for i, event in enumerate(stored):
        if settled.halves[i] is None and (event.period != "extra_time" or extra):
            settled.halves[i] = event.period
    return _seat(stored, settled, codes, appended=appended, seats=seats, raw=raw, facts=facts, inserted=inserted)


def _write_events(conn, sid, matches: dict[int, list[tuple[Event, Event]]]) -> None:
    # A seat is free only once its row has left it: the moving rows step aside below zero first.
    writes = [(mid, old, new) for mid, changes in matches.items() for old, new in changes]
    moved = [(mid, old.seq) for mid, old, new in writes if old.seq != new.seq]
    if moved:
        conn.execute(
            """UPDATE core.match_events e SET seq = -1 - e.seq
               FROM unnest(%s::integer[], %s::smallint[]) AS n(mid, seq)
               WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq""",
            ([m for m, _s in moved], [s for _m, s in moved], sid))
    if writes:
        updated = conn.execute(
            """UPDATE core.match_events e
               SET seq = n.seat, period = n.period::core.period, team_id = n.team, is_own_goal = n.own,
                   minute = CASE WHEN n.untimed THEN NULL ELSE e.minute END, updated_at = now()
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::text[], %s::integer[],
                           %s::boolean[], %s::boolean[]) AS n(mid, seq, seat, period, team, own, untimed)
               WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq
                 AND (NOT n.untimed OR (e.event_type='goal' AND e.minute=0 AND e.minute_added IS NULL))""",
            ([mid for mid, _o, _n in writes], [old.seq if old.seq == new.seq else -1 - old.seq for _m, old, new in writes],
             [new.seq for *_x, new in writes], [new.period for *_x, new in writes], [new.team for *_x, new in writes],
             [new.own for *_x, new in writes],
             [old.minute == 0 and new.minute is None for _m, old, new in writes], sid))
        if updated.rowcount != len(writes):
            raise RuntimeError("The events changed before the reviewed write")


def seat_events(conn, sid: int, mids, *, facts=None, appended: bool = True, inserted=None, only_own_goals: bool = False,
                dry_run: bool = False, reviewed_phases: bool = False) -> dict[int, Match]:
    """Put the events of Opta-owned matches in the order of play and credit their own goals, after a repair added some at
    the end (PN-137) or, without `appended`, once their shots or figures may name own goals (PN-144, PN-147).

    Without raw actions the half of a goal was deduced, perhaps from the wrong sides, and that of a late event perhaps
    before extra time was known: they are deduced again (PN-145, PN-155)."""
    from . import reviewed_results

    added_time = set()
    events = _events(conn, sid, mids, added_time=added_time)
    confirmed = set(events) if reviewed_phases else reviewed_results.applied(conn, events)
    facts, evidence = facts or facts_of(conn, events), _own_goal_evidence(conn, sid, events)
    bare, last = _without_raw(conn, [(sid, mid) for mid in events]), _last_shots(conn, sid, events)
    reports = match_reports.load(conn, sid, events)
    late = _late_candidates(conn, sid, events.keys() - bare, facts, reports)
    reviews = reviewed_own_goals.load(conn, events, facts)
    from . import reviewed_clocks
    seats = {}
    sequences = set()
    clocks = reviewed_clocks.published(conn, sid, events, facts, seats=seats, sequences=sequences)
    out = {}
    for mid, stored in events.items():
        replaceable = {i for i, e in enumerate(stored) if mid in bare and e.period != "penalties"
                       and not (mid in confirmed and e.minute is None)
                       and (mid, e.seq) not in added_time
                       and not (facts[mid].extra and e.period == "extra_time" and (e.minute or 0) >= 90)}
        rows = [Row(e.kind, e.minute, None, e.scorer(facts[mid]), e.player,
                    None if i in replaceable and (e.kind == "goal" or (e.minute or 0) > 90) else e.period,
                    own=bool(e.own)) for i, e in enumerate(stored)]
        # Without raw actions a stored half was deduced: the report says more (PN-172).
        rows = _with_report(rows, reports.get(mid), facts[mid], late=late.get(mid, ()), confirmed=mid in confirmed,
                            over=replaceable)
        if mid in clocks:
            rows = reviewed_clocks.place(clocks[mid], rows, [e.related for e in stored])
            if rows is None:
                out[mid] = Match([], "unproven")
                continue
        extra = any(row.period == "extra_time" for row in rows) or went_to_extra_time(
            [last.get(mid), *(row.minute for row in rows if row.period != "penalties")], facts[mid])
        if mid in confirmed:
            # A documented direct shoot-out or interruption outranks the clock.
            extra = facts[mid].extra
        settled = _seat_goals(reviews, mid, rows, facts[mid], evidence[mid], extra)
        if settled is None:
            out[mid] = Match([], "unproven")
            continue
        additions = inserted.get(mid, ()) if inserted else ()
        if mid in confirmed:
            changes = _reviewed_seats(stored, settled, extra, seats=seats.get(mid), appended=appended, inserted=additions)
        else:
            changes = _seat(stored, settled, seats=seats.get(mid), appended=appended, inserted=additions)
        if mid in sequences and any(old.kind == "goal" for old, _ in changes):
            out[mid] = Match([], "unproven")
            continue
        if only_own_goals and not any((old.team, old.own) != (new.team, new.own) for old, new in changes):
            changes = []
        out[mid] = Match(changes, settled.proof)
    reviewed = {mid: out[mid] for mid in confirmed if mid in out}
    for mid in reviewed_results.disputed_credits(conn, sid, reviewed):
        out[mid] = Match([], "unproven")
    if not dry_run:
        _write_events(conn, sid, {mid: match.changes for mid, match in out.items()})
    return out


def credit_own_goals(conn, pairs) -> set[int]:
    """Credit the own goals of matches whose shots or player figures have just been written; returns the matches changed.
    Reads those that a shot, a figure or a stored goal says to have one."""
    changed: set[int] = set()
    for sid, mids in _by_season(pairs).items():
        named = [mid for mid, in conn.execute(
            """SELECT match_id FROM core.shots WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s) AND is_own_goal
               UNION
               SELECT match_id FROM core.player_match_stats WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s) AND own_goals > 0
               UNION
               SELECT match_id FROM ops.opta_goal_figures WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s) AND own_goals > 0
               UNION
               SELECT match_id FROM core.match_events
               WHERE season_id = %(sid)s AND match_id = ANY(%(mids)s) AND event_type = 'goal' AND is_own_goal""",
            {"sid": sid, "mids": mids}).fetchall()]
        if named:
            changed.update(mid for mid, match in seat_events(conn, sid, named, appended=False).items() if match.changes)
    return changed


def uncredit_own_goals(conn, sid: int, mids) -> None:
    """Give the own goals of `mids` back to the scorer's team when Opta owns the events of them all: two copies of a match
    then compare equal whether or not one had the shots (PN-146). `seat_events` credits them again."""
    conn.execute(
        """UPDATE core.match_events e
           SET team_id = CASE e.team_id WHEN m.home_team_id THEN m.away_team_id ELSE m.home_team_id END, is_own_goal = false
           FROM core.matches m
           WHERE m.id = e.match_id AND e.season_id = %(sid)s AND e.match_id = ANY(%(mids)s) AND e.event_type = 'goal' AND e.is_own_goal
             AND e.team_id IN (m.home_team_id, m.away_team_id)
             AND (SELECT count(*) FROM ops.family_provenance p
                  WHERE p.match_id = ANY(%(mids)s) AND p.family = 'events' AND p.provider = 'opta') = %(all)s""",
        {"sid": sid, "mids": list(mids), "all": len(mids)})


def order_halves(clocks: list[tuple]) -> dict:
    """{key: half} of the shots from 45 to 57 of a match, in the file's order, when their clock steps back once (PN-182)."""
    window = [(key, minute, second) for key, minute, second in clocks if minute is not None and 45 <= minute <= 57]
    steps = []
    for i, ((_, before, start), (_, after, end)) in enumerate(zip(window, window[1:]), 1):
        if before == after and (start is None or end is None):
            return {}  # an unknown second cannot prove or rule out a second change of half
        if after < before or (after == before and end < start):
            steps.append(i)
    if len(steps) != 1:
        return {}
    keys = Counter(key for key, _, _ in clocks)
    return {key: "first_half" if i < steps[0] else "second_half"
            for i, (key, _, _) in enumerate(window) if key is not None and keys[key] == 1}


def settle_shots_by_order(conn, path: Path) -> dict[str, int]:
    """Give the shots of unknown half the one that the order of the whole `opta_shot_events.parquet` proves (PN-182)."""
    import pyarrow as pa
    import pyarrow.compute as pc
    import pyarrow.dataset as ds

    from .ingest import _bump_matches_tx, _opta_effective_match_map, _opta_player_map, _opta_team_map
    from .reconcile import _run_tx_with_retry

    match_map = _opta_effective_match_map(conn)
    clocks = defaultdict(list)
    data = ds.dataset(path, format="parquet")
    clock_columns = ["match_id", "event_id", "minute", "second"]
    for batch in data.to_batches(columns=[c for c in clock_columns if c in data.schema.names],
                                 filter=(ds.field("minute") >= 45) & (ds.field("minute") <= 57)):
        values = batch.to_pydict()
        for match, event, minute, second in zip(*(values[c] if c in values else [None] * batch.num_rows for c in clock_columns)):
            match = safe_str(match)
            if match in match_map:
                clocks[match].append((safe_bigint(event, strict_exact=True), safe_smallint(minute), safe_smallint(second)))
    total: Counter = Counter(matches=0, shots=0)
    # Most matches already have periods. Only inspect the full file for a still-missing
    # attempt whose half the order can prove. Its key can recur outside the 45–57 window.
    by_season = defaultdict(dict)
    for match, rows in clocks.items():
        mid, sid = match_map[match]
        if halves := order_halves(rows):
            by_season[sid][mid] = match, halves
    del clocks
    pending = {}
    for sid, owners in by_season.items():
        for mid, key in conn.execute(
            """SELECT match_id, provider_shot_key FROM core.shots WHERE season_id = %s AND match_id = ANY(%s)
               AND minute BETWEEN 45 AND 57 AND period IS NULL""", (sid, list(owners))):
            match, halves = owners[mid]
            if (event := safe_bigint(key, strict_exact=True)) in halves:
                pending.setdefault(match, {})[event] = halves[event]
    if not pending:
        return dict(total)
    columns = [*clock_columns, "team_id", "player_id", "type_id", "is_goal"]
    attempts = {}
    match_key = ds.field("match_id")
    if pa.types.is_floating(data.schema.field("match_id").type):
        # Arrow casts 345.0 to "345", while the registry stores safe_str(345.0).
        selected = match_key.isin([float(key) for key in pending])
    else:
        selected = pc.utf8_trim_whitespace(match_key.cast(pa.string())).isin(list(pending))
    for batch in data.to_batches(columns=[c for c in columns if c in data.schema.names], filter=selected):
        values = batch.to_pydict()
        for match, event, minute, second, team, player, kind, goal in zip(*(values[c] if c in values else [None] * batch.num_rows for c in columns)):
            match = safe_str(match)
            key = safe_bigint(event, strict_exact=True)
            if key in pending.get(match, ()):
                attempts[match, key] = (None if (match, key) in attempts
                                        else (safe_smallint(minute), safe_smallint(second), team, player, shot_outcome(goal, safe_smallint(kind))))
    teams, players = _opta_team_map(conn), _opta_player_map(conn)
    found = defaultdict(list)
    for (match, key), attempt in attempts.items():
        if attempt is None:
            continue
        mid, sid = match_map[match]
        minute, second, team, player, outcome = attempt
        side, taker = teams.get(safe_str(team)), players.get(safe_str(player))
        if None not in (side, taker, minute, outcome):
            found[sid].append((mid, str(key), minute, pending[match][key], side, taker, outcome, match, second))
    for sid, rows in found.items():
        for start in range(0, len(rows), 20_000):
            chunk = rows[start:start + 20_000]

            def _write(sid=sid, chunk=chunk) -> Counter:
                changed = conn.execute(
                    """UPDATE core.shots s SET period = n.period::core.period, updated_at = now()
                       FROM unnest(%s::integer[], %s::text[], %s::smallint[], %s::text[],
                                   %s::integer[], %s::integer[], %s::text[], %s::text[], %s::smallint[])
                                   AS n(mid, key, minute, period, team, player, outcome, owner, tick)
                       WHERE s.season_id = %s AND s.match_id = n.mid AND s.provider_shot_key = n.key
                         AND s.minute = n.minute AND s.period IS NULL
                         AND (s.second IS NULL OR s.second = n.tick)
                         AND s.team_id = n.team AND s.player_id = n.player AND s.outcome::text = n.outcome
                         AND EXISTS (SELECT 1 FROM core.provider_ids k WHERE k.entity_type='match' AND k.provider='opta'
                                     AND k.provider_key=n.owner AND k.entity_id=n.mid AND k.is_current)
                         AND NOT EXISTS (SELECT 1 FROM core.shots other WHERE other.season_id = %s
                                         AND other.match_id = s.match_id AND other.provider_shot_key = s.provider_shot_key
                                         AND other.shot_no <> s.shot_no)
                         AND EXISTS (SELECT 1 FROM ops.family_provenance p WHERE p.match_id = n.mid AND p.family = 'shots' AND p.provider = 'opta')
                         AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = n.mid)
                       RETURNING s.match_id, s.player_id""", (*map(list, zip(*chunk)), sid, sid)).fetchall()
                if changed:
                    _bump_matches_tx(conn, {m for m, _p in changed}, calculate=set(), players={p for _m, p in changed if p is not None})
                return Counter(matches=len({m for m, _p in changed}), shots=len(changed))

            total.update(_run_tx_with_retry(conn, _write, label=f"shots_by_order:{sid}:{start}"))
    return dict(total)


_OTHER_ACTIONS = """SELECT match_id, event_id FROM core.match_actions
                    WHERE season_id = %s AND match_id = ANY(%s) AND event_id = ANY(%s::bigint[])
                      AND (type_code IS NULL OR type_code <> ALL(%s))"""

# Opta keeps the original period on deleted events (43) and events removed
# after review (84). Neither those nor an untyped row can establish play.
ACTIVE_ACTION = "a.type_code NOT IN (43, 84)"
EXTRA_ACTION = f"a.period_code IN (3, 4) AND {ACTIVE_ACTION}"

_EXTRA_PLAY = f"""SELECT mid FROM unnest(%s::integer[]) m(mid)
                 CROSS JOIN LATERAL (
                     SELECT 1 FROM core.match_actions a
                     WHERE a.season_id = %s AND a.match_id = m.mid AND {EXTRA_ACTION} LIMIT 1
                 ) played"""


def _settle_match_rows(conn, sid, mids, halves, facts, dry_run, found, *, reviewed_only=False,
                       withdrawal=False) -> tuple[set[int], set[int], set[int], set[int]]:
    """Settle the stored events and shots of a chunk: (changed matches, to calculate again, with changed kicks, players)."""
    from . import reviewed_results

    events = _events(conn, sid, mids)
    shots, evidence = defaultdict(list), _own_goal_evidence(conn, sid, mids)
    for mid, *row in conn.execute(
        """SELECT s.match_id, s.shot_no, s.provider_shot_key, s.player_id, s.minute, s.period::text, s.situation::text, s.outcome::text,
                  s.team_id, s.x, s.y, s.second, s.is_own_goal, s.reported_player_key, s.is_blocked,
                  s.reported_player_name, s.reviewed_scorer
           FROM core.shots s
           JOIN ops.family_provenance p ON p.match_id = s.match_id AND p.family = 'shots' AND p.provider = 'opta'
           WHERE s.season_id = %s AND s.match_id = ANY(%s)
           ORDER BY s.match_id, s.shot_no""", (sid, mids)).fetchall():
        shots[mid].append(row)
    # A pass in a different batch can still invalidate a shot key.
    keys = _action_ids(row[1] for rows in shots.values() for row in rows)
    if keys:
        for mid, key in conn.execute(_OTHER_ACTIONS, (sid, list(shots), keys, list(ACTIONS))):
            halves[sid, mid].discard(str(key))
    # A pass may be the only proof of extra time. Read it before settling
    # any late events or shots, even when the score has not yet been deduced.
    late_play = [mid for mid in mids if not facts[mid].extra and not halves[sid, mid].extra
                 and (any((s[3] or 0) > 90 for s in shots.get(mid, ())) or any((e.minute or 0) > 90 for e in events.get(mid, ())))]
    plays_extra = {mid for mid, in conn.execute(_EXTRA_PLAY, (late_play, sid))} if late_play else set()
    # Verify keys retained by the action sheet without assigning a player
    # or selecting between candidate profiles.
    decisions = [halves[sid, m] for m in mids if facts[m].shoot_out]
    actors = sorted({v[1] for r in decisions for v in r.unlinked_kicks.values()}
                    | {key for r in decisions for key in r.linked_kick_sources.values()})
    linked = set(conn.execute(
        """SELECT provider_key, entity_id FROM core.provider_ids
           WHERE entity_type='player' AND provider='opta' AND is_current AND provider_key=ANY(%s::text[])""",
        (actors,))) if actors else set()
    clock_links = clocks.bindings(conn, (c for m in mids for c in halves[sid, m].unlinked_clocks.values()),
                                  clubs={key for r in decisions for key in r.kick_clubs.values()})
    boundaries = shot_boundaries.load(conn, sid, ((m, r[1]) for m, attempts in shots.items() for r in attempts))
    reports = match_reports.load(conn, sid, mids)
    own_reviews = reviewed_own_goals.load(conn, events, facts)
    from . import reviewed_clocks
    seats = {}
    sequences = set()
    published_clocks = reviewed_clocks.published(conn, sid, events, facts, seats=seats, sequences=sequences)
    confirmed = reviewed_results.applied(conn, mids)
    if not reviewed_only and not withdrawal:
        from .extra_time import settle_extra_time

        # A stored deduction can otherwise keep its own late events in extra
        # time forever. Check the withdrawal against all independent evidence
        # before reseating those events, using the same gates as the final write.
        check = [(sid, m) for m in mids if facts[m].extra and not facts[m].shoot_out
                 and facts[m].final[0] is not None and facts[m].final[0] == facts[m].final[1]
                 and facts[m].at_90 == facts[m].final and not halves[sid, m].extra
                 and m not in confirmed and m not in own_reviews]
        withdrawn = set()
        settle_extra_time(conn, check, dry_run=True, changed_out=withdrawn, withdrawals_only=True)
        for _, mid in withdrawn:
            facts[mid] = facts[mid]._replace(extra=False)
    late_candidates = _late_candidates(conn, sid, events, facts, reports, raw=halves)
    independent = conversion_owners(conn, {m for m in mids if facts[m].shoot_out and halves[sid, m].kick_keys})
    review_keys = reviewed_goal_keys()
    reviewed = reviewed_fixtures(conn, [m for m, attempts in shots.items() if any(s[1] in review_keys for s in attempts)], None)
    event_writes, shot_writes, calculate, kicks, players = {}, [], set(), set(), set()
    for mid in mids:
        raw, stored = halves[(sid, mid)], events.get(mid, [])
        teams = [e.scorer(facts[mid]) for e in stored]
        counts = Counter((EVENTS.get(e.kind), team, e.minute) for e, team in zip(stored, teams))
        codes = [raw.event(e.kind, team, e.player, e.related, e.minute, counts) for e, team in zip(stored, teams)]
        rows = [Row(e.kind, e.minute, None, team, e.player, PERIODS.get(code), own=bool(e.own)) for e, team, code in zip(stored, teams, codes)]
        if facts[mid].extra:
            # An unrelated new action cannot erase a known restart or explicit stoppage time.
            # A direct raw clock above still wins. Recheck old report labels with the same gates as the importer.
            for i, (row, old) in enumerate(zip(rows, stored)):
                if row.period is not None:
                    continue
                if (old.period == "extra_time" and ((old.minute or 0) >= 90 or raw.extra is None and old.kind != "goal")
                        or old.period == "second_half" and (old.minute or 0) >= 90):
                    rows[i] = row._replace(period=old.period)
        keys = Counter(shot[1] for shot in shots[mid])
        taken, takers, clubs, unnamed = [], {}, [], []
        for _no, key, player, minute, old, situation, outcome, team, x, y, second, own, label, blocked, _, _review in shots[mid]:
            shot = Row("shot", minute, second, team, player, penalty=situation == "penalty", goal=outcome == "goal",
                       own=bool(own), outcome=outcome, x=x, y=y)
            club = raw.kick_clubs.get(key)
            clubs.append(club if club and clock_links.get(("team", club)) == team else None)
            if key in raw.linked_kick_sources:
                actor = raw.linked_kick_sources[key]
                if label in (None, actor) and (actor, player) in linked:
                    takers[key] = actor
            elif key in raw.unlinked_kicks:
                actor = raw.unlinked_kicks[key][1]
                if player is None:
                    takers[key] = label
                elif label in (None, actor) and (actor, player) in linked:
                    takers[key] = actor
            period = None
            if key is not None and keys[key] == 1:
                if key in shot_boundaries.catalog():
                    details = (label, situation, blocked)
                    if key in raw.shots:
                        period = shot_boundaries.period(key, boundaries.get((mid, key)), shot, raw=raw, stored=details)
                    elif (old == PERIODS[shot_boundaries.catalog()[key][2]["phase"]]
                          and shot_boundaries.same_attempt(key, shot, stored=details)):
                        period = old
                elif key in raw.shots:
                    period = raw.shot(key, shot)
                    if clock := raw.unlinked_clock(key, shot):
                        period = clocks.clock_period(clock, shot, clock_links,
                                                     (facts[mid].home, facts[mid].away), actor=label, previous=old)
                        if clock.actor and label in (None, clock.actor) and player is not None:
                            takers[key] = clock.actor
                elif old in ("first_half", "second_half") and minute is not None and 45 <= minute <= 57:
                    # The order of the shots can establish the half even if the raw file only adds a card.
                    period = old
                    if shot.goal and shot.player is None and not _review:
                        unnamed.append(len(taken))
                if period is None and mid in reviewed:
                    period = reviewed_goal_period(reviewed[mid], key, shot, raw, anchored=_review)
            taken.append(shot._replace(period=period))
        rows = _with_report(rows, reports.get(mid), facts[mid], late=late_candidates.get(mid, ()), confirmed=mid in confirmed)
        signed = mid in published_clocks and not withdrawal
        if signed:
            # A conflicting partial file must not move either the published
            # event or its shot. Keep the existing attribution pending review.
            rows = reviewed_clocks.place(published_clocks[mid], rows, [e.related for e in stored], raw=raw)
            if rows is None:
                continue
        # An action file may cover only the opening minutes.
        extra = True if facts[mid].extra or mid in plays_extra else raw.extra
        if extra is None and any(r.period == "extra_time" for r in rows):
            extra = True
        if extra is None:
            late = _kicks(taken)
            extra = went_to_extra_time([*(r.minute for r in rows), *(r.minute for i, r in enumerate(taken) if i not in late)], facts[mid])
        if withdrawal and extra is True:
            extra = None
        if mid in confirmed:
            extra = facts[mid].extra
        match = _seat_goals(own_reviews, mid, rows, facts[mid], evidence[mid], extra)
        if signed and (not match or not reviewed_clocks.matches_scores(rows, facts[mid], match)):
            continue
        changes = []
        if match and not reviewed_only:
            tie_seats = seats.get(mid) if signed else None
            if mid in confirmed:
                changes = _reviewed_seats(stored, match, extra, codes=codes, seats=tie_seats, raw=raw, facts=facts[mid])
                if reviewed_results.disputed_credits(conn, sid, {mid: Match(changes, match.proof)}):
                    match, changes = None, []
            else:
                changes = _seat(stored, match, codes, seats=tie_seats, raw=raw, facts=facts[mid])
            if mid in sequences and any(old.kind == "goal" for old, _ in changes):
                match, changes = None, []
        # A disputed goal cannot supply a period to a shot. The shot's own
        # raw action is independent and can still supply its period below.
        settled = match.halves if match else []
        found["official_goals"] += sum(
            r.kind == "goal" and r.period is None and half is not None and clock_half(r, extra) is None for r, half in zip(rows, settled))
        for old, new in changes:
            if new.period != old.period:
                found["events"] += 1
                found["unknown_events"] += new.period is None
            found["own_goals"] += bool(new.own and not old.own)
            event_writes.setdefault(mid, []).append((old, new))
            players.update(p for p in (new.player, new.related) if p is not None)
            if new.kind == "goal" or "penalties" in (old.period, new.period):
                calculate.add(mid)
        goals = {}
        for r, half in zip(rows, settled):
            if r.kind == "goal":
                _remember_goal(goals, r.team, r.player, r.minute, half)
        for i in unnamed:
            row = taken[i]
            if half := goals.get(_goal_key(row.team, row.player, row.minute)):
                taken[i] = row._replace(period=half)
        played = [(e.player, e.minute, e.period, e.team, e.own) for e in stored
                  if e.kind == "goal" and e.period != "penalties"] if mid in independent else None
        phases = settle_shots(taken, facts[mid], goals, extra, keys=[s[1] for s in shots[mid]], raw=raw,
                              previous=[s[4] for s in shots[mid]], game_goals=played, takers=takers,
                              clock_links=clock_links, clubs=clubs)
        for stored_shot, shot, period in zip(shots[mid], taken, phases):
            no, key, player, _minute, old, *_, name, review = stored_shot
            if withdrawal and (old != "extra_time" or period == "penalties"):
                continue
            if reviewed_only and (not review or "penalties" in (old, period)):
                continue
            label = name
            if review:
                label = recheck_taker(reviewed.get(mid), key, shot, period, raw) if keys[key] == 1 else None
            if period == old and label == name:
                continue
            shot_writes.append((mid, no, period, label))
            if period == old:
                continue
            found["shots"] += 1
            found["unknown_shots"] += period is None
            if player is not None:
                players.add(player)
            if "penalties" in (old, period):
                kicks.add(mid)
    if not dry_run:
        _write_events(conn, sid, event_writes)
        if shot_writes:
            conn.execute(
                """UPDATE core.shots s SET period = n.period::core.period, reported_player_name = n.name, updated_at = now()
                   FROM unnest(%s::integer[], %s::smallint[], %s::text[], %s::text[]) AS n(mid, shot_no, period, name)
                   WHERE s.season_id = %s AND s.match_id = n.mid AND s.shot_no = n.shot_no""",
                (*map(list, zip(*shot_writes)), sid))
    changed = set(event_writes) | {w[0] for w in shot_writes}
    if not reviewed_only and not withdrawal:
        # The action file arrives after events and shots. Even a pass can prove
        # that a level match went to extra time without another goal (PN-194).
        tied = [(sid, mid) for mid, f in facts.items() if f.final[0] is not None and f.final[0] == f.final[1]
                and not f.extra and not f.shoot_out and mid not in own_reviews and mid not in confirmed and mid not in kicks]
        scores = set()
        settle_extra_time(conn, tied, dry_run=dry_run, changed_out=scores,
                          witnessed={mid for _, mid in tied if halves[sid, mid].extra},
                          projected=event_writes if dry_run else None)
        changed.update(mid for _, mid in scores)
        calculate.update(mid for _, mid in scores)
    return changed, calculate | kicks, kicks, players


def revisit_withdrawn_periods(conn, sid, mids):
    """Recheck the timeline in the same transaction as a withdrawn duration.

    The score writer already holds the matches and publishes their changes.
    Never infer another result or reclassify a shoot-out during this pass.
    """
    raw = _stored_actions(conn, sid, mids)
    for mid in mids:
        raw.setdefault((sid, mid), RawHalves(whole=False))
    _settle_match_rows(conn, sid, mids, raw, facts_of(conn, mids), False, Counter(), withdrawal=True)


def recheck_replayed_goals(conn, sid, mid):
    """The actions alone can contradict a reviewed goal. Caller holds and invalidates the match."""
    if not conn.execute(
        """SELECT 1 FROM core.shots s WHERE s.season_id=%s AND s.match_id=%s AND s.reviewed_scorer
           AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id=s.match_id) LIMIT 1""",
        (sid, mid),
    ).fetchone():
        return
    raw = _stored_actions(conn, sid, [mid], reviewed_goal_keys())
    if (sid, mid) not in raw:
        raw[sid, mid] = RawHalves(whole=False)
    _settle_match_rows(conn, sid, [mid], raw, facts_of(conn, [mid]), False, Counter(), reviewed_only=True)


def settle_opta_halves(conn, halves: dict[tuple[int, int], RawHalves], *, calc_conn=None, dry_run: bool = False,
                       chunk_size: int = 500) -> dict[str, int]:
    """Give the stored events and shots of `halves`' matches the half of the raw file; returns the rows changed.

    Reads and writes Opta's own families only (PN-128), and writes nothing where nothing changes (PN-130).
    """
    from .ingest import _bump_matches_tx, _drain_shots_agg_pending, _journal_shots_agg_tx
    from .native_identity import withheld_opta_matches
    from .reconcile import _run_tx_with_retry

    total: Counter = Counter(matches=0, events=0, shots=0, unknown_events=0, unknown_shots=0, official_goals=0, own_goals=0,
                             calculated=0, shoot_outs=0)
    withheld = withheld_opta_matches(conn) if halves else set()
    for sid, all_mids in _by_season(pair for pair in halves if pair[1] not in withheld).items():
        for start in range(0, len(all_mids), chunk_size):
            chunk = all_mids[start:start + chunk_size]

            def _settle(sid=sid, chunk=chunk) -> Counter:
                found: Counter = Counter()
                facts = {mid: _facts(row) for mid, *row in conn.execute(
                    f"""SELECT m.id, {FACTS}
                        FROM core.matches m
                        WHERE m.id = ANY(%s) AND m.season_id = %s
                          AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
                        ORDER BY m.id {'' if dry_run else 'FOR NO KEY UPDATE OF m'}""", (chunk, sid)).fetchall()}
                changed, calculate, kicks, players = _settle_match_rows(conn, sid, sorted(facts), halves, facts, dry_run, found)
                found.update(matches=len(changed), calculated=len(calculate), shoot_outs=len(kicks))
                if changed and not dry_run:
                    _bump_matches_tx(conn, changed, calculate=calculate, players=players)
                    if kicks:
                        _journal_shots_agg_tx(conn, [(sid, mid) for mid in kicks], asset_prefix="halves")
                return found

            total.update(_run_tx_with_retry(conn, _settle, label=f"settle_opta_halves:{sid}:{start}"))
    if total["shoot_outs"] and not dry_run:
        _drain_shots_agg_pending(conn, calc_conn=calc_conn)
    return dict(total)


def _action_ids(keys):
    return sorted({event for k in keys if (event := safe_bigint(k, strict_exact=True)) is not None})


def _stored_actions(conn, sid: int, mids: list[int], keys=(), *, lock=False) -> dict[tuple[int, int], RawHalves]:
    """The halves of matches whose raw actions are stored and in no raw file any more (PN-136), by the table's key."""
    out: dict[tuple[int, int], RawHalves] = defaultdict(RawHalves)
    for mid, kind, event, team, player, minute, period, second, x, y, source, club in conn.execute(
        """SELECT match_id, type_code, event_id, team_id, player_id, minute, period_code, second, x, y, source_player_key, source_team_key
           FROM core.match_actions
           WHERE season_id = %s AND match_id = ANY(%s) AND (type_code = ANY(%s) OR event_id = ANY(%s::bigint[]))"""
        + (" FOR SHARE" if lock else ""),
        (sid, mids, list(ACTIONS), _action_ids(keys))).fetchall():
        out[(sid, mid)].add(kind, event, team, player, minute, period, second, x, y,
                            source_player=source, source_team=club)
    return out


def _changes_at_the_break(path: Path, match_map: dict, player_map: dict, team_map: dict, pairs: set) -> dict[tuple[int, int], RawHalves]:
    """The half-time substitutions of `pairs`: the database holds no second, which is what tells them (PN-134)."""
    import pyarrow.dataset as ds

    from .ingest import _map_event_type

    found, seconds = defaultdict(list), defaultdict(bool)
    columns = ["match_id", "event_type", "minute", "second", "team_id", "player_off_id"]
    for batch in ds.dataset(path, format="parquet").to_batches(columns=columns):
        for match, kind, minute, second, team, player in zip(*batch.to_pydict().values()):
            target = match_map.get(safe_str(match))
            if target is None or (target[1], target[0]) not in pairs:
                continue
            pair, second = (target[1], target[0]), safe_smallint(second) or 0
            seconds[pair] |= second != 0
            if second == 0 and minute in (45, 46) and _map_event_type(safe_str(kind))[0] == "substitution":
                found[pair].append((int(minute), team_map.get(safe_str(team)), player_map.get(safe_str(player))))
    out: dict[tuple[int, int], RawHalves] = {}
    for pair, changes in found.items():
        halves = out[pair] = RawHalves(whole=False)
        for minute, team, player in changes:
            if clock_half(Row("substitution", minute, 0), minute_only=not seconds[pair]):
                halves.add(18, None, team, player, minute, 2)
    return out


def repair_opta_halves(conn, paths: list[Path] | None = None, *, events_path: Path | None = None, calc_conn=None,
                       scratch_dir: Path | None = None, dry_run: bool = False) -> dict:
    """Settle every stored match from the raw files, one file at a time (PN-131). Safe to stop and to run again.

    `paths` and `events_path` replace the release's files. Once every raw file has been read, the matches left take the
    halves of their stored actions, or else those that are certain without any.
    """
    from tempfile import TemporaryDirectory

    from .catalog import classify_asset, discover_github_assets
    from .ingest import _opta_effective_match_map, _opta_player_map, _opta_team_map
    from .missing_shot_periods import _pending
    from .sync import _materialize_ephemeral

    if scratch_dir is not None:
        Path(scratch_dir).mkdir(parents=True, exist_ok=True)
    with repair_lock(conn) as acquired:
        if not acquired:
            return {"status": "skipped_locked", "dry_run": dry_run}
        if _pending(conn, periods_only=True):
            return {"status": "pending_calculations", "dry_run": dry_run}
        match_map = _opta_effective_match_map(conn)
        teams, players = _opta_team_map(conn), _opta_player_map(conn)
        total: Counter = Counter()
        read: set[tuple[int, int]] = set()

        def settle(halves):
            total.update(settle_opta_halves(conn, halves, calc_conn=calc_conn, dry_run=dry_run))

        def one(path):
            halves = read_raw_halves(path, match_map, teams, players)
            read.update(halves)
            settle(halves)

        with TemporaryDirectory(prefix="vega_opta_halves_", dir=scratch_dir) as folder:
            for path in paths or ():
                one(Path(path))
            for asset in () if paths else discover_github_assets(releases=("opta-latest",)):
                kind = classify_asset(asset["release_tag"], asset["name"])
                if kind == "opta_match_actions" or (kind == "opta_events" and events_path is None):
                    path, ours, *_ = _materialize_ephemeral(asset, Path(folder))
                    if kind == "opta_events":
                        events_path = path
                        continue
                    one(path)
                    if ours:
                        path.unlink(missing_ok=True)
            rest = {(sid, mid) for mid, sid in match_map.values()} - read
            bare = _without_raw(conn, rest)
            lost = _by_season(pair for pair in rest if pair[1] not in bare)
            pairs = {pair for pair in rest if pair[1] in bare}
            for sid, mids in lost.items():
                for start in range(0, len(mids), 100):
                    chunk = mids[start:start + 100]
                    raw = _stored_actions(conn, sid, chunk)
                    # A pass-only file cannot settle substitutions at the break.
                    pairs.update((sid, mid) for mid in chunk if (sid, mid) not in raw)
                    settle(raw)
            changes = _changes_at_the_break(Path(events_path), match_map, players, teams, pairs) if events_path and pairs else {}
            settle({pair: changes.get(pair) or RawHalves(whole=False) for pair in pairs})
        status = "incomplete" if not dry_run and _pending(conn, periods_only=True) else "ok"
        return {"status": status, "dry_run": dry_run, "matches_read": len(read) + len(rest),
                "from_stored_actions": sum(map(len, lost.values())), **total}
