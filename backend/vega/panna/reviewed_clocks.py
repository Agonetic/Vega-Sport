"""Published periods for events whose consolidated clock straddles a restart.

The local projection has no seconds. Require a unique player, side, partner,
event and minute for player events. Staff cards are separate team events.
Only the separate, complete own-goal evidence can change a beneficiary.
"""

from collections import Counter, defaultdict
from datetime import date
from functools import cache
import json
from pathlib import Path
from typing import NamedTuple

from . import halves, reviewed_own_goals, reviewed_results as results, untimed_goals
from .. import match_reports


_SOURCE = Path(__file__).parents[1] / "sources/data/reviewed_event_periods.json"
_PERIODS = ("first_half", "second_half", "extra_time")


@cache
def sheets():
    book = {}
    for r in json.loads(_SOURCE.read_text()):
        key = r["match"]
        final, regular, extra, penalties = results._line(r["result"])
        date.fromisoformat(r["date"])
        if (set(r) - {"match", "season", "date", "competition", "clubs", "archive", "cup", "fixture",
                      "half", "result", "clocks", "sources", "ties", "staff_bookings"}
                or not key or key in book or not r["clocks"] or not r["sources"]
                or not all(results._reference(link) for link in r["sources"])
                or not (r["competition"] or r.get("archive") or r.get("cup"))
                or bool(r.get("archive")) != bool(r.get("fixture")) or r.get("archive") and r.get("cup")
                or len(r["clubs"]) != 2 or not all(r["clubs"]) or len(set(r["clubs"])) != 2
                or len(r["half"]) != 2 or None in regular or extra != final):
            raise ValueError("Invalid fixture for a reviewed clock")
        seen = {}
        for row in r["clocks"]:
            kind, side, actor, partner, minute, second, period, *replaced = row
            signature = kind, side, actor, partner, minute
            if (kind not in halves.EVENTS or side not in ("home", "away") or not actor or actor == partner
                    or (kind == "substitution") != bool(partner) or signature in seen
                    or type(minute) is not int or minute < 0 or type(second) is not int or not 0 <= second < 60
                    or period not in _PERIODS or len(replaced) > 1
                    or any(p not in _PERIODS or p == period for p in replaced)):
                raise ValueError("Ambiguous event clock")
            seen[signature] = row
        # A tie is additional evidence of order only. All participants and
        # the minute and phase must be known, even for an interval change.
        groups = set()
        for group in r.get("ties", []):
            slot = set()
            keys = set()
            for event in group:
                kind, side, actor, partner, minute, second, phase = event
                signature = tuple(event[:5])
                staff_card = (kind == "yellow_card" and actor is None and partner is None
                              and [side, minute, second, phase] in r.get("staff_bookings", ()))
                if (kind not in halves.EVENTS or side not in ("home", "away")
                        or not staff_card and (not actor or actor == partner)
                        or (kind == "substitution") != bool(partner) or signature in keys
                        or type(minute) is not int or minute < 90 or type(second) is not int or not 0 <= second < 60
                        or phase not in _PERIODS or seen.get(signature, event)[:7] != event):
                    raise ValueError("Invalid reviewed order")
                keys.add(signature)
                slot.add((minute, phase))
            if len(keys) < 2 or len(slot) != 1 or slot & groups:
                raise ValueError("Ambiguous reviewed order")
            groups.update(slot)
        staff = set()
        for side, minute, second, phase in r.get("staff_bookings", []):
            if (side not in ("home", "away") or type(minute) is not int or minute < 0
                    or type(second) is not int or not 0 <= second < 60 or phase not in _PERIODS
                    or (side, minute) in staff
                    or any(k == "yellow_card" and (t, m) == (side, minute) for k, t, _, _, m in seen)):
                raise ValueError("Ambiguous staff booking")
            staff.add((side, minute))
        book[key] = r | {"result": (final, regular, extra, penalties)}
    # A conversion is already tied to the complete scorer list. Derive its
    # clock here so the two readers and the explicit repair use one source.
    for key, report in reviewed_own_goals.reports().items():
        if not report.get("scored_penalties"):
            continue
        fixture = {name: report[name] for name in ("match", "date", "competition", "clubs", "half", "cup")
                   if name in report}
        fixture["season"] = int(report["season"][:4])
        fixture["result"] = tuple(tuple(report[k] or (None, None)) for k in ("final", "regular", "final", "penalties"))
        sheet = book.setdefault(key, dict(fixture, sources=report["sources"], clocks=[]))
        if any(sheet.get(k) != v for k, v in fixture.items()) or sheet.get("cup") != report.get("cup"):
            raise ValueError("Mismatched conversion report")
        # Include the complete underlying evidence, including its sources and
        # original seconds, in the same approval as the actual edits.
        sheet["goal_report"] = report
        for side, actor, minute, second, period in report["goals"]:
            if [side, actor, minute, second] not in report["scored_penalties"]:
                continue
            row = ["goal", side, actor, None, minute, second, period]
            existing = next((c for c in sheet["clocks"] if c[:5] == row[:5]), None)
            if existing is None:
                sheet["clocks"].append(row)
            elif existing != row:
                raise ValueError("Conflicting conversion clock")
    untimed_goals.include(book)
    return book


