"""The half of an Opta event or shot (FAILURE_MODES.md section 21).

`opta_events.parquet` and `opta_shot_events.parquet` give a minute and no period. Between 45 and 60 the minute belongs
to either half, and only the raw files (`events_<competition>.parquet`) say which, in `period_id`.
"""

from collections import Counter, defaultdict
from pathlib import Path

from .catalog import infer_opta_shot_period, safe_bigint, safe_smallint, safe_str

PERIODS = {1: "first_half", 2: "second_half", 3: "extra_time", 4: "extra_time", 5: "penalties"}
ACTIONS = {13: "shot", 14: "shot", 15: "shot", 16: "goal", 17: "card", 18: "substitution", 19: "substitution"}
EVENTS = {"goal": "goal", "substitution": "substitution", "yellow_card": "card", "second_yellow": "card", "red_card": "card"}
_RANK = {"first_half": 1, "second_half": 3, "extra_time": 4, "penalties": 5}


def event_rank(period: str | None, minute: int | None) -> int:
    """Where an event stands in its match: an unknown half between the two, no minute first (PN-127)."""
    return _RANK.get(period, 0 if minute is None else 2)


def official_half(goals, score) -> str | None:
    """The half of all the goals of a match whose half is unknown, from its official score at the break (PN-132).

    `goals`: the (minute, period) of every goal; `score`: (home, away) at the break, then at the end.
    """
    played = [(minute, period) for minute, period in goals if period != "penalties"]
    if score is None or None in score or any(minute is None for minute, _p in played) or len(played) != score[2] + score[3]:
        return None
    missing = score[0] + score[1] - sum(period == "first_half" for _m, period in played)
    if missing == 0:
        return "second_half"
    return "first_half" if missing == sum(period is None for _m, period in played) else None


def with_official_goals(events, score) -> list[str | None]:
    """The periods of the (type, minute, period) of all the events of a match, the unknown goals settled by `score`."""
    half = official_half([(minute, period) for kind, minute, period in events if kind == "goal"], score)
    return [period or (half if kind == "goal" else None) for kind, _minute, period in events]


