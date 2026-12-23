"""The half of an Opta event or shot (FAILURE_MODES.md section 21).

`opta_events.parquet` and `opta_shot_events.parquet` give a minute and no period. Between 45 and 60 the minute belongs
to either half, and from 91 to 102 to stoppage time or extra time. The raw files (`events_<competition>.parquet`) say
which, in `period_id`; without one, `settle` gives the halves that are certain and leaves the others NULL.
"""

from collections import Counter, defaultdict
from pathlib import Path
from typing import NamedTuple

from .catalog import safe_bigint, safe_smallint, safe_str

PERIODS = {1: "first_half", 2: "second_half", 3: "extra_time", 4: "extra_time", 5: "penalties"}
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


# A score that counts extra time says nothing of the first 90 minutes.
FACTS = """m.home_team_id, m.away_team_id, m.home_score_ht, m.away_score_ht,
  CASE WHEN m.home_score_et IS NULL AND m.away_score_et IS NULL THEN coalesce(m.home_score_90, m.home_score) ELSE m.home_score_90 END,
  CASE WHEN m.home_score_et IS NULL AND m.away_score_et IS NULL THEN coalesce(m.away_score_90, m.away_score) ELSE m.away_score_90 END,
  m.home_score_et IS NOT NULL OR m.away_score_et IS NOT NULL,
  m.home_penalty_score IS NOT NULL OR m.away_penalty_score IS NOT NULL,
  (SELECT co.kind = 'league' FROM core.competition_seasons cs JOIN core.competitions co ON co.id = cs.competition_id
   WHERE cs.id = m.competition_season_id)"""


def _facts(row) -> Facts:
    home, away, h1, a1, h90, a90, extra, shoot_out, league = row
    return Facts(home, away, (h1, a1), (h90, a90), extra, shoot_out, bool(league))


class Row(NamedTuple):
    """An event or a shot to settle. `kind`: an event type or "shot"; `second`: None when the source is the database."""

    kind: str
    minute: int | None
    second: int | None = None
    team: int | None = None
    player: int | None = None
    period: str | None = None
    penalty: bool = False
    goal: bool = False


def went_to_extra_time(minutes, facts: Facts) -> bool | None:
    """Whether the match went to extra time, from its last minute; None when nothing tells (PN-135)."""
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


def settle_shots(rows: list[Row], facts: Facts, goals: dict, extra: bool | None = None, last: int | None = None) -> list[str | None]:
    """The periods of all the shots of a match. `goals`: {(player, minute): half} of its goal events; `last`: their last minute."""
    kicks = _kicks(rows)
    halves = ["penalties" if i in kicks else row.period for i, row in enumerate(rows)]
    if extra is None:
        minutes = [row.minute for row, half in zip(rows, halves) if half != "penalties"]
        extra = "extra_time" in halves or went_to_extra_time([*minutes, last], facts)
    return [half or (goals.get((row.player, row.minute)) if row.goal else None) or clock_half(row, extra)
            for half, row in zip(halves, rows)]


class RawHalves:
    """The periods of one match's raw shots, goals, cards and substitutions."""

    __slots__ = ("shots", "actions", "actors", "extra")

    def __init__(self, whole: bool = True):
        self.shots: dict[str, int | None] = {}
        self.actions: dict[tuple, set[int | None]] = defaultdict(set)
        self.actors: set[tuple] = set()
        self.extra = False if whole else None  # extra time played; unknown when the match has no raw action

    def add(self, type_code, event_id, team, player, minute, period_code) -> None:
        kind = ACTIONS[type_code]
        if period_code in (3, 4):
            self.extra = True
        if kind in ("shot", "goal") and event_id is not None:
            self.shots[str(event_id)] = period_code
        if kind == "shot" or minute is None:
            return
        if player is not None:
            self.actors.add((kind, player))
            self.actions[(kind, "player", player, minute)].add(period_code)
        if team is not None:
            self.actions[(kind, "team", team, minute)].add(period_code)

    def event(self, event_type, team, player, related, minute) -> int | None:
        """The period code of an event, None when the raw file does not settle it (PN-125)."""
        kind = EVENTS.get(event_type)
        if kind is None or minute is None:
            return None
        actor = next((p for p in (player, related) if p is not None and (kind, p) in self.actors), None)
        who = ("team", team) if actor is None else ("player", actor)
        for at in (minute, minute - 1):  # some feeds print the minute being played, one above the clock
            codes = self.actions.get((kind, *who, at))
            if codes:
                return next(iter(codes)) if len(codes) == 1 else None
        return None

    def shot(self, key) -> str | None:
        return PERIODS.get(self.shots.get(key))