class Clock(NamedTuple):
    second: int
    phase: str
    previous: str | None = None
    order: int | None = None


def _bind(conn, changes, *, replayed=None):
    rows = {c.mid: c.sheet["clocks"] for c in changes}
    if replayed is not None:
        # A first load can identify every goal before either substitute has a
        # player link. Require both links as soon as the change is on the match.
        for c in changes:
            prior = {(e.kind, e.team, e.minute) for e in replayed.get(c.mid, ())}
            rows[c.mid] = [r for r in rows[c.mid] if r[0] == "goal"
                           or (r[0], c.home if r[1] == "home" else c.away, r[4]) in prior]
    players = {("player", key) for group in rows.values() for row in group for key in row[2:4] if key}
    players.update(("player", k) for c in changes for g in c.sheet.get("ties", ())
                   for event in g for k in event[2:4] if k)
    players.update(("player", g[1]) for c in changes for g in c.sheet.get("untimed", ()))
    players.update(("team", k) for c in changes if "untimed" in c.sheet for k in c.sheet["clubs"])
    owners = reviewed_own_goals.confirmed_owners(conn, players)
    def resolve(c, group, *, ordered=False):
        bound = {}
        for kind, side, actor, partner, minute, *stamp in group:
            player, other = (owners.get(("player", k)) for k in (actor, partner))
            key = kind, c.home if side == "home" else c.away, player, other, minute
            if (not player and not (ordered and actor is None)
                    or partner and (not other or player == other) or key in bound):
                return None
            bound[key] = Clock(*stamp, order=len(bound) if ordered else None)
        return bound

    out, ties = {}, {}
    for c in changes:
        if "untimed" in c.sheet:
            if goals := untimed_goals.bind(c.sheet, owners):
                out[c.mid] = goals
            continue
        lookup = resolve(c, rows[c.mid])
        if lookup is None:
            continue
        for side, minute, second, phase in c.sheet.get("staff_bookings", ()):
            team = c.home if side == "home" else c.away
            lookup["yellow_card", team, None, None, minute] = Clock(second, phase)
        out[c.mid] = lookup
        if c.sheet.get("ties"):
            ties[c.mid] = [pair for g in c.sheet["ties"] if (pair := resolve(c, g, ordered=True))]
    return out, ties


