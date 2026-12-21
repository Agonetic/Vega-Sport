"""Operator-only masked replay. No production IDs, keys or names leave the worker.

Use the same independent lineup query, positive shirt and name rules as
reconciliation. Restrict spelling to a declared PitchAPI source: canonical
names may have been enriched from Opta. For teams each prediction can see
the opposing anchor, never its own binding or the bound match ID. Player
predictions use a known match and team, never a player binding. Only then
compare with unchanged non-Reep keys from the sealed pre-cutover registry.

This measures recovery of known links on a restricted overlap. It cannot
establish accuracy on unseen entrants or prove the registry itself correct.
No Transfermarkt membership, biography date or derived squad ID is a label.
"""

from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import date, timedelta, timezone

import pyarrow.parquet as pq

from ..sources import normalize
from .catalog import parse_date, safe_smallint, safe_str
from .native_identity import LINEUP_SQL, _identity_holds, _latest, pitch_player_spellings
from .native_schedule import CALENDAR_LIMIT, HISTORY_DAYS, PARENTS_PER_SEASON, historical_schedule
from .ownership import _names_match_strict
from .reconcile import (
    _is_abbreviated_player_name,
    _name_tokens,
    _name_keys,
    _native_compatible_spellings,
    _valid_same_shirt,
)

_DAYS = 90
_MAX_GAMES = 4096
_MAX_MEMBERS = 150_000
_MAX_OBSERVATIONS = 300_000
_BATCH = 8192
_LIMITS = dict(
    lookback_days=_DAYS,
    club_lookback_days=HISTORY_DAYS,
    h2h_parents_per_season=PARENTS_PER_SEASON,
    calendar_results=CALENDAR_LIMIT,
    fixtures_per_season=_MAX_GAMES,
    memberships=_MAX_MEMBERS,
    observations=_MAX_OBSERVATIONS,
    observations_per_player=25,
    distinct_opponents_required=2,
)


def _records(path, required, optional=()):
    file = pq.ParquetFile(path)
    if not set(required).issubset(file.schema_arrow.names):
        raise ValueError("NATIVE_VALIDATION_SCHEMA")
    columns = [*required, *(c for c in optional if c in file.schema_arrow.names)]
    for batch in file.iter_batches(batch_size=_BATCH, columns=columns, use_threads=False):
        yield batch.to_pydict()


def _chunks(items):
    items = sorted(items)
    for offset in range(0, len(items), 512):
        yield items[offset : offset + 512]


def _labels(conn, kind, keys):
    """Only sealed, unchanged, current, unheld Opta and PitchAPI bindings."""
    holds = _identity_holds(conn, kind)
    labels = {}
    for chunk in _chunks(keys):
        for key, owner, pitch in conn.execute(
            """
            SELECT o.provider_key,o.entity_id,p.provider_key
            FROM core.provider_ids o
            JOIN ops.identity_baseline_keys b USING(entity_type,provider,provider_key,entity_id)
            JOIN core.provider_ids p ON p.entity_type=o.entity_type AND p.entity_id=o.entity_id
                AND p.provider='pitchapi' AND p.is_current
            JOIN ops.identity_baseline_keys ref ON
                (ref.entity_type,ref.provider,ref.provider_key,ref.entity_id)
                =(p.entity_type,p.provider,p.provider_key,p.entity_id)
            WHERE o.entity_type=%s AND o.provider='opta' AND o.is_current AND o.provider_key=ANY(%s::text[])
              AND b.is_current AND ref.is_current AND NOT b.withheld AND NOT ref.withheld
              AND NOT EXISTS (SELECT 1 FROM ops.provider_links l WHERE l.entity_type=o.entity_type
                              AND l.entity_id=o.entity_id AND l.rule='reep_bridge')
              AND NOT EXISTS (SELECT 1 FROM ops.reep_links l WHERE l.entity_type=o.entity_type
                              AND l.entity_id=o.entity_id)
              AND NOT EXISTS (SELECT 1 FROM ops.native_identity_additions a WHERE a.entity_type=o.entity_type
                              AND a.provider=o.provider AND a.provider_key=o.provider_key)
            """,
            (kind, chunk),
        ):
            if not holds.blocked(key, owner) and ("pitchapi", pitch) not in holds.provider_keys:
                labels[key] = owner
    return labels