def read_raw_halves(path: Path, match_map: dict, team_map: dict, player_map: dict) -> dict[tuple[int, int], RawHalves]:
    """{(season, match): RawHalves} of a raw file, from seven of its seventeen columns."""
    import pyarrow.dataset as ds

    columns = ["match_id", "event_id", "type_id", "period_id", "minute", "team_id", "player_id"]
    out: dict[tuple[int, int], RawHalves] = defaultdict(RawHalves)
    for batch in ds.dataset(path, format="parquet").to_batches(columns=columns, filter=ds.field("type_id").isin(list(ACTIONS))):
        for match, event, kind, period, minute, team, player in zip(*batch.to_pydict().values()):
            target = match_map.get(safe_str(match))
            if target is None:
                continue
            mid, sid = target
            out[(sid, mid)].add(
                safe_smallint(kind, strict_exact=True), safe_bigint(event, strict_exact=True), team_map.get(safe_str(team)),
                player_map.get(safe_str(player)), safe_smallint(minute, strict_exact=True), safe_smallint(period, strict_exact=True))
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


class KeptHalves:
    """The periods stored for matches about to be rewritten from the consolidated files, which have none (PN-126).

    Read it before the delete. A match without raw actions keeps nothing: its stored halves are deduced again.
    """

    def __init__(self, conn, pairs, table: str):
        bare = _without_raw(conn, pairs)
        self.known: dict[tuple, list] = defaultdict(list)
        self.goals: dict[int, dict] = defaultdict(dict)
        self.last: dict[int, int] = {}
        self.extra: dict[int, list[tuple]] = defaultdict(list)
        self.facts = {mid: _facts(row) for mid, *row in conn.execute(
            f"SELECT m.id, {FACTS} FROM core.matches m WHERE m.id = ANY(%s)", (sorted({m for _s, m in pairs}),)).fetchall()}
        for sid, mids in _by_season(pairs).items():
            stored = [m for m in mids if m not in bare]
            if table == "shots":
                for mid, key, period in conn.execute(
                    "SELECT match_id, provider_shot_key, period::text FROM core.shots WHERE season_id = %s AND match_id = ANY(%s)",
                    (sid, stored)).fetchall():
                    self.known[(mid, key)].append(period)
                for mid, kind, minute, player, period in conn.execute(
                    """SELECT match_id, event_type::text, minute, player_id, period::text
                       FROM core.match_events
                       WHERE season_id = %s AND match_id = ANY(%s) AND minute IS NOT NULL AND period IS DISTINCT FROM 'penalties'""",
                    (sid, mids)).fetchall():
                    self.last[mid] = max(minute, self.last.get(mid, 0))
                    if kind == "goal":
                        self.goals[mid][(player, minute)] = period
                continue
            for mid, seq, kind, minute, player, period in conn.execute(
                """SELECT match_id, seq, event_type::text, minute, player_id, period::text
                   FROM core.match_events WHERE season_id = %s AND match_id = ANY(%s) ORDER BY match_id, seq""", (sid, stored)).fetchall():
                self.known[(mid, kind, minute, player)].append(period)
                self.known[(mid, kind, minute)].append(period)
                if period == "extra_time" and minute is not None:
                    self.extra[mid].append((seq, (kind, minute, player)))
            self.last.update(conn.execute(
                """SELECT match_id, max(minute) FROM core.shots
                   WHERE season_id = %s AND match_id = ANY(%s) AND period IS DISTINCT FROM 'penalties' AND minute IS NOT NULL
                   GROUP BY match_id""", (sid, mids)).fetchall())

    def _stored(self, *key) -> str | None:
        periods = set(self.known.get(key, ()))
        return periods.pop() if len(periods) == 1 else None

    def _extra(self, mid, rows) -> bool | None:
        periods = [row.period for row in rows]
        return True if "extra_time" in periods else went_to_extra_time(
            [self.last.get(mid), *(row.minute for row in rows if row.period != "penalties")], self.facts.get(mid, Facts()))

    def event(self, mid, kind, minute, second, player) -> str | None:
        """The half of one event rewritten among the stored ones; `seat_events` then settles the goals."""
        return (self._stored(mid, kind, minute, player) or self._stored(mid, kind, minute)
                or clock_half(Row(kind, minute, second), self._extra(mid, [Row(kind, minute)])))

    def events(self, mid, rows: list[Row]) -> list[str | None]:
        """The halves of all the events of a match rewritten whole."""
        there = Counter((row.kind, row.minute) for row in rows)
        rows = [row._replace(period=self._stored(mid, row.kind, row.minute, row.player) or (
            # The player of an event may have changed; another event at the same minute is not his.
            self._stored(mid, row.kind, row.minute)
            if (mid, row.kind, row.minute, row.player) not in self.known
            and len(self.known.get((mid, row.kind, row.minute), ())) == there[(row.kind, row.minute)] else None))
                for row in rows]
        extra = self._extra(mid, rows)
        return settle(rows, self.facts.get(mid, Facts()), extra)

    def rank(self, mid, kind, minute, player, period) -> float:
        """Where an event rewritten from the consolidated files stands in its match. The two periods of extra time have
        one name and share the minutes from 105: its events keep their stored order, a new one follows its minute."""
        place = event_rank(period, minute)
        if period == "extra_time":
            stored = self.extra.get(mid, ())
            place += next((seq for seq, key in stored if key == (kind, minute, player)),
                          max((seq for seq, key in stored if key[1] <= minute), default=0)) / 100_000
        return place

    def shot(self, mid, key, minute) -> str | None:
        """The half of one shot rewritten among the stored ones."""
        return self._stored(mid, key) or clock_half(Row("shot", minute), self._extra(mid, [Row("shot", minute)]))

    def shots(self, mid, rows) -> list[str | None]:
        """The halves of all the shots of a match rewritten whole: `rows` of (event id, Row)."""
        return settle_shots([row._replace(period=self._stored(mid, key)) for key, row in rows], self.facts.get(mid, Facts()),
                            self.goals.get(mid, {}), last=self.last.get(mid))