def _tie_positions(groups, stored, facts, phases, added=()):
    """Reorder just the seats of a fully identified same-minute group.

    A time at a restart can be lower than the preceding stoppage clock.
    Never extrapolate this ordering to a missing actor or another minute.
    """
    seats, witnessed = {}, {}
    for group in groups:
        minute = next(iter(group))[-1]
        phase = next(iter(group.values())).phase
        rows = [e for e, p in zip(stored, phases, strict=True) if e.minute == minute and p in (None, phase)]
        if len(rows) != len(group) or any(e.seq in added for e in rows):
            continue
        keys = {(e.kind, e.scorer(facts), e.player, e.related, e.minute): e for e in rows}
        if keys.keys() != group.keys() or any(e.period != phase and e.period is not None for e in rows):
            continue
        if any(e.minute == minute and p is None for e, p in zip(stored, phases, strict=True)):
            continue
        seats.update((keys[k].seq, slot.seq) for k, slot in zip(group, rows, strict=True))
        witnessed.update(group)
    return seats, witnessed


def _named_cards(conn, sid, games):
    """The staff report cannot stand in for a named, as yet unlinked player."""
    staff = {(c.mid, c.home if side == "home" else c.away, minute)
             for c in games for side, minute, *_ in c.sheet.get("staff_bookings", ())}
    if not staff:
        return set()
    return {row[0] for row in conn.execute(
        """SELECT match_id,team_id,minute FROM core.match_events
           WHERE season_id=%s::smallint AND match_id=ANY(%s) AND event_type='yellow_card'
             AND player_id IS NULL AND player_name IS NOT NULL""",
        (sid, sorted({m for m, *_ in staff}))) if row in staff}


def _raw_order_agrees(raw, lookup, row, partner, stamp):
    """Compare like actors and both minute conventions, including the break at 105."""
    for kind, team, player, minute, code, sec in raw.late_actions or ():
        if halves.ACTIONS[kind] != halves.EVENTS[row.kind] or minute not in (row.minute, row.minute - 1):
            continue
        if player is not None and player not in (row.player, partner):
            continue
        if player is None and team != row.team:
            continue
        if (team != row.team or player is None and row.player is not None
                or sec != stamp.second or halves.PERIODS.get(code) != stamp.phase):
            return False
        if code in (3, 4):
            # A lower clock after a higher one in the same minute proves
            # a restart. Neither half can move through the other.
            for key, other in lookup.items():
                if key[-1] != row.minute or other.phase != stamp.phase or other.order is None:
                    continue
                if (code == 4 and stamp.order < other.order and sec > other.second
                        or code == 3 and stamp.order > other.order and sec < other.second):
                    return False
    return True


def place(lookup, rows, partners, *, raw=None, added=(), shots=()):
    """Keep unknown, unreviewed minutes unknown. Never borrow another actor's clock."""
    seen = set()
    placed = list(rows)
    ordered = {(k[-1], stamp.phase) for k, stamp in lookup.items() if stamp.order is not None}
    counts = Counter((halves.EVENTS.get(r.kind), r.team, r.minute) for r in rows) if raw else {}
    for i, (row, partner) in enumerate(zip(rows, partners, strict=True)):
        key = row.kind, row.team, row.player, partner, row.minute
        stamp = lookup.get(key)
        if stamp is None:
            # A new event has no assigned seat in this reviewed sequence.
            if any(row.minute == m and row.period in (None, p) for m, p in ordered):
                return None
            continue
        if (key in seen or i in added or row.second is not None and row.second != stamp.second
                or row.period not in (None, stamp.phase, stamp.previous)):
            return None
        if row.player is None:
            # Only a staff card can have this key. Another booking on the
            # same side at that minute would make the account ambiguous.
            if sum((r.kind, r.team, r.minute) == (row.kind, row.team, row.minute) for r in rows) != 1:
                return None
            if raw and any(halves.PERIODS.get(code) != stamp.phase
                           for minute in (row.minute - 1, row.minute, row.minute + 1)
                           for code in raw.actions.get((halves.EVENTS[row.kind], "team", row.team, minute), ())):
                return None
        if raw:
            direct = raw.event(row.kind, row.team, row.player, partner, row.minute, counts)
            if direct is not None and halves.PERIODS.get(direct) != stamp.phase:
                return None
            if stamp.order is not None and not _raw_order_agrees(raw, lookup, row, partner, stamp):
                return None
            # RawHalves.event returns None for both absent and contradictory
            # clocks. Check both players of a substitution before accepting it.
            if any(halves.PERIODS.get(code) != stamp.phase
                   for who in (row.player, partner) if who is not None
                   for minute in (row.minute - 1, row.minute, row.minute + 1)
                   for code in raw.actions.get((halves.EVENTS[row.kind], "player", who, minute), ())):
                return None
        if row.kind == "goal" and any(
                (team, player, minute) == (row.team, row.player, row.minute)
                and second in (None, stamp.second) and phase != stamp.phase
                for team, player, minute, second, phase in shots):
            return None
        seen.add(key)
        placed[i] = row._replace(period=stamp.phase)
    return placed if len(seen) == len(lookup) else None


