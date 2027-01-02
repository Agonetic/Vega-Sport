"""Protect published evidence when Opta replays a reviewed result."""

from collections import Counter, defaultdict
from typing import NamedTuple

from . import reviewed_own_goals, reviewed_results, untimed_goals
from .catalog import safe_smallint, safe_str
from ..league_meetings import published_goal_keys


class Sheet(NamedTuple):
    events: Counter
    result: bool
    signed_goals: bool
    untimed: tuple = ()


class ClockSource:
    """Check the incoming file before a missing player link or second becomes NULL or zero."""

    def __init__(self):
        from . import reviewed_clocks
        self.reviewed = reviewed_clocks.sheets()
        self.staff = {}
        self.required = {}
        self.expected = {}
        for key, sheet in self.reviewed.items():
            if "untimed" in sheet:
                # Only a complete set of original keys can supply or improve these clocks.
                self.required[key] = {("goal", sheet["clubs"][side == "away"], actor, None)
                                      for side, actor, *_ in sheet["untimed"]}
                continue
            if not (sheet.get("staff_bookings") or sheet.get("ties")):
                continue
            clubs = sheet["clubs"]
            if sheet.get("staff_bookings"):
                self.staff[key] = {(clubs[side == "away"], m) for side, m, *_ in sheet["staff_bookings"]}
            required = {(kind, clubs[side == "away"], actor, partner, m): sec
                        for kind, side, actor, partner, m, sec, *_ in sheet["clocks"]}
            for team, minute, sec, _ in sheet.get("staff_bookings", ()):
                required["yellow_card", clubs[team == "away"], None, None, minute] = sec
            # A goals-only history can still receive a goals-only file.
            # A tie companion must match if present. The stored-event
            # comparison below prevents a file from dropping it.
            self.required[key] = set(required)
            self.expected[key] = required | {
                (kind, clubs[side == "away"], actor, partner, m): sec
                for group in sheet.get("ties", ()) for kind, side, actor, partner, m, sec, _ in group}
        self.keys = self.required.keys()
        self.held = set()
        self.seen = defaultdict(set)

    def observe(self, key, kind, cols, i):
        def field(name):
            return safe_str(cols[name][i]) if name in cols else None
        side = field("team_id")
        try:
            minute = safe_smallint(cols["minute"][i], strict_exact=True)
            second = safe_smallint(cols["second"][i], strict_exact=True) if "second" in cols else None
        except ValueError:
            self.held.add(key)
            return
        if kind == "yellow_card" and (side, minute) in self.staff.get(key, ()):
            if ("player_id" not in cols or any(field(n) for n in (
                    "player_id", "player_name", "player_off_id", "player_on_id",
                    "related_player_id", "assist_player_id", "player_off_name", "player_on_name"))):
                self.held.add(key)
        actor = field("player_off_id") if kind == "substitution" else field("player_id")
        partner = field("player_on_id") if kind == "substitution" else None
        if "untimed" in (sheet := self.reviewed[key]):
            signature = kind, side, actor, partner
            if kind != "goal":
                signature += (minute, second)
            season = sheet["season"]
            if (kind == "goal" and (signature not in self.required[key] or field("event_type") != "goal")
                    or side not in sheet["clubs"] or not actor or kind == "substitution" and not partner
                    or signature in self.seen[key] or minute is None or second is None
                    or not 0 <= second < 60 or not 0 <= minute <= 150
                    or "competition" in cols and field("competition") != sheet["competition"]
                    or "season" in cols and field("season") != f"{season}-{season + 1}"):
                self.held.add(key)
            self.seen[key].add(signature)
            return
        signature = kind, side, actor, partner, minute
        if signature in self.expected[key]:
            if self.expected[key][signature] != second or signature in self.seen[key]:
                self.held.add(key)
            self.seen[key].add(signature)
        elif any((k, t, m) == (kind, side, minute) for k, t, _, _, m in self.expected[key]):
            self.held.add(key)

    def permits(self, key):
        return key not in self.required or (key not in self.held and self.required[key] <= self.seen[key])