def _spellings(conn, kind, ids):
    """PitchAPI-only candidate pool, including owners without an Opta key."""
    holds = _identity_holds(conn, kind)
    names = defaultdict(set)
    for chunk in _chunks(ids):
        for entity, pitch, name in conn.execute(
            """
            SELECT p.entity_id,p.provider_key,n.name FROM core.provider_ids p
            JOIN core.entity_names n ON n.entity_type=p.entity_type AND n.entity_id=p.entity_id
                AND n.source='pitchapi'
            WHERE p.entity_type=%s AND p.provider='pitchapi' AND p.is_current
              AND p.entity_id=ANY(%s::int[])
              AND NOT EXISTS (SELECT 1 FROM ops.identity_blocked_entities b
                              WHERE b.entity_type=p.entity_type AND b.entity_id=p.entity_id)
            """,
            (kind, chunk),
        ):
            if ("pitchapi", pitch) not in holds.provider_keys:
                names[entity].add(name)
    return names


_GAMES = """
    SELECT m.id,m.match_date,m.home_team_id,m.away_team_id,m.home_score,m.away_score,
           m.source='pitchapi', p.provider_key, o.provider_key
    FROM core.matches m
    JOIN core.provider_ids p ON p.entity_type='match' AND p.entity_id=m.id
        AND p.provider='pitchapi' AND p.is_current
    LEFT JOIN core.provider_ids o ON o.entity_type='match' AND o.entity_id=m.id
        AND o.provider='opta' AND o.is_current
    WHERE m.season_id=%s::smallint AND m.status='finished' AND m.match_date BETWEEN %s AND %s
      AND m.home_score IS NOT NULL AND m.away_score IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM core.match_redirects r WHERE r.old_match_id=m.id)
    ORDER BY m.match_date DESC,m.id DESC LIMIT %s
"""


def _games(conn, start, end, seasons, evidence):
    holds = _identity_holds(conn, "match")
    schedule = defaultdict(set)
    by_key, clubs = {}, set()
    # Do not let a conflicting direct observation and H2H meeting both vote.
    results = defaultdict(set)
    calendar_names = {}
    for day, home, away, hs, vs in historical_schedule(conn, end, metrics=evidence, spellings=calendar_names):
        results[day, min(home,away), max(home,away)].add((home,away,hs,vs))
    for season in sorted(seasons):
        for mid, day, home, away, hs, vs, independent, pitch, key in conn.execute(
            _GAMES, (season, start, end, _MAX_GAMES)
        ):
            if holds.blocked(key, mid) or ("pitchapi", pitch) in holds.provider_keys:
                continue
            if independent and home and away and home != away:
                results[day, min(home,away), max(home,away)].add((home,away,hs,vs))
            if key:
                by_key[key] = (season, mid, day, home, away, hs, vs)
    conflicts = 0
    for (day, _, _), pairs in results.items():
        if len(pairs) != 1:
            conflicts += 1
            continue
        home, away, hs, vs = next(iter(pairs))
        schedule[day, hs, vs, 0, away].add(home)
        schedule[day, hs, vs, 1, home].add(away)
        clubs.update((home, away))
    evidence.update(schedule_conflicts=conflicts, independent_results=len(results)-conflicts)
    names = _spellings(conn, "team", clubs)
    for team in clubs.intersection(calendar_names):
        names[team].update(calendar_names[team])
    return schedule, by_key, names


def _unique(options):
    counts = Counter(target for values in options.values() for target in values)
    selected = {}
    ambiguous = set()
    for key, values in options.items():
        if len(values) > 1 or any(counts[v] > 1 for v in values):
            ambiguous.add(key)
        elif values:
            selected[key] = next(iter(values))
    return selected, ambiguous


