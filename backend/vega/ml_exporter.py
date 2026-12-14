"""Independent daily Opta export and online fixture/Forecast-v4 projections.

Run python -m vega.ml_exporter --experiment-id UUID [--through YYYY-MM-DD]
as the scheduled export task. Its IAM role alone creates exports/. The serving
task can only read them. V2_ML_EXPORT_CONFIG_SHA256 pins the release document
releases/<sha>/export.json containing competition_ids, public_info_cutoff and
geometric_xg (half-year -> {trained_through, coefficients}). The raw calendar
comes from the verified Panna fixtures asset. No publication from empty joins.
"""

import argparse
from datetime import date
import json
import os
from uuid import UUID

from psycopg.rows import dict_row

from . import lineup, ml_archive, ml_feature_prep as prep, ml_matchnet_inputs as schema
from . import ml_observations, ml_opta_history, ml_runtime
from .ml_registry import canonical_manifest_bytes as wire, compute_manifest_sha256 as digest, parse_sha256

FIRST = date.fromisoformat(schema.MATCHNET_V51_TRAINED_THROUGH) + schema.DAY
DAY = schema.DAY
require = schema.require
PUBLIC = schema.INJURY_FEED_THROUGH

CALENDAR = """
    SELECT asset_sha256,calendar_sha256,days,competitions
    FROM ml_shadow.input_source_calendars
    WHERE published_at<=%s AND recorded_at<=%s AND through_day>=%s
    ORDER BY published_at DESC,asset_sha256 LIMIT 1
"""
FIXTURES = """
    SELECT f.*,cs.competition_id FROM ml_shadow.input_fixtures f
    JOIN ml_shadow.input_competition_seasons cs ON cs.id=f.competition_season_id AND cs.season_id=f.season_id
    WHERE f.id=ANY(%s::integer[]) ORDER BY f.id
"""
SQUADS = """
    SELECT match_id,team_id,player_id,opta_player_key,position,position_side,
           formation_place,sub_on_minute,is_starter
    FROM ml_shadow.input_opta_squads
    WHERE season_id=%s::smallint AND match_id=ANY(%s::int[])
    ORDER BY match_id,player_id LIMIT 129
"""
ACTIONS = """
    SELECT match_id,team_id,player_id,ordinal,type_code,period_code,minute,second,x,y,qualifiers
    FROM ml_shadow.input_opta_actions
    WHERE season_id=%s::smallint AND match_id=ANY(%s::int[])
    ORDER BY match_id,ordinal LIMIT 513
"""


def _rows(conn, query, args):
    with conn.cursor(row_factory=dict_row) as cur:
        return cur.execute(query, args).fetchall()


def _now(conn):
    return schema.utc(conn.execute("SELECT clock_timestamp()").fetchone()[0])


def _ids(conn, kind, now, *, ids=None, keys=None):
    return ml_observations.opta_identities(conn, kind, as_of=now, ids=ids, keys=keys)


def _mapping(conn, config, now, expected):
    schema.closed(config, {"competition_ids", "public_info_cutoff", "geometric_xg"})
    require(config["public_info_cutoff"] == PUBLIC, "Only the frozen injury cutoff is authorized")
    ids = config["competition_ids"]
    require(isinstance(ids, list) and ids and all(type(i) is int and i > 0 for i in ids), "Bad competition IDs")
    codes = _ids(conn, "competition", now, ids=ids)
    comps = _rows(
        conn,
        """SELECT id,gender,is_international FROM ml_shadow.input_competitions
                            WHERE id=ANY(%s::int[])""",
        (ids,),
    )
    mapping = {str(c["id"]): dict(competition=codes[c["id"]], universe=prep.universe_name(c)) for c in comps}
    require(len(mapping) == len(ids) and digest(mapping) == expected, "Unadmitted Opta universe")
    return mapping