class Replays:
    """Keep the original player keys until the current match and its actors are checked."""

    def __init__(self):
        self.book = reviewed_results.reviewed_keys()
        self.clocks = ClockSource()
        self.actors = defaultdict(set)

    def goal(self, key, cols, i, player):
        if key in self.book and player is not None:
            self.actors[key].add((safe_str(cols["player_id"][i]), player))

    def sheets(self, conn, keys, own_reviews, *, lock):
        """The signed own-goal check covers goals, not substitutions or cards."""
        picked = {mid: (sid, key) for sid, mid, key, *_ in keys}
        applied = reviewed_results.applied(conn, [m for m, (_, k) in picked.items() if k in self.book])
        signed = {m for m in picked if own_reviews.get(m)}
        documented = {m for m, (_, k) in picked.items() if k in reviewed_own_goals.reports()}
        clocked = {m for m, (_, k) in picked.items() if k in self.clocks.reviewed}
        # A newly attached Opta key cannot reproduce the printed name, added time
        # or running score of a league report. Apply this to regular and repair reads.
        sources = conn.execute(
            """SELECT id,archive_key IS NOT NULL,source IN ('vega','open_matchday') FROM core.matches
               WHERE id=ANY(%s) AND (archive_key IS NOT NULL OR source IN ('vega','open_matchday'))""",
            (sorted(picked),)).fetchall()
        archives = {mid for mid, archive, _ in sources if archive}
        reports = published_goal_keys(conn, [mid for mid, _, own in sources if own])
        mids = sorted(applied | signed | archives | documented | clocked)
        if not mids:
            return dict.fromkeys(reports)
        actors = {mid: self.actors.get(picked[mid][1], ()) for mid in mids}
        names = {("player", key) for items in actors.values() for key, _ in items}
        protected = {m: {p for row in self.clocks.seen[k] for p in row[2:4] if p}
                     for m, (_, k) in picked.items() if k in self.clocks.keys}
        names.update(("player", p) for players in protected.values() for p in players)
        sequences = {m: self.clocks.reviewed[picked[m][1]] for m in clocked
                     if "untimed" in self.clocks.reviewed[picked[m][1]]}
        names.update(("team", k) for sheet in sequences.values() for k in sheet["clubs"])
        owners = reviewed_own_goals.confirmed_owners(conn, names)
        held = {mid for mid, items in actors.items() if any(owners.get(("player", k)) != p for k, p in items)}
        held.update(m for m, players in protected.items() if any(("player", p) not in owners for p in players))
        recheck = {m: picked[m][1] for m in signed if own_reviews[m].scored_penalties}
        recheck.update((m, picked[m][1]) for m in sequences)
        if recheck:
            from . import reviewed_clocks
            held.update(reviewed_clocks.held_replays(conn, recheck, lock=lock))
        # A reviewed score gives no authority over another provider's events.
        held.update(mid for mid, in conn.execute(
            """SELECT match_id FROM ops.family_provenance WHERE match_id=ANY(%s)
               AND family IN ('summary','events') AND provider<>'opta'
               UNION ALL SELECT match_id FROM core.archive_match_attestations WHERE match_id=ANY(%s)
               UNION ALL SELECT match_id FROM core.match_redirects WHERE match_id=ANY(%s)""",
            (mids, mids, sorted(clocked))))
        sheets = {mid: None if mid in held else Sheet(Counter(), mid in applied, mid in signed) for mid in mids}
        for mid, sheet in sequences.items():
            goals = untimed_goals.bind(sheet, owners)
            if mid in held or mid not in applied or not goals:
                sheets[mid] = None
                held.add(mid)
            else:
                sheets[mid] = sheets[mid]._replace(untimed=goals)
        by_season = defaultdict(list)
        for mid in mids:
            if mid not in held:
                by_season[picked[mid][0]].append(mid)
        for sid, ids in by_season.items():
            for mid, enriched, *event in conn.execute(
                """SELECT match_id, num_nonnulls(source_minute,minute_added,score_home,score_away,
                            player_name,score_disagreement)>0,
                          team_id,event_type::text,minute,period::text,player_id,related_player_id,
                          coalesce(is_own_goal,false),coalesce(is_penalty,false)
                   FROM core.match_events WHERE season_id=%s AND match_id=ANY(%s)
                   ORDER BY match_id,seq""" + (" FOR NO KEY UPDATE" if lock else ""), (sid, ids)):
                if mid in clocked and mid not in applied:
                    # The key alone cannot authorise replacing a stored list
                    # after a fixture or one of its anchors changed.
                    sheets[mid] = None
                elif enriched and (mid in archives or mid in documented or mid in clocked):
                    # The consolidated file cannot reproduce printed details.
                    sheets[mid] = None
                elif mid in documented and mid not in signed and event[1] == "goal" and any(event[-2:]):
                    # A provisional score may not yet qualify for the complete
                    # report. Never erase a credit already on the match.
                    sheets[mid] = None
                elif sheets[mid] is not None and (mid not in signed or event[1] != "goal" or event[-1]):
                    sheets[mid].events[tuple(event)] += 1
        for mid in (archives | documented | clocked) - applied - signed:
            if sheets[mid] is not None:
                del sheets[mid]
        return sheets | dict.fromkeys(reports)