def _fixtures(path, start, end, clubs, references, schedule, games, names, evidence):
    # The reference read for a vote is exclusively the opponent. In
    # particular there is no lookup from the raw fixture ID to a team vote.
    votes, matched, seen = defaultdict(set), {}, set()
    opponents = defaultdict(set)
    aliases, cores, raw_names = defaultdict(set), defaultdict(list), defaultdict(Counter)
    for candidate, spellings in names.items():
        for spelling in spellings:
            tokens, core, forms = _name_keys(spelling)
            for name in tokens:
                aliases[name].add(candidate)
            if core:
                cores[core].append((candidate, forms))
    required = (
        "match_id",
        "home_team_id",
        "away_team_id",
        "match_date",
        "home_team",
        "away_team",
        "home_score",
        "away_score",
    )
    for cols in _records(path, required):
        for i, raw_day in enumerate(cols["match_date"]):
            day = parse_date(raw_day)
            if not day or not start <= day <= end:
                continue
            hs, vs = (safe_smallint(cols[k][i]) for k in ("home_score", "away_score"))
            home, away = (safe_str(cols[k][i]) for k in ("home_team_id", "away_team_id"))
            if not home or not away or home == away or hs is None or vs is None:
                continue
            for side, key, opp, column in ((0, home, away, "home_team"), (1, away, home, "away_team")):
                if key not in clubs:
                    continue
                seen.add(key)
                name = safe_str(cols[column][i])
                if name:
                    raw_names[key][name] += 1
                rival = references.get(opp)
                if rival is not None:
                    for target in schedule.get((day, hs, vs, side, rival), ()):
                        votes[key].add(target)
                        opponents[key, target].add(rival)
            # This separate lookup is ONLY for the player holdout. Here the
            # two teams and the match are independent, known anchors.
            source = safe_str(cols["match_id"][i])
            game = games.get(source)
            if game and game[2:] == (day, references.get(home), references.get(away), hs, vs):
                matched[source] = (game[0], game[1], {home: game[3], away: game[4]})
    proposals, ambiguous, contenders = {}, set(), Counter()
    compatible_names = 0
    for key in seen:
        candidates = votes[key]
        if not raw_names[key]:
            contenders.update(candidates)
            continue
        spelling = raw_names[key].most_common(1)[0][0]
        tokens, core, forms = _name_keys(spelling)
        compatible = {target for name in tokens for target in aliases.get(name, ())}
        compatible.update(
            target
            for target, other in cores.get(core, ())
            if not forms or not other or other <= forms or forms <= other
        )
        # Count even a weak rival claim. Repeated matches or repeated rows
        # against a single opponent do not independently corroborate a club.
        compatible_names += int(bool(compatible & candidates))
        contenders.update(compatible | candidates)
        if len(compatible) > 1 or len(candidates) > 1:
            ambiguous.add(key)
        elif candidates and compatible == candidates:
            target = next(iter(candidates))
            if len(opponents[key,target]) >= _LIMITS["distinct_opponents_required"]:
                proposals[key] = target
    ambiguous.update(key for key,target in proposals.items() if contenders[target] > 1)
    selected = {key:target for key,target in proposals.items() if key not in ambiguous}
    evidence.update(
        clubs_with_votes=sum(bool(v) for v in votes.values()),
        distinct_opponent_votes=sum(len(v) for v in opponents.values()),
        clubs_with_compatible_vote=compatible_names,
        two_opponents_and_name=len(proposals),
    )
    return seen, (selected, ambiguous), matched


def _pitch(conn, games):
    ids = defaultdict(set)
    for sid, mid, *_ in games.values():
        ids[sid].add(mid)
    lineups = defaultdict(list)
    people = set()
    for sid, mids in ids.items():
        for chunk in _chunks(mids):
            for mid, team, pid, shirt in conn.execute(LINEUP_SQL, (sid, chunk)):
                lineups[mid, team].append((pid, shirt))
                people.add(pid)
    return lineups, pitch_player_spellings(conn, people)