_EVENT_ROWS = """SELECT e.match_id, e.seq, e.event_type::text, e.team_id, e.player_id, e.related_player_id, e.minute, e.period::text
   FROM core.match_events e
   JOIN ops.family_provenance p ON p.match_id = e.match_id AND p.family = 'events' AND p.provider = 'opta'
   WHERE e.season_id = %s AND e.match_id = ANY(%s)
   ORDER BY e.match_id, e.seq"""


def _seat(rows, halves, codes) -> list[tuple]:
    """The events of one match that change half or seat, in the order of play (PN-127). `codes`: their raw period codes."""
    new = [(seq, kind, minute, old, period, player, related, code == 4 if code in (3, 4) else (minute or 0) >= 106)
           for (seq, kind, _team, player, related, minute, old), period, code in zip(rows, halves, codes)]
    order = sorted(new, key=lambda r: (event_rank(r[4], r[2], r[7]), -1 if r[2] is None else r[2], r[0]))
    return [(seat, *row[:7]) for (seat, *_rest), row in zip(rows, order) if seat != row[0] or row[3] != row[4]]


def _write_events(conn, sid, writes) -> None:
    """`writes`: [(match, seq, new seq, period)]."""
    # A seat is free only once its row has left it: the moving rows step aside below zero first.
    moved = [(mid, seq) for mid, seq, seat, _p in writes if seat != seq]
    if moved:
        conn.execute(
            """UPDATE core.match_events e SET seq = -1 - e.seq
               FROM unnest(%s::integer[], %s::smallint[]) AS n(mid, seq)
               WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq""",
            ([m for m, _s in moved], [s for _m, s in moved], sid))
    if writes:
        conn.execute(
            """UPDATE core.match_events e SET seq = n.seat, period = n.period::core.period, updated_at = now()
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::text[]) AS n(mid, seq, seat, period)
               WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq""",
            ([w[0] for w in writes], [w[1] if w[1] == w[2] else -1 - w[1] for w in writes], [w[2] for w in writes],
             [w[3] for w in writes], sid))