def matches_scores(rows, facts, settled=None):
    """Recheck the credited teams and cumulative score at each whistle."""
    totals = Counter()
    goals = []
    for i, row in enumerate(rows):
        if row.kind != "goal":
            continue
        if settled is not None:
            goals.append((settled.halves[i], settled.teams[i]))
        else:
            goals.append((row.period, halves.other_side(row.team, facts) if row.own else row.team))
    for phase, expected in zip(_PERIODS, (facts.at_break, facts.at_90, facts.final)):
        totals.update(team for period, team in goals if period == phase)
        if (totals[facts.home], totals[facts.away]) != expected:
            return False
    return len(goals) == sum(facts.final)


class Penalty(NamedTuple):
    original: int
    seq: int
    team: int
    player: int
    minute: int | None
    before: bool | None


def plan(conn, changes, held, *, lock, replay=False):
    """The published result must already be exact, including the half-time split."""
    lookup, ties = ({}, {}) if replay else _bind(conn, changes)
    grouped = defaultdict(dict)
    for c in changes:
        grouped[c.sid][c.mid] = c
    events, penalties = {}, {}
    for sid, games in sorted(grouped.items()):
        mids = sorted(games)
        if lock:
            results._lock_events(conn, sid, mids)
        added = set()
        stored = halves._events(conn, sid, mids, added_time=added)
        if replay:
            lookup, ties = _bind(conn, games.values(), replayed=stored)
        facts = halves.facts_of(conn, mids)
        reviews = reviewed_own_goals.load(conn, mids, facts)
        marked = [m for m, r in reviews.items() if r and r.scored_penalties]
        unclocked = [mid for mid, c in games.items() if "untimed" in c.sheet]
        evidence = halves._own_goal_evidence(conn, sid, mids if reviews else unclocked) if reviews or unclocked else {}
        reports = match_reports.load(conn, sid, unclocked) if unclocked else {}
        scorers = {("player", a.player) for group in reports.values() for a in group if a.kind == "goal" and a.player}
        owners = reviewed_own_goals.confirmed_owners(conn, scorers, provider="transfermarkt")
        flags = {(mid, seq): value for mid, seq, value in conn.execute(
            """SELECT match_id,seq,is_penalty FROM core.match_events
               WHERE season_id=%s::smallint AND match_id=ANY(%s) AND event_type='goal'""",
            (sid, marked))} if marked else {}
        plain = defaultdict(dict)
        if unclocked and not replay:
            for mid, seq, flag in conn.execute(
                    """SELECT match_id,seq,is_penalty FROM core.match_events
                       WHERE season_id=%s::smallint AND match_id=ANY(%s) AND event_type='goal'
                         AND source_minute IS NULL AND minute_added IS NULL AND player_name IS NULL
                         AND score_disagreement IS NULL""", (sid, unclocked)):
                plain[mid][seq] = flag
        raw = halves._stored_actions(conn, sid, mids, lock=lock)
        shots = defaultdict(list)
        for mid, *shot in conn.execute(
                """SELECT match_id,team_id,player_id,minute,second,period::text FROM core.shots
                   WHERE season_id=%s::smallint AND match_id=ANY(%s) AND outcome='goal' AND period IS NOT NULL""",
                (sid, mids)):
            shots[mid].append(shot)
        # A printed running score, a different source or a provisional duration
        # require a separate review. A receipt here can change none of them.
        eligible = {mid for mid, in conn.execute(
            """SELECT m.id FROM core.matches m JOIN ops.family_provenance f ON f.match_id=m.id
               WHERE m.id=ANY(%s) AND m.season_id=%s::smallint AND m.computed_extra_time IS NULL
                 AND f.provider='opta' AND f.family='summary'
                 AND NOT EXISTS (SELECT 1 FROM core.match_redirects x WHERE x.match_id=m.id)
                 AND NOT EXISTS (SELECT 1 FROM core.match_events e
                     WHERE e.season_id=%s::smallint AND e.match_id=m.id
                       AND (e.score_home IS NOT NULL OR e.score_away IS NOT NULL OR e.score_disagreement))""",
            (mids, sid, sid))}
        eligible -= _named_cards(conn, sid, games.values())
        for mid, c in games.items():
            game, original = facts[mid], stored.get(mid, [])
            if mid not in eligible or mid not in lookup or not original and not replay:
                held[c.key] = "clock_identity"
                continue
            if "untimed" in c.sheet:
                # This report identifies every original goal without a clock.
                # It cannot overrule new actions, scoring attempts, or a timed list.
                goals = lookup[mid]
                if ((sid, mid) in raw or shots[mid] or mid in reviews or mid in evidence
                        or mid in reports and not untimed_goals.agrees(goals, reports[mid], c.home, owners)):
                    held[c.key] = "clock"
                    continue
                if replay:
                    # The locked list is checked against the incoming rows in
                    # reviewed_replays.permits, including any subsequent real times.
                    continue
                pairs = untimed_goals.project(goals, original, game, plain[mid])
                if pairs is None:
                    held[c.key] = "clock"
                elif pairs:
                    events.setdefault(sid, {})[mid] = pairs
                    pending = [Penalty(old.seq, new.seq, g.team, g.player, None, plain[mid][old.seq])
                               for (old, new), g in zip(pairs, goals, strict=True)
                               if g.penalty and not plain[mid][old.seq]]
                    if pending:
                        penalties[mid] = pending
                continue
            rows = [halves.Row(e.kind, e.minute, None, e.scorer(game), e.player, e.period, own=bool(e.own))
                    for e in original]
            partners = [e.related for e in original]
            if replay:
                # The reader has verified the full incoming list of goal keys and seconds.
                # Also check its new goals against the raw clocks on an empty or partial
                # history. These rows serve validation only, never the in-place repair.
                review = reviews.get(mid)
                if not review or not review.scored_penalties:
                    held[c.key] = "clock_identity"
                    continue
                present = {(r.team, r.player, r.minute) for r in rows if r.kind == "goal"}
                for team, player, minute in review.periods.keys() - present:
                    rows.append(halves.Row("goal", minute, team=team, player=player))
                    partners.append(None)
            assigned = place(lookup[mid], rows, partners, raw=raw.get((sid, mid)), shots=shots[mid],
                             added={i for i, e in enumerate(original) if (mid, e.seq) in added})
            if assigned and mid in reviews:
                review = reviews[mid]
                assigned = review.place(assigned, evidence[mid]) if review else None
            if not assigned or not matches_scores(assigned, game):
                held[c.key] = "clock"
                continue
            if replay:
                continue
            settled = halves.Settled([r.period for r in assigned],
                                     [halves.other_side(r.team, game) if r.own else r.team for r in assigned],
                                     {i for i, r in enumerate(assigned) if r.own}, None)
            seats, witnessed = _tie_positions(ties.get(mid, ()), original, game, settled.halves,
                                               {seq for key, seq in added if key == mid})
            if witnessed and not place(witnessed, assigned, partners, raw=raw.get((sid, mid)), shots=shots[mid]):
                held[c.key] = "clock"
                continue
            pairs = halves._seat(original, settled, appended=False, seats=seats)
            if mid in marked:
                # The goal may change place in the same transaction. The preview
                # must commit to its original place and its new one.
                moved = {old.seq: new.seq for old, new in pairs}
                conversions = reviews[mid].scored_penalties
                pending = [Penalty(v.seq, moved.get(v.seq, v.seq), v.team, v.player, v.minute, flags[mid, v.seq])
                           for v in original if v.kind == "goal" and (v.team, v.player, v.minute) in conversions
                           and flags[mid, v.seq] is not True]
                if pending:
                    penalties[mid] = pending
            if pairs or mid in penalties:
                events.setdefault(sid, {})[mid] = pairs
    return events, penalties