def within_scores(goals, facts):
    """A missing goal can still arrive. A known period cannot gain more than its score."""
    counts = Counter()
    regular = Counter()
    for team, phase, minute in goals:
        if team not in (facts.home, facts.away):
            return False
        counts[team, phase] += 1
        # A shot near half-time may belong to either half. It still
        # counts towards the 90-minute score, without choosing a half.
        if phase is None and minute is not None and minute < 90:
            regular[team] += 1
    for i, team in enumerate((facts.home, facts.away)):
        half, normal, final, kicks = (pair[i] for pair in (facts.at_break, facts.at_90, facts.final, facts.penalties))
        first, second, extra, pens = (counts[team, p] for p in ("first_half", "second_half", "extra_time", "penalties"))
        if (pens > (kicks or 0) or first + second + extra + counts[team, None] > final
                or half is not None and first > half
                or normal is not None and (first + second + regular[team] > normal or extra > final - normal)
                or half is not None and normal is not None and second > normal - half):
            return False
    return True


def permits(sheets, mid, events, facts):
    """Accept an addition or an unambiguous missing detail. A replay has no
    licence to change the credited side, scorer or known period of a stored event.
    """
    if mid not in sheets:
        return True
    sheet = sheets[mid]
    if sheet is None or len(events) > 32767:
        return False
    if sheet.result and not within_scores(((e[2], e[5], e[4]) for e in events if e[3] == "goal"), facts):
        return False
    stored = sheet.events
    incoming = Counter(e[2:10] for e in events if not sheet.signed_goals or e[3] != "goal" or e[9])
    # Sequence numbers are reassigned by the file. Match exact occurrences first
    # so a named actor cannot also fill an anonymous goal at the same minute.
    additions = incoming - stored
    for old, count in (stored - incoming).items():
        possible = [new for new in additions if additions[new] >= count
                    and all(a is None or a == b for a, b in zip(old, new))]
        if len(possible) != 1:
            return False
        additions[possible[0]] -= count
    return True


def preserve_shots(conn, checked, rows, touched, facts):
    """A complete schema does not imply a complete list. Check each published
    attempt under the match lock before replacing its list and provenance.
    """
    if not checked:
        return rows
    ids = sorted(checked)
    held = {mid for mid, in conn.execute(
        """SELECT match_id FROM ops.family_provenance WHERE match_id=ANY(%s)
           AND family IN ('summary','shots') AND provider<>'opta'
           UNION ALL SELECT match_id FROM core.archive_match_attestations WHERE match_id=ANY(%s)""", (ids, ids))}
    proposed = {}
    goals = defaultdict(list)
    for row in rows:
        mid, team, key, period = row[1], row[3], row[4], row[5]
        if mid not in checked:
            continue
        game = facts[mid]
        if not key or (mid, key) in proposed or team not in (game.home, game.away):
            held.add(mid)
            continue
        proposed[mid, key] = row
        if row[15] != "goal":
            continue
        if row[19]:
            team = game.away if team == game.home else game.home
        goals[mid].append((team, period, row[6]))
    held.update(mid for mid, scorers in goals.items() if not within_scores(scorers, facts[mid]))
    seasons = defaultdict(list)
    for mid, sid in touched:
        if mid in checked and mid not in held:
            seasons[sid].append(mid)
    for sid, mids in seasons.items():
        for mid, key, name, actor, *old in conn.execute(
            """SELECT match_id,provider_shot_key,reported_player_name,reported_player_key,
                      team_id,period::text,minute,player_id,outcome::text,is_own_goal,second
               FROM core.shots WHERE season_id=%s AND match_id=ANY(%s)
               ORDER BY match_id,shot_no FOR NO KEY UPDATE""", (sid, sorted(mids))):
            row = proposed.pop((mid, key), None)
            if row is None:
                held.add(mid)
                continue
            new = (row[3], row[5], row[6], row[7], row[15], row[19], row[20])
            if any(value is not None and value != given for value, given in zip(old, new)):
                held.add(mid)
            if row[7] is None and ((name and not row[21]) or (actor and actor != row[23])):
                held.add(mid)
    if not held:
        return rows
    touched.difference_update([(m, s) for m, s in touched if m in held])
    return [r for r in rows if r[1] not in held]