def _completed(conn, fixture, identity, config, now):
    competition, mid, home, away, status = identity
    sid, core = fixture["season_id"], fixture["id"]
    require(
        fixture["status"] == status == "finished"
        and fixture["updated_at"] <= now
        and fixture["hg"] is not None
        and fixture["ag"] is not None,
        "Undated or incomplete result",
    )
    sides = {fixture["home_team_id"]: home, fixture["away_team_id"]: away}
    require(_ids(conn, "team", now, ids=list(sides)) == sides, "Changed Opta orientation")
    squads = _rows(conn, SQUADS, (sid, [core]))
    actions = _rows(conn, ACTIONS, (sid, [core]))
    require(0 < len(squads) <= 128 and 0 < len(actions) <= 512, "Incomplete or excessive Opta facts")
    players = _ids(conn, "player", now, ids=[r["player_id"] for r in squads])
    for row in squads + actions:
        row["team"] = sides.get(row["team_id"])
        row["player"] = players.get(row["player_id"])
    match = dict(
        competition=competition,
        match_id=mid,
        match_date=fixture["match_date"].isoformat(),
        home_team_id=home,
        away_team_id=away,
        is_neutral=fixture["is_neutral"],
        home_goals_90=fixture["hg"],
        away_goals_90=fixture["ag"],
    )
    return ml_opta_history.completed(match, now, squads, actions, config)


def _day_rows(conn, identities, day, config, mapping):
    # Bounded repeatable-read snapshots. No external storage calls in a transaction.
    for offset in range(0, len(identities), 8):
        batch = identities[offset : offset + 8]
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            now = _now(conn)
            ids = _ids(conn, "match", now, keys=[r[1] for r in batch])
            fixtures = {f["id"]: f for f in _rows(conn, FIXTURES, (list(ids.values()),))}
            rows = []
            for item in batch:
                f = fixtures.get(ids[item[1]])
                require(
                    f and f["match_date"] == day and mapping[str(f["competition_id"])]["competition"] == item[0],
                    "Calendar fixture mismatch",
                )
                rows.append(_completed(conn, f, item, config, now))
        yield from rows


def _read(store, key, expected=None):
    raw = store.read(key)
    obj = json.loads(raw)
    require(wire(obj) == raw and (expected is None or digest(obj).hex() == expected), "Export digest mismatch")
    return obj


def _prefix(exp):
    return f"exports/{exp}/"


def load_config(store):
    pin = parse_sha256(os.environ["V2_ML_EXPORT_CONFIG_SHA256"]).hex()
    return _read(store, f"releases/{pin}/export.json", pin)


def _check_source(conn, pin, coverage, history, mapping, through):
    # Look up the exact Panna asset the export identifies. A newer release
    # must neither validate a missing historical day nor invalidate a replay.
    at = schema.timestamp(coverage["available_at"])
    row = conn.execute(
        """SELECT calendar_sha256,competitions,days FROM ml_shadow.input_source_calendars
           WHERE asset_sha256=%s AND published_at<=%s AND recorded_at<=%s AND through_day>=%s""",
        (parse_sha256(pin["source_asset_sha256"]), at, at, through),
    ).fetchone()
    require(
        row and row[0] == parse_sha256(pin["source_calendar_sha256"]) and digest([row[1], row[2]]) == row[0],
        "Unverified source calendar",
    )
    codes = {entry["competition"] for entry in mapping.values()}
    require(codes <= set(row[1]) and pin["universe_sha256"] == digest(mapping).hex(), "Wrong universe")
    expected = []
    for day in sorted(coverage["days"]):
        require(day in row[2], "Missing verified source date")
        for competition, mid, home, away, status in row[2][day]:
            if competition not in codes or status in ("postponed", "canceled", "awarded"):
                continue
            require(status == "finished", "Unsettled source match")
            expected.append((day, competition, mid, home, away))
    fields = ("match_date", "competition", "match_id", "home_team_id", "away_team_id")
    require(
        expected == [tuple(item["match"][key] for key in fields) for item in history],
        "Completed history differs from the independent source calendar",
    )