def seat_events(conn, sid: int, mids) -> None:
    """Put the events of Opta-owned matches back in the order of play after a repair added some at the end (PN-137)."""
    by_match = defaultdict(list)
    for mid, *row in conn.execute(_EVENT_ROWS, (sid, list(mids))).fetchall():
        by_match[mid].append(row)
    facts = {mid: _facts(row) for mid, *row in conn.execute(
        f"SELECT m.id, {FACTS} FROM core.matches m WHERE m.id = ANY(%s)", (list(by_match),)).fetchall()}
    writes = []
    for mid, rows in by_match.items():
        halves = settle([Row(kind, minute, None, team, player, period) for _seq, kind, team, player, _rel, minute, period in rows], facts[mid])
        writes += [(mid, seq, seat, period) for seat, seq, _k, _m, _old, period, _p, _r in _seat(rows, halves, [None] * len(rows))]
    _write_events(conn, sid, writes)


def _settle_match_rows(conn, sid, mids, halves, facts, dry_run, found) -> tuple[set[int], set[int], set[int], set[int]]:
    """Settle the stored events and shots of a chunk: (changed matches, to calculate again, with changed kicks, players)."""
    events, shots = defaultdict(list), defaultdict(list)
    for mid, *row in conn.execute(_EVENT_ROWS, (sid, mids)).fetchall():
        events[mid].append(row)
    for mid, *row in conn.execute(
        """SELECT s.match_id, s.shot_no, s.provider_shot_key, s.player_id, s.minute, s.period::text, s.situation::text, s.outcome::text
           FROM core.shots s
           JOIN ops.family_provenance p ON p.match_id = s.match_id AND p.family = 'shots' AND p.provider = 'opta'
           WHERE s.season_id = %s AND s.match_id = ANY(%s)
           ORDER BY s.match_id, s.shot_no""", (sid, mids)).fetchall():
        shots[mid].append(row)
    event_writes, shot_writes, calculate, kicks, players = [], [], set(), set(), set()
    for mid in mids:
        raw = halves[(sid, mid)]
        codes = [raw.event(kind, team, player, related, minute) for _seq, kind, team, player, related, minute, _old in events[mid]]
        rows = [Row(kind, minute, None, team, player, PERIODS.get(code))
                for (_seq, kind, team, player, _related, minute, _old), code in zip(events[mid], codes)]
        taken = [Row("shot", minute, None, None, player, raw.shot(key), situation == "penalty", outcome == "goal")
                 for _no, key, player, minute, _old, situation, outcome in shots[mid]]
        extra = raw.extra
        if extra is None:
            late = _kicks(taken)
            extra = went_to_extra_time([*(r.minute for r in rows), *(r.minute for i, r in enumerate(taken) if i not in late)], facts[mid])
        settled = settle(rows, facts[mid], extra)
        found["official_goals"] += sum(
            r.kind == "goal" and r.period is None and half is not None and clock_half(r, extra) is None for r, half in zip(rows, settled))
        for seat, seq, kind, _minute, old, period, player, related in _seat(events[mid], settled, codes):
            if period != old:
                found["events"] += 1
                found["unknown_events"] += period is None
            event_writes.append((mid, seq, seat, period))
            players.update(p for p in (player, related) if p is not None)
            if kind == "goal" or "penalties" in (old, period):
                calculate.add(mid)
        goals = {(r.player, r.minute): half for r, half in zip(rows, settled) if r.kind == "goal"}
        for (no, _key, player, _minute, old, _sit, _out), period in zip(shots[mid], settle_shots(taken, facts[mid], goals, extra)):
            if period == old:
                continue
            found["shots"] += 1
            found["unknown_shots"] += period is None
            shot_writes.append((mid, no, period))
            if player is not None:
                players.add(player)
            if "penalties" in (old, period):
                kicks.add(mid)
    if not dry_run:
        _write_events(conn, sid, event_writes)
        if shot_writes:
            conn.execute(
                """UPDATE core.shots s SET period = n.period::core.period, updated_at = now()
                   FROM unnest(%s::integer[], %s::smallint[], %s::text[]) AS n(mid, shot_no, period)
                   WHERE s.season_id = %s AND s.match_id = n.mid AND s.shot_no = n.shot_no""",
                ([w[0] for w in shot_writes], [w[1] for w in shot_writes], [w[2] for w in shot_writes], sid))
    return {w[0] for w in event_writes} | {w[0] for w in shot_writes}, calculate | kicks, kicks, players