def _observations(path, matched, pitch, roster):
    obs = defaultdict(dict)
    duplicates = set()
    total = 0
    for cols in _records(path, ("match_id", "team_id", "player_id", "shirt_number"), ("player_name",)):
        for i, raw in enumerate(cols["match_id"]):
            fixture = matched.get(raw)
            if not fixture:
                continue
            key = safe_str(cols["player_id"][i])
            team = fixture[2].get(cols["team_id"][i])
            pair = (fixture[1], team)
            if key not in roster or pair not in pitch:
                continue
            name = safe_str(cols["player_name"][i]) if "player_name" in cols else None
            value = (name, safe_smallint(cols["shirt_number"][i]))
            if pair in obs[key] and obs[key][pair] != value:
                duplicates.add(key)
            elif len(obs[key]) < 25:
                obs[key][pair] = value
                total += 1
                if total > _MAX_OBSERVATIONS:
                    raise ValueError("NATIVE_VALIDATION_OBSERVATION_LIMIT")
    return obs, duplicates


def _bios(path, samples):
    names = {}
    for cols in _records(path, ("player_id", "player_name"), ("first_name", "last_name")):
        for i, key in enumerate(cols["player_id"]):
            if key in samples:
                display = safe_str(cols["player_name"][i])
                first = safe_str(cols["first_name"][i]) if "first_name" in cols else None
                last = safe_str(cols["last_name"][i]) if "last_name" in cols else None
                names[key] = (display, f"{first} {last}" if first and last else display)
    return names


def _predict_players(samples, duplicates, bios, pitch, names):
    # No player registry lookup is available inside this prediction step.
    options = defaultdict(set)
    valid = set()
    for key, observations in samples.items():
        display, full = bios.get(key, (None, None))
        canonical = display or next((n for n, _ in observations.values() if n), None)
        positive = Counter()
        shared = Counter()
        veto = set()
        exact = set()
        for (mid, team), (raw, shirt) in observations.items():
            name = raw or canonical or ""
            for pid, other in pitch[mid, team]:
                aliases = names.get(pid, ())
                shared[pid] += 1
                same = _valid_same_shirt(shirt, other)
                if same or any(_names_match_strict(name, n) for n in aliases):
                    options[key].add(pid)
                if not same:
                    if shirt and other and shirt > 0 and other > 0:
                        veto.add(pid)
                    continue
                compatible = _native_compatible_spellings(name, full, aliases)
                if not compatible:
                    veto.add(pid)
                    continue
                positive[pid] += 1
                if (
                    not _is_abbreviated_player_name(canonical)
                    and len(_name_tokens(canonical or "")) >= 2
                    and any(normalize(canonical) == normalize(n) for n in compatible)
                ):
                    exact.add(pid)
        for pid, count in positive.items():
            if (
                pid not in veto
                and (count >= 2 or pid in exact)
                and shared[pid] * 4 >= len(observations) * 3
                and key not in duplicates
            ):
                valid.add((key, pid))
    chosen, ambiguous = _unique(options)
    return {k: p for k, p in chosen.items() if (k, p) in valid}, ambiguous | duplicates


def _score(cohort, seen, chosen, ambiguous, labels):
    eligible = cohort & set(labels)
    tested = eligible & set(chosen)
    correct = sum(chosen[k] == labels[k] for k in tested)
    return dict(
        cohort=len(cohort),
        eligible=len(eligible),
        observed=len(eligible & seen),
        ambiguous=len(eligible & ambiguous),
        abstained=len(eligible - tested),
        unscored_predictions=len(set(chosen) - eligible),
        tested=len(tested),
        correct=correct,
        wrong=len(tested) - correct,
    )


@dataclass(frozen=True, repr=False)
class _Snapshot:
    """Worker memory only. Never log the evidence or pass labels to player inference."""
    report: dict
    end: date
    clubs: set
    players: set
    anchors: dict
    schedule: dict
    games: dict
    names: dict
    lineups: dict
    actors: dict
    player_labels: dict