def _load(conn, store, exp, config, through, mapping):
    prefix = _prefix(exp)
    pin = _read(store, f"{prefix}pins/{through}.json")
    require(
        pin["config_sha256"] == digest(config).hex()
        and pin["through"] == through.isoformat()
        and pin["experiment_id"] == str(exp)
        and pin["public_info_cutoff"] == PUBLIC,
        "Untrusted export namespace",
    )

    def content(name):
        sha = parse_sha256(pin[name + "_sha256"]).hex()
        return _read(store, f"{prefix}{name}/{sha}.json", sha)

    coverage, lineage, history = (content(name) for name in ("calendar", "lineage", "history"))
    require(
        coverage["history_content_sha256"] == pin["history_sha256"]
        and pin["history_key"] == f"{prefix}history/{pin['history_sha256']}.json"
        and len(lineage) == len(history),
        "Invalid export bindings",
    )
    for item, row in zip(lineage, history, strict=True):
        match = row["match"]
        weights = ml_opta_history.coefficients(config, schema._day(match["match_date"]))
        require(
            item["match_id"] == match["match_id"]
            and item["row_sha256"] == digest(row).hex()
            and item["fit_sha256"] == digest(weights).hex(),
            "Invalid clean-xG lineage",
        )
    schema._check_calendar(
        dict(match_id="__export__", completed=history),
        coverage,
        pin["calendar_sha256"],
        schema.timestamp(coverage["available_at"]),
        through,
    )
    _check_source(conn, pin, coverage, history, mapping, through)
    return pin, coverage, lineage, history


def seal(conn, store, exp, config, *, through):
    """Keep only one active exporter per experiment, even across scheduled retries."""
    ml_runtime.require_service(conn, "inference")
    key = (str(UUID(str(exp))),)
    if not conn.execute("SELECT pg_try_advisory_lock(hashtextextended(%s,240))", key).fetchone()[0]:
        return {"status": "already_running"}
    try:
        return _seal(conn, store, exp, config, through)
    finally:
        if not conn.closed:
            conn.execute("SELECT pg_advisory_unlock(hashtextextended(%s,240))", key)


def _seal(conn, store, exp, config, through):
    """Advance the trusted prefix once. Independent source days include explicit empty dates."""
    now = _now(conn)
    require(FIRST <= through < min(now.date(), schema.SHADOW_END), "Unclosed source day")
    expected = conn.execute(
        """SELECT eligible_universe_sha256 FROM ml_shadow.forecast_experiments
                               WHERE experiment_id=%s""",
        (exp,),
    ).fetchone()
    require(expected, "Unknown experiment")
    mapping = _mapping(conn, config, now, expected[0])
    prefix = _prefix(exp)
    try:
        store.read(f"{prefix}pins/{through}.json")
    except FileNotFoundError:
        pass
    else:
        return _load(conn, store, exp, config, through, mapping)[0]
    raw = conn.execute(CALENDAR, (now, now, through)).fetchone()
    require(raw and digest([raw[3], raw[2]]) == raw[1], "Missing verified Panna source calendar")
    asset, calendar_hash, days, competitions = raw
    codes = {entry["competition"] for entry in mapping.values()}
    require(codes <= set(competitions), "Incomplete competition calendar")
    history, lineage, calendar = [], [], {}
    prior = through - DAY
    if prior >= FIRST:
        try:
            store.read(f"{prefix}pins/{prior}.json")
        except FileNotFoundError:
            pass  # Bootstrap from the verified, complete asset only.
        else:
            _, old, lineage, history = _load(conn, store, exp, config, prior, mapping)
            calendar = old["days"]
    seen = set()
    for pos in range((through - FIRST).days + 1):
        day = FIRST + DAY * pos
        ds = day.isoformat()
        require(ds in days, "Missing source date")
        rows = [r for r in days[ds] if r[0] in codes and r[4] not in ("postponed", "canceled", "awarded")]
        for row in rows:
            require(row[1] not in seen and row[4] == "finished", "Duplicate or unsettled source match")
            seen.add(row[1])
        keys = [r[1] for r in rows]
        if ds in calendar:
            require(calendar[ds] == keys, "Revised source prefix requires independent review")
            continue
        calendar[ds] = keys
        for match, evidence in _day_rows(conn, rows, day, config, mapping):
            history.append(match)
            lineage.append(evidence)
    available = _now(conn)
    coverage = dict(
        days=calendar,
        available_at=available.isoformat(),
        public_snapshot_sha256=None,
        history_content_sha256=digest(history).hex(),
    )
    schema._check_calendar(
        dict(match_id="__export__", completed=history), coverage, digest(coverage), available, through
    )
    pin = dict(
        through=through.isoformat(),
        experiment_id=str(exp),
        universe_sha256=expected[0].hex(),
        public_info_cutoff=PUBLIC,
        config_sha256=digest(config).hex(),
        source_asset_sha256=asset.hex(),
        source_calendar_sha256=calendar_hash.hex(),
    )
    _check_source(conn, pin, coverage, history, mapping, through)
    for name, obj in (("history", history), ("lineage", lineage), ("calendar", coverage)):
        sha = digest(obj).hex()
        key = f"{prefix}{name}/{sha}.json"
        ml_archive.put_verified(store, key, wire(obj))
        pin[name + "_sha256"] = sha
        if name == "history":
            pin["history_key"] = key
    # The exclusive pin is the commit point. An incomplete multipart series
    # is unreachable, and the scheduler cannot write or replace this object.
    ml_archive.put_verified(store, f"{prefix}pins/{through}.json", wire(pin))
    return _load(conn, store, exp, config, through, mapping)[0]