class RawHalves:
    """The periods of one match's raw shots, goals, cards and substitutions."""

    __slots__ = ("shots", "actions", "actors")

    def __init__(self):
        self.shots: dict[str, int | None] = {}
        self.actions: dict[tuple, set[int | None]] = defaultdict(set)
        self.actors: set[tuple] = set()

    def add(self, type_code, event_id, team, player, minute, period_code) -> None:
        kind = ACTIONS[type_code]
        if kind in ("shot", "goal") and event_id is not None:
            self.shots[str(event_id)] = period_code
        if kind == "shot" or minute is None:
            return
        if player is not None:
            self.actors.add((kind, player))
            self.actions[(kind, "player", player, minute)].add(period_code)
        if team is not None:
            self.actions[(kind, "team", team, minute)].add(period_code)

    def event(self, event_type, team, player, related, minute) -> str | None:
        """The period of an event, None when the raw file does not settle it (PN-125)."""
        kind = EVENTS.get(event_type)
        if kind is None or minute is None:
            return None
        actor = next((p for p in (player, related) if p is not None and (kind, p) in self.actors), None)
        who = ("team", team) if actor is None else ("player", actor)
        for at in (minute, minute - 1):  # some feeds print the minute being played, one above the clock
            codes = self.actions.get((kind, *who, at))
            if codes:
                return PERIODS.get(next(iter(codes))) if len(codes) == 1 else None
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

    Read it before the delete. A match without raw actions keeps nothing: its stored halves were guesses. A goal left
    unknown takes the half the official score at the break gives (PN-132).
    """

    def __init__(self, conn, pairs, table: str):
        bare = _without_raw(conn, pairs)
        self.known: dict[tuple, str | None] = {}
        self.scores: dict[int, tuple] = {}
        goals = defaultdict(list)
        if table == "match_events":
            self.scores = {mid: tuple(score) for mid, *score in conn.execute(
                "SELECT id, home_score_ht, away_score_ht, home_score, away_score FROM core.matches WHERE id = ANY(%s)",
                (sorted({m for _s, m in pairs}),)).fetchall()}
        for sid, mids in _by_season(pairs).items():
            if table == "shots":
                rows = conn.execute(
                    "SELECT match_id, provider_shot_key, period::text FROM core.shots WHERE season_id = %s AND match_id = ANY(%s)",
                    (sid, [m for m in mids if m not in bare])).fetchall()
                self.known.update({(mid, key): period for mid, key, period in rows})
                continue
            for mid, kind, minute, player, period in conn.execute(
                """SELECT match_id, event_type::text, minute, player_id, period::text
                   FROM core.match_events WHERE season_id = %s AND match_id = ANY(%s)""", (sid, mids)).fetchall():
                if mid in bare:
                    period = infer_opta_shot_period(minute)
                else:
                    for key in ((mid, kind, minute, player), (mid, kind, minute)):
                        self.known[key] = period if self.known.get(key, period) == period else None
                if kind == "goal":
                    goals[mid].append((minute, period))
        self.official = {mid: official_half(goals[mid], score) for mid, score in self.scores.items()}

    def _stored(self, mid, kind, minute, player, period) -> str | None:
        """The stored half of an event, by its player, else by its minute (its player may have changed); else `period`."""
        mine, any_player = (mid, kind, minute, player), (mid, kind, minute)
        return self.known.get(mine if mine in self.known else any_player) or period

    def event(self, mid, kind, minute, player, period) -> str | None:
        """The half of one event rewritten among the stored ones."""
        return self._stored(mid, kind, minute, player, period) or (self.official.get(mid) if kind == "goal" else None)

    def events(self, mid, rows) -> list[str | None]:
        """The halves of `rows`, the (type, minute, player, period) of all the events of a match rewritten whole."""
        return with_official_goals([(kind, minute, self._stored(mid, kind, minute, player, period))
                                    for kind, minute, player, period in rows], self.scores.get(mid))

    def shot(self, mid, key, period) -> str | None:
        return self.known.get((mid, key)) or period


def _settle_events(conn, sid, mids, halves, has_et, scores, dry_run, found) -> tuple[set[int], set[int], set[int]]:
    """(changed matches, matches to calculate again, players) of core.match_events."""
    by_match = defaultdict(list)
    for mid, *row in conn.execute(
        """SELECT e.match_id, e.seq, e.event_type::text, e.team_id, e.player_id, e.related_player_id, e.minute, e.period::text
           FROM core.match_events e
           JOIN ops.family_provenance p ON p.match_id = e.match_id AND p.family = 'events' AND p.provider = 'opta'
           WHERE e.season_id = %s AND e.match_id = ANY(%s)
           ORDER BY e.match_id, e.seq""", (sid, mids)).fetchall():
        by_match[mid].append(row)
    writes, calculate, players = [], set(), set()
    for mid, rows in by_match.items():
        raw = halves[(sid, mid)]
        known = [(kind, minute, raw.event(kind, team, player, related, minute) or infer_opta_shot_period(minute, has_et=has_et[mid]))
                 for _seq, kind, team, player, related, minute, _old in rows]
        settled = with_official_goals(known, scores[mid])
        found["official_goals"] += sum(period is not None and before is None for (_k, _m, before), period in zip(known, settled))
        new = [(seq, kind, minute, old, period, (player, related))
               for (seq, kind, _team, player, related, minute, old), period in zip(rows, settled)]
        order = sorted(new, key=lambda r: (event_rank(r[4], r[2]), -1 if r[2] is None else r[2], r[0]))
        for seat, (seq, kind, _minute, old, period, who) in zip((r[0] for r in rows), order):
            if period != old:
                found["events"] += 1
                found["unknown_events"] += period is None
            if period != old or seat != seq:
                writes.append((mid, seq, seat, period))
                players.update(p for p in who if p is not None)
                if kind == "goal" or "penalties" in (old, period):
                    calculate.add(mid)
    moved = [(mid, seq) for mid, seq, seat, _p in writes if seat != seq]
    if writes and not dry_run:
        # A seat is free only once its row has left it: the moving rows step aside below zero first.
        if moved:
            conn.execute(
                """UPDATE core.match_events e SET seq = -1 - e.seq
                   FROM unnest(%s::integer[], %s::smallint[]) AS n(mid, seq)
                   WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq""",
                ([m for m, _s in moved], [s for _m, s in moved], sid))
        conn.execute(
            """UPDATE core.match_events e SET seq = n.seat, period = n.period::core.period, updated_at = now()
               FROM unnest(%s::integer[], %s::smallint[], %s::smallint[], %s::text[]) AS n(mid, seq, seat, period)
               WHERE e.season_id = %s AND e.match_id = n.mid AND e.seq = n.seq""",
            ([w[0] for w in writes], [w[1] if w[1] == w[2] else -1 - w[1] for w in writes], [w[2] for w in writes],
             [w[3] for w in writes], sid))
    return {w[0] for w in writes}, calculate, players


def _settle_shots(conn, sid, mids, halves, has_et, dry_run, found) -> tuple[set[int], set[int], set[int]]:
    """(changed matches, matches with a kick that enters or leaves the shoot-out, players) of core.shots."""
    writes, kicks, players = [], set(), set()
    for mid, shot_no, key, player, minute, old in conn.execute(
        """SELECT s.match_id, s.shot_no, s.provider_shot_key, s.player_id, s.minute, s.period::text
           FROM core.shots s
           JOIN ops.family_provenance p ON p.match_id = s.match_id AND p.family = 'shots' AND p.provider = 'opta'
           WHERE s.season_id = %s AND s.match_id = ANY(%s)
           ORDER BY s.match_id, s.shot_no""", (sid, mids)).fetchall():
        period = halves[(sid, mid)].shot(key) or infer_opta_shot_period(minute, has_et=has_et[mid])
        if period == old:
            continue
        found["shots"] += 1
        found["unknown_shots"] += period is None
        writes.append((mid, shot_no, period))
        if player is not None:
            players.add(player)
        if "penalties" in (old, period):
            kicks.add(mid)
    if writes and not dry_run:
        conn.execute(
            """UPDATE core.shots s SET period = n.period::core.period, updated_at = now()
               FROM unnest(%s::integer[], %s::smallint[], %s::text[]) AS n(mid, shot_no, period)
               WHERE s.season_id = %s AND s.match_id = n.mid AND s.shot_no = n.shot_no""",
            ([w[0] for w in writes], [w[1] for w in writes], [w[2] for w in writes], sid))
    return {w[0] for w in writes}, kicks, players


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
                rows = conn.execute(
                    f"""SELECT m.id, m.home_score_et IS NOT NULL OR m.away_score_et IS NOT NULL
                              OR m.home_penalty_score IS NOT NULL OR m.away_penalty_score IS NOT NULL,
                              m.home_score_ht, m.away_score_ht, m.home_score, m.away_score
                       FROM core.matches m
                       WHERE m.id = ANY(%s) AND m.season_id = %s
                         AND NOT EXISTS (SELECT 1 FROM core.archive_match_attestations a WHERE a.match_id = m.id)
                       ORDER BY m.id {'' if dry_run else 'FOR NO KEY UPDATE OF m'}""", (chunk, sid)).fetchall()
                has_et, scores = {r[0]: r[1] for r in rows}, {r[0]: r[2:] for r in rows}
                mids = sorted(has_et)
                events, goals, actors = _settle_events(conn, sid, mids, halves, has_et, scores, dry_run, found)
                shots, kicks, shooters = _settle_shots(conn, sid, mids, halves, has_et, dry_run, found)
                changed = events | shots
                found.update(matches=len(changed), calculated=len(goals | kicks), shoot_outs=len(kicks))
                if changed and not dry_run:
                    _bump_matches_tx(conn, changed, calculate=goals | kicks, players=actors | shooters)
                    if kicks:
                        _journal_shots_agg_tx(conn, [(sid, mid) for mid in kicks], asset_prefix="halves")
                return found

            total.update(_run_tx_with_retry(conn, _settle, label=f"settle_opta_halves:{sid}:{start}"))
    if total["shoot_outs"] and not dry_run:
        _drain_shots_agg_pending(conn, calc_conn=calc_conn)
    return dict(total)


def repair_opta_halves(conn, paths: list[Path] | None = None, *, calc_conn=None, scratch_dir: Path | None = None,
                       dry_run: bool = False) -> dict:
    """Settle every stored match from the raw files, one file at a time (PN-131). Safe to stop and to run again.

    `paths` replaces the release's files. The matches no raw file covers lose their guesses last, once every file has
    been read; one that has raw actions stored but was in no file is counted in `raw_not_read` and left alone.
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
                if classify_asset(asset["release_tag"], asset["name"]) == "opta_match_actions":
                    path, ours, *_ = _materialize_ephemeral(asset, Path(folder))
                    one(path)
                    if ours:
                        path.unlink(missing_ok=True)
        rest = {(sid, mid) for mid, sid in match_map.values()} - read
        bare = _without_raw(conn, rest)
        settle({pair: RawHalves() for pair in rest if pair[1] in bare})
        return {"status": "ok", "dry_run": dry_run, "matches_read": len(read) + len(bare), "raw_not_read": len(rest) - len(bare), **total}
    finally:
        if not conn.closed:
            conn.execute(f"SELECT pg_advisory_unlock({lock})")