def _snapshot(conn):
    report = dict(
        ok=False,
        status="insufficient_evidence",
        limits=_LIMITS.copy(),
        method="masked_non_reep_registry_recovery",
        teams=_score(set(), set(), {}, set(), {}),
        players=_score(set(), set(), {}, set(), {}),
    )
    latest = _latest(conn)
    if not latest or not latest[4] or latest[2] > _MAX_MEMBERS:
        return {**report, "reason": "snapshot_missing_pending_or_over_limit"}
    if not conn.execute("SELECT EXISTS(SELECT 1 FROM ops.identity_baseline)").fetchone()[0]:
        return {**report, "reason": "missing_baseline"}
    stamp = latest[0]
    end = stamp.astimezone(timezone.utc).date()
    start = end - timedelta(days=_DAYS - 1)
    clubs, players, seasons = set(), set(), set()
    rows = conn.execute(
        """SELECT player_key,club_key,season_id,membership_type
                           FROM ops.native_squad_memberships WHERE observed_at=%s LIMIT %s""",
        (stamp, _MAX_MEMBERS + 1),
    ).fetchall()
    if len(rows) != latest[2]:
        return {**report, "reason": "incomplete_snapshot"}
    for player, club, sid, category in rows:
        if category == "club" and sid in (end.year - 1, end.year):
            players.add(player)
            clubs.add(club)
            seasons.add(sid)
    anchors = _labels(conn, "team", clubs)
    evidence = report["club_evidence"] = {}
    # Only the club comparison uses older meetings. The player anchors in
    # games are still selected from the original 90-day fixture window.
    schedule, games, names = _games(conn, start, end, seasons, evidence)
    # Read only bounded candidate fixtures. The verified Opta file will
    # subsequently narrow this set to exact two-sided fixture matches.
    lineups, actors = _pitch(conn, games)
    return _Snapshot(report, end, clubs, players, anchors, schedule, games, names, lineups, actors,
                     _labels(conn, "player", players))


def capture_native_validation(conn):
    """Capture a consistent view of the independent evidence and the answer key."""
    if conn.execute(
        "SELECT current_setting('transaction_read_only'),current_setting('transaction_isolation')"
    ).fetchone() != ("on", "repeatable read"):
        raise ValueError("NATIVE_VALIDATION_REQUIRES_READONLY_SNAPSHOT")
    return _snapshot(conn)


def validate_native(snapshot, *, fixtures_path, lineups_path, bio_path):
    """Evaluate the three verified files after releasing the read snapshot."""
    if isinstance(snapshot, dict):  # missing baseline or incomplete inputs
        return snapshot
    evidence = snapshot.report["club_evidence"].copy()
    report = {**snapshot.report, "club_evidence": evidence}
    end, clubs, players = snapshot.end, snapshot.clubs, snapshot.players
    seen, (chosen, ambiguous), matched = _fixtures(
        fixtures_path, end - timedelta(days=HISTORY_DAYS - 1), end,
        clubs, snapshot.anchors, snapshot.schedule, snapshot.games, snapshot.names, evidence
    )
    report["teams"] = _score(clubs, seen, chosen, ambiguous, snapshot.anchors)
    eligible = {mid for _, mid, _ in matched.values()}
    pitch = {pair: rows for pair, rows in snapshot.lineups.items() if pair[0] in eligible}
    people = {pid for rows in pitch.values() for pid, _ in rows}
    actors = {pid: forms for pid, forms in snapshot.actors.items() if pid in people}
    report.update(
        anchored_fixtures=len(matched),
        independent_lineups=len({m for m, _ in pitch}),
        snapshot_day=end.isoformat(),
        pitch_named_players=len(actors),
        pitch_named_clubs=len(snapshot.names),
    )
    samples, conflicts = _observations(lineups_path, matched, pitch, players)
    bios = _bios(bio_path, samples)
    predictions, ambiguous = _predict_players(samples, conflicts, bios, pitch, actors)
    # Reveal player labels only after the predictions have been frozen.
    report["players"] = _score(players, set(samples), predictions, ambiguous, snapshot.player_labels)
    outcomes = (report["teams"], report["players"])
    if any(r["wrong"] for r in outcomes):
        report.update(status="mismatch")
    elif all(r["tested"] > 0 for r in outcomes):
        report.update(ok=True, status="ok")
    return report