def _v4(conn, scope, schedule, info, now):
    sid, mid = scope["season_id"], scope["match_id"]
    (row,) = _rows(
        conn, """SELECT * FROM ml_shadow.input_v4 WHERE season_id=%s::smallint AND match_id=%s""", (sid, mid)
    )
    require(max(row["fitted_at"], row["lineup_fitted_at"]) <= now, "Future parameters")
    model = dict(
        home=[row["home_base"], row["home_slope"]],
        away=[row["away_base"], row["away_slope"]],
        rho=row["rho"],
        elo_per_unit=row["elo_per_unit"],
    )
    require(digest(model) == scope["artifact_sha256"], "Unadmitted Forecast-v4 release")
    state = {k: row[k] for k in ("home_elo", "away_elo", "home_scale", "away_scale")}
    state.update(available_at=now.isoformat(), schedule_sha256=schedule["schedule_hash"].hex())
    if scope["horizon"] == "T60":
        year = lineup.year_of(schedule["match_date"])
        sides = {schedule[s + "_team_id"]: s for s in ("home", "away")}
        usual = conn.execute(
            """SELECT team_id,total/lineups FROM ml_shadow.input_usuals
            WHERE season_id=%s AND team_id=ANY(%s) AND lineups>=%s AND computed_at<=%s""",
            (year, list(sides), lineup.MIN_HISTORY, now),
        ).fetchall()
        require(len(usual) == 2, "Missing dated lineup baseline")
        for team, total in usual:
            state[sides[team] + "_usual_sum"] = total
        players = list(info["home_starters"] + info["away_starters"])
        stats = _rows(
            conn,
            """SELECT * FROM ml_shadow.input_rates
            WHERE season_id=ANY(%s::smallint[]) AND player_id=ANY(%s::int[])""",
            ([year, year - 1], players),
        )
        records = {(r["season_id"], r["player_id"]): r for r in stats}
        rates = {}
        for pid in players:
            cur, prev = (records.get((y, pid), {}) for y in (year, year - 1))
            role = cur.get("position") or cur.get("role") or prev.get("role")
            own = sum(float(r.get("own_total") or 0.0) for r in (cur, prev))
            mins = sum(float(r["minutes"]) for r in (cur, prev) if r.get("own_total") is not None)
            rate = lineup.rate(own, mins)
            if role == "goalkeeper":
                rate *= lineup.GK_WEIGHT if cur.get("measured") else 0
            rates[str(pid)] = rate
        state["player_rates"] = rates
    return model, state