def settle_opta_halves(conn, halves: dict[tuple[int, int], RawHalves], *, calc_conn=None, dry_run: bool = False,
                       chunk_size: int = 500) -> dict[str, int]:
    """Give the stored events and shots of `halves`' matches the half of the raw file; returns the rows changed.

    Reads and writes Opta's own families only (PN-128), and writes nothing where nothing changes (PN-130).
    """
    from .ingest import _bump_matches_tx, _drain_shots_agg_pending, _journal_shots_agg_tx
    from .reconcile import _run_tx_with_retry

    total: Counter = Counter(matches=0, events=0, shots=0, unknown_events=0, unknown_shots=0, official_goals=0, calculated=0, shoot_outs=0)
    for sid, all_mids in _by_season(halves).items():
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


def _stored_actions(conn, sid: int, mids: list[int]) -> dict[tuple[int, int], RawHalves]:
    """The halves of matches whose raw actions are stored and in no raw file any more (PN-136), by the table's key."""
    out: dict[tuple[int, int], RawHalves] = defaultdict(RawHalves)
    for mid, kind, event, team, player, minute, period in conn.execute(
        """SELECT match_id, type_code, event_id, team_id, player_id, minute, period_code FROM core.match_actions
           WHERE season_id = %s AND match_id = ANY(%s) AND type_code = ANY(%s)""", (sid, mids, list(ACTIONS))).fetchall():
        out[(sid, mid)].add(kind, event, team, player, minute, period)
    return out


def _changes_at_the_break(path: Path, match_map: dict, player_map: dict, team_map: dict, pairs: set) -> dict[tuple[int, int], RawHalves]:
    """The half-time substitutions of `pairs`: the database holds no second, which is what tells them (PN-134)."""
    import pyarrow.dataset as ds

    found, seconds = defaultdict(list), defaultdict(bool)
    columns = ["match_id", "event_type", "minute", "second", "team_id", "player_off_id"]
    for batch in ds.dataset(path, format="parquet").to_batches(columns=columns):
        for match, kind, minute, second, team, player in zip(*batch.to_pydict().values()):
            target = match_map.get(safe_str(match))
            if target is None or (target[1], target[0]) not in pairs:
                continue
            pair, second = (target[1], target[0]), safe_smallint(second) or 0
            seconds[pair] |= second != 0
            if "sub" in (kind or "") and second == 0 and minute in (45, 46):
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
    from .ingest import _opta_match_map_with_status, _opta_player_map, _opta_team_map
    from .sync import _materialize_ephemeral

    if scratch_dir is not None:
        Path(scratch_dir).mkdir(parents=True, exist_ok=True)
    lock = "hashtextextended('vega_v2_panna_sync', 0)"
    if not conn.execute(f"SELECT pg_try_advisory_lock({lock})").fetchone()[0]:
        return {"status": "skipped_locked", "dry_run": dry_run}
    try:
        match_map, retired = _opta_match_map_with_status(conn)
        match_map = {key: pair for key, pair in match_map.items() if key not in retired}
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
            for sid, mids in lost.items():
                for start in range(0, len(mids), 100):
                    settle(_stored_actions(conn, sid, mids[start:start + 100]))
            pairs = {pair for pair in rest if pair[1] in bare}
            changes = _changes_at_the_break(Path(events_path), match_map, players, teams, pairs) if events_path and pairs else {}
            settle({pair: changes.get(pair) or RawHalves(whole=False) for pair in pairs})
        return {"status": "ok", "dry_run": dry_run, "matches_read": len(read) + len(rest),
                "from_stored_actions": sum(map(len, lost.values())), **total}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