def held_replays(conn, selected, *, lock):
    """Revalidate the same fixture, event and shot checks on a file replacement."""
    if not selected:
        return set()
    changes, held, _ = results._plan(conn, {key: sheets()[key] for key in selected.values()}, False)
    plan(conn, changes, held, lock=lock, replay=True)
    return selected.keys() - {c.mid for c in changes if c.key not in held and selected.get(c.mid) == c.key}


def mark_penalties(conn, sid, mid, pending):
    for p in pending:
        updated = conn.execute(
            """UPDATE core.match_events SET is_penalty=true,updated_at=now()
               WHERE season_id=%s::smallint AND match_id=%s AND seq=%s AND event_type='goal'
                 AND team_id=%s AND player_id=%s AND minute IS NOT DISTINCT FROM %s::smallint AND NOT coalesce(is_own_goal,false)
                 AND is_penalty IS NOT DISTINCT FROM %s AND is_penalty IS NOT TRUE""",
            (sid, mid, p.seq, p.team, p.player, p.minute, p.before))
        if updated.rowcount != 1:
            raise RuntimeError("The reviewed penalty changed")


def published(conn, sid, mids, facts, *, seats=None, sequences=None):
    """A replay may carry forward an approved period only on the same published sheet."""
    ids = [m for m in mids if facts[m].extra]
    if not ids:
        return {}
    candidates = {key: r for key, r in sheets().items()
                  if r["season"] == sid and ("untimed" not in r or sequences is not None)}
    if not candidates:
        return {}
    keys = [k for k, in conn.execute(
        """SELECT provider_key FROM core.provider_ids k WHERE provider='opta' AND entity_type='match'
             AND is_current AND entity_id=ANY(%s) AND provider_key=ANY(%s)
             AND NOT EXISTS (SELECT 1 FROM core.match_redirects x WHERE x.match_id=k.entity_id)""",
        (ids, list(candidates)))]
    if not keys:
        return {}
    changes, _, _ = results._plan(conn, {k: candidates[k] for k in keys}, False)
    sequences_only = {c.mid for c in changes if "untimed" in c.sheet}
    bound, ties = _bind(conn, changes)
    for mid in _named_cards(conn, sid, changes):
        bound.pop(mid, None)
    added = set()
    stored = halves._events(conn, sid, sorted(bound), added_time=added) if bound else {}
    out = {}
    for mid, lookup in bound.items():
        if mid in sequences_only:
            # An independently reviewed order is stronger than clock sorting,
            # even if all the missing minutes have since been filled in.
            if untimed_goals.published(lookup, stored.get(mid, ())):
                sequences.add(mid)
            continue
        present = Counter((e.kind, e.scorer(facts[mid]), e.player, e.related, e.minute, e.period)
                          for e in stored.get(mid, ()))
        if all(present[(*key, stamp.phase)] == 1 for key, stamp in lookup.items()):
            positions = {}
            if mid in ties:
                positions, witnessed = _tie_positions(ties[mid], stored[mid], facts[mid], [e.period for e in stored[mid]],
                                                      {seq for match, seq in added if match == mid})
                lookup.update(witnessed)
            if seats is not None:
                seats[mid] = positions
            out[mid] = lookup
    return out


def repair(conn, **options):
    return results.repair(conn, **options, clocks=True)