class LiveSources:
    """Short-lived independent PG snapshots and immutable Object Lock exports."""

    def __init__(self, store, exp, config):
        self.store, self.exp, self.config = store, exp, config
        self.exports = {}
        self.mapping = None
        self.cache = prep.PreparedCache()

    def bind(self, conn, expected):
        self.mapping = _mapping(conn, self.config, _now(conn), expected)
        return self.mapping

    def universe(self, expected):
        require(digest(self.mapping) == expected, "Wrong experiment universe")
        return self.mapping

    def snapshot(self, conn, scope, schedule, info, through, cutoff):
        require(scope["experiment_id"] == self.exp, "Wrong experiment")
        if through not in self.exports:
            try:
                mapping = self.bind(conn, scope["eligible_universe_sha256"])
                pin, coverage, _, history = _load(conn, self.store, self.exp, self.config, through, mapping)
            except (OSError, ValueError, TypeError, KeyError) as exc:
                raise prep.Unavailable("INCOMPLETE_HISTORY", str(exc)) from exc
            if len(self.exports) >= 2:
                _, _, obsolete = self.exports.pop(next(iter(self.exports)))
                for oid, (_, prepared) in list(self.cache.items.items()):
                    if prepared.payload["completed"] is obsolete:
                        self.cache.items.pop(oid)
            self.exports[through] = pin, coverage, history
        pin, coverage, history = self.exports[through]
        mid = scope["match_id"]
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            now = _now(conn)
            mapping = self.bind(conn, scope["eligible_universe_sha256"])
            (row,) = _rows(conn, FIXTURES, ([mid],))
            require(
                all(
                    row[k] == schedule[k]
                    for k in ("status", "home_team_id", "away_team_id", "competition_season_id")
                )
                and row["kickoff_at"] == schedule["scheduled_kickoff_at"]
                and row["season_id"] == scope["season_id"]
                and row["updated_at"] <= now,
                "Changed source fixture",
            )
            teams = _ids(conn, "team", now, ids=[row["home_team_id"], row["away_team_id"]])
            identity = dict(
                teams={str(k): v for k, v in teams.items()},
                is_neutral=row["is_neutral"],
                opta_match_id=_ids(conn, "match", now, ids=[mid])[mid],
                schedule_sha256=schedule["schedule_hash"].hex(),
                available_at=now.isoformat(),
            )
            if scope["horizon"] == "T60":
                try:
                    for side in ("home", "away"):
                        obs = info[side + "_observation"]
                        keys = obs["source_player_ids"]
                        current = _ids(conn, "player", obs["provider_published_at"], ids=list(map(int, keys)))
                        require(all(current[int(k)] == v for k, v in keys.items()), "Reassigned starter")
                except (KeyError, TypeError, ValueError) as exc:
                    raise prep.Unavailable(prep.MISSING_XI, str(exc)) from exc
            name = prep.fixture_key(scope)
            documents = {
                "universe": mapping,
                f"fixtures/{name}": identity,
                f"pins/{through}": pin["calendar_sha256"],
                f"calendar/{through}": coverage,
                f"history/{through}": history,
            }
            try:
                model, state = _v4(conn, scope, schedule, info, now)
            except (ValueError, KeyError, TypeError):
                pass  # The independent challenger remains eligible.
            else:
                documents.update({"forecast-v4": model, f"v4/{name}-{scope['horizon']}": state})
        return prep.Documents(documents), now


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", type=UUID, required=True)
    parser.add_argument("--through", type=date.fromisoformat)
    args = parser.parse_args(argv)
    store = ml_archive.S3Objects(os.environ["V2_ML_ARCHIVE_BUCKET"])
    config = load_config(store)
    with ml_runtime.connect("inference") as conn:
        until = args.through or _now(conn).date() - DAY
        print(json.dumps(seal(conn, store, args.experiment_id, config, through=until), sort_keys=True))


if __name__ == "__main__":
    main()
