"""Independent daily and quarter-hour Opta exports and live fixture projections.

Run python -m vega.ml_exporter --experiment-id UUID [--through YYYY-MM-DD]
as the scheduled export task. Its IAM role alone creates exports/. The serving
task can only read them. V2_ML_EXPORT_CONFIG_SHA256 pins the release document
releases/<sha>/export.json containing competition_ids, public_info_cutoff and
geometric_xg (half-year -> {trained_through, coefficients}). The raw calendar
comes from the verified Panna fixtures asset. No publication from empty joins.
"""

import argparse
from datetime import date, timedelta
import json
import os
from uuid import UUID

from psycopg.rows import dict_row

from . import lineup, ml_archive, ml_feature_prep as prep, ml_matchnet_inputs as schema
from . import ml_ledger, ml_observations, ml_opta_history, ml_runtime
from .ml_registry import canonical_manifest_bytes as wire, compute_manifest_sha256 as digest, parse_sha256

FIRST = date.fromisoformat(schema.MATCHNET_V51_TRAINED_THROUGH) + schema.DAY
DAY = schema.DAY
require = schema.require
PUBLIC = schema.INJURY_FEED_THROUGH
CADENCE = timedelta(minutes=15)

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


def _quarter(stamp):
    return stamp.replace(minute=stamp.minute // 15 * 15, second=0, microsecond=0)


def _pin_key(exp, through, slot=None):
    prefix = _prefix(exp)
    if slot is None:
        return f"{prefix}pins/{through}.json"
    require(_quarter(slot) == slot and slot.date() == through, "Invalid source calendar slot")
    return f"{prefix}intraday/{through}/{slot:%H%M}.json"


def _source_matches(items, codes, *, partial):
    for item in items:
        competition, _, _, _, status = item
        if competition not in codes or status in ("postponed", "canceled", "awarded"):
            continue
        # Only the last, expressly timestamped source day is as-of. A
        # missing day, or an unfinished match on a closed day, still blocks.
        if partial and status in ("not_started", "in_play", "suspended"):
            continue
        require(status == "finished", "Unsettled source match")
        yield item


def _check_source(conn, pin, coverage, history, mapping, through):
    # Look up the exact Panna asset the export identifies. A newer release
    # must neither validate a missing historical day nor invalidate a replay.
    at = schema.timestamp(coverage["available_at"])
    row = conn.execute(
        """SELECT calendar_sha256,competitions,days,published_at FROM ml_shadow.input_source_calendars
           WHERE asset_sha256=%s AND published_at<=%s AND recorded_at<=%s AND through_day>=%s""",
        (parse_sha256(pin["source_asset_sha256"]), at, at, through),
    ).fetchone()
    require(
        row and row[0] == parse_sha256(pin["source_calendar_sha256"]) and digest([row[1], row[2]]) == row[0],
        "Unverified source calendar",
    )
    codes = {entry["competition"] for entry in mapping.values()}
    require(codes <= set(row[1]) and pin["universe_sha256"] == digest(mapping).hex(), "Wrong universe")
    partial = "slot" in pin
    published = schema.utc(row[3])
    if partial:
        slot = schema.timestamp(pin["slot"])
        require(published.date() == slot.date() == through and slot <= at, "Wrong intraday calendar")
    else:
        require(published.date() > through, "Unclosed source day")
    expected = []
    for day in sorted(coverage["days"]):
        require(day in row[2], "Missing verified source date")
        for competition, mid, home, away, _ in _source_matches(
            row[2][day], codes, partial=partial and day == str(through)
        ):
            expected.append((day, competition, mid, home, away))
    fields = ("match_date", "competition", "match_id", "home_team_id", "away_team_id")
    require(
        expected == [tuple(item["match"][key] for key in fields) for item in history],
        "Completed history differs from the independent source calendar",
    )


def _load(conn, store, exp, config, through, mapping, slot=None):
    prefix = _prefix(exp)
    pin = _read(store, _pin_key(exp, through, slot))
    require(
        pin["config_sha256"] == digest(config).hex()
        and pin["through"] == through.isoformat()
        and pin.get("slot") == (slot.isoformat() if slot else None)
        and pin["experiment_id"] == str(exp)
        and pin.get("design_version") in (None, ml_opta_history.DESIGN_VERSION)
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
            item.get("design_version") == pin.get("design_version")
            and item["match_id"] == match["match_id"]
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
    require(FIRST <= through <= now.date() and through < schema.SHADOW_END, "Unclosed source day")
    slot = _quarter(now) if through == now.date() else None
    key = _pin_key(exp, through, slot)
    expected = conn.execute(
        """SELECT eligible_universe_sha256 FROM ml_shadow.forecast_experiments
                               WHERE experiment_id=%s""",
        (exp,),
    ).fetchone()
    require(expected, "Unknown experiment")
    mapping = _mapping(conn, config, now, expected[0])
    prefix = _prefix(exp)
    try:
        store.read(key)
    except FileNotFoundError:
        pass
    else:
        return _load(conn, store, exp, config, through, mapping, slot)[0]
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
            # Earlier immutable pins used this same q29/q154 design without
            # naming it. Version the new lineage, leaving the old pin intact.
            for item in lineage:
                item.setdefault("design_version", ml_opta_history.DESIGN_VERSION)
            calendar = old["days"]
    seen = set()
    for pos in range((through - FIRST).days + 1):
        day = FIRST + DAY * pos
        ds = day.isoformat()
        require(ds in days, "Missing source date")
        rows = list(_source_matches(days[ds], codes, partial=slot is not None and day == through))
        for row in rows:
            require(row[1] not in seen, "Duplicate source match")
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
        design_version=ml_opta_history.DESIGN_VERSION,
        experiment_id=str(exp),
        universe_sha256=expected[0].hex(),
        public_info_cutoff=PUBLIC,
        config_sha256=digest(config).hex(),
        source_asset_sha256=asset.hex(),
        source_calendar_sha256=calendar_hash.hex(),
    )
    if slot:
        pin["slot"] = slot.isoformat()
    _check_source(conn, pin, coverage, history, mapping, through)
    for name, obj in (("history", history), ("lineage", lineage), ("calendar", coverage)):
        sha = digest(obj).hex()
        content_key = f"{prefix}{name}/{sha}.json"
        ml_archive.put_verified(store, content_key, wire(obj))
        pin[name + "_sha256"] = sha
        if name == "history":
            pin["history_key"] = content_key
    # The exclusive pin is the commit point. An incomplete multipart series
    # is unreachable, and the scheduler cannot write or replace this object.
    ml_archive.put_verified(store, key, wire(pin))
    return _load(conn, store, exp, config, through, mapping, slot)[0]


def export_due(conn, store, exp, config):
    """Keep the daily pin immutable. Never promote an intraday snapshot into it."""
    today = _now(conn).date()
    return {
        str(day): seal(conn, store, exp, config, through=day)
        for day in (today - DAY, today)
        if FIRST <= day < schema.SHADOW_END
    }


def _v4(conn, scope, schedule, info, now):
    sid, mid = scope["season_id"], scope["match_id"]
    (row,) = _rows(
        conn, """SELECT * FROM ml_shadow.input_v4 WHERE season_id=%s::smallint AND match_id=%s""", (sid, mid)
    )
    require(max(row["fitted_at"], row["lineup_fitted_at"]) <= now, "Future parameters")
    # 240 selects the grid's effective rho (231 term on a matching hybrid,
    # Elo rho otherwise). It is part of the global release identity along
    # with both slopes, both bases and lineup calibration. Only the scales
    # and pre-match strengths vary by fixture. Never override a rejected rho.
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

    def _export(self, conn, scope, through, cutoff, saved):
        # The current or last completed EventBridge tick can supply today's
        # prefix. Around midnight allow the previous tick while today's first
        # daily export is running. Recovery uses only the exact archived slot.
        slot = _quarter(cutoff)
        if saved is not None:
            slots = [schema.timestamp(saved["slot"]) if saved["slot"] else None]
        else:
            slots = [None] if through < cutoff.date() else []
            slots += [at for at in (slot, slot - CADENCE) if at.date() == through]
        with self.cache.lock:
            for at in slots:
                key = through, at
                if key not in self.exports:
                    try:
                        self.store.read(_pin_key(self.exp, through, at))
                    except FileNotFoundError:
                        continue
                    mapping = self.bind(conn, scope["eligible_universe_sha256"])
                    pin, coverage, _, history = _load(
                        conn, self.store, self.exp, self.config, through, mapping, at
                    )
                    if len(self.exports) >= 2:
                        _, _, obsolete = self.exports.pop(next(iter(self.exports)))
                        for oid, (_, prepared) in list(self.cache.items.items()):
                            if prepared.payload["completed"] is obsolete:
                                self.cache.items.pop(oid)
                    self.exports[key] = pin, coverage, history
                pin, coverage, history = self.exports[key]
                if schema.timestamp(coverage["available_at"]) <= cutoff:
                    return pin, coverage, history, at
        raise prep.Unavailable("INCOMPLETE_HISTORY", "No authenticated export available at cutoff")

    def _key(self, scope, lineup):
        # A withdrawal/revision before either arm issues gets its own evidence.
        # After publication the paired cutoff and current-XI checks in _inspect
        # prevent selecting a different revision.
        xi = "-".join(str(lineup[s + "_xi_observation_id"]) for s in ("home", "away"))
        return f"matchnet/staging/{self.exp}/preparations/{scope['opportunity_id']}/{xi}.json"

    def persist(self, prepared):
        """A successful ready() must survive cache loss before either publisher starts."""
        docs = prepared.sources
        scope = prepared.scope
        saved = dict(
            opportunity_id=str(scope["opportunity_id"]),
            latest=prepared.payload["latest"],
            config_sha256=digest(self.config).hex(),
            coverage_sha256=prepared.coverage_sha256.hex(),
            lineup_sha256=prepared.lineup["lineup_snapshot_sha256"].hex(),
            input_sha256=digest(prepared.payload).hex(),
            slot=docs.slot.isoformat() if docs.slot else None,
            documents={
                k: v for k, v in docs.documents.items() if k.startswith(("fixtures/", "v4/", "forecast-v4"))
            },
        )
        if docs.saved is not None:
            if wire(saved) != wire(docs.saved):
                raise prep.Unavailable("INVALID_FIXTURE", "Divergent preparation evidence")
            return
        try:
            ml_archive.write_staging(self.store, self._key(scope, prepared.lineup), saved)
        except Exception as exc:
            # A lost acknowledgement can mean the first write won. Only a
            # fresh authenticated read on the next poll can decide that.
            raise prep.Unavailable("ARCHIVE_UNAVAILABLE", "Cannot seal common preparation") from exc

    def _incumbent_documents(self, scope, lineup, cutoff, name):
        """Upgrade an existing signed incumbent on the immutable daily export path."""
        key = ml_archive.lookup_receipt_key(
            self.store, dict(**ml_ledger._scope(scope), candidate=dict(
                system_id=ml_ledger.INCUMBENT_SYSTEM_ID, opportunity_id=scope["opportunity_id"]))
        )
        try:
            receipt, _ = ml_archive.read_receipt(self.store, key)
        except FileNotFoundError as exc:
            raise prep.Unavailable("INVALID_FIXTURE", "Missing original common preparation") from exc
        issue = receipt["candidate"]
        require(
            issue["opportunity_id"] == str(scope["opportunity_id"])
            and issue["release_id"] == str(scope["incumbent_release_id"])
            and issue["latest_available_at"] == issue["latest_observation_at"] == cutoff.isoformat()
            and issue["lineup_snapshot_sha256"] == ml_ledger._json_field(lineup["lineup_snapshot_sha256"]),
            "Unbound partner issue",
        )
        identity = parse_sha256(receipt["identity_map_sha256"]).hex()
        sha = parse_sha256(issue["input_manifest_sha256"].removeprefix("\\x")).hex()
        inputs = _read(self.store, f"inputs/{sha}.json", sha)
        require(
            inputs["latest"] == cutoff.isoformat()
            and digest(inputs["state"]["model"]) == scope["artifact_sha256"],
            "Wrong partner input",
        )
        return {
            f"fixtures/{name}": _read(self.store, f"inputs/{identity}.json", identity),
            "forecast-v4": inputs["state"]["model"],
            f"v4/{name}-{scope['horizon']}": inputs["source"],
        }

    def snapshot(self, conn, scope, schedule, info, through, cutoff, *, paired=False):
        require(scope["experiment_id"] == self.exp, "Wrong experiment")
        try:
            saved = ml_archive.read_staging(self.store, self._key(scope, info))
        except FileNotFoundError:
            saved = None
        except Exception as exc:
            raise prep.Unavailable("ARCHIVE_UNAVAILABLE", "Cannot verify common preparation") from exc
        if saved is not None:
            captured = schema.timestamp(saved["latest"])
            require(
                saved["opportunity_id"] == str(scope["opportunity_id"])
                and captured <= cutoff
                and saved["config_sha256"] == digest(self.config).hex(),
                "Invalid preparation binding",
            )
            cutoff = captured
        if self.mapping is None:
            self.bind(conn, scope["eligible_universe_sha256"])
        try:
            pin, coverage, history, slot = self._export(conn, scope, through, cutoff, saved)
        except (OSError, ValueError, TypeError, KeyError) as exc:
            raise prep.Unavailable("INCOMPLETE_HISTORY", str(exc)) from exc
        name = prep.fixture_key(scope)
        documents = {
            "universe": self.universe(scope["eligible_universe_sha256"]),
            f"pins/{through}": pin["calendar_sha256"],
            f"calendar/{through}": coverage,
            f"history/{through}": history,
        }
        if saved is not None:
            require(saved["coverage_sha256"] == pin["calendar_sha256"], "Changed preparation coverage")
            values = saved["documents"]
            schema.closed(values, {f"fixtures/{name}"}, {"forecast-v4", f"v4/{name}-{scope['horizon']}"})
            return prep.Documents(documents | values, slot=slot, saved=saved), captured
        if paired:
            require(slot is None, "Missing original intraday preparation")
            return prep.Documents(documents | self._incumbent_documents(scope, info, cutoff, name)), cutoff
        mid = scope["match_id"]
        with conn.transaction():
            conn.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
            now = _now(conn)
            self.bind(conn, scope["eligible_universe_sha256"])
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
            documents[f"fixtures/{name}"] = identity
            try:
                model, state = _v4(conn, scope, schedule, info, now)
            except (ValueError, KeyError, TypeError):
                pass  # The independent challenger remains eligible.
            else:
                documents.update({"forecast-v4": model, f"v4/{name}-{scope['horizon']}": state})
        return prep.Documents(documents, slot=slot), now


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--experiment-id", type=UUID, required=True)
    parser.add_argument("--through", type=date.fromisoformat)
    args = parser.parse_args(argv)
    store = ml_archive.S3Objects(os.environ["V2_ML_ARCHIVE_BUCKET"])
    config = load_config(store)
    with ml_runtime.connect("inference") as conn:
        result = (
            seal(conn, store, args.experiment_id, config, through=args.through)
            if args.through
            else export_due(conn, store, args.experiment_id, config)
        )
        print(json.dumps(result, sort_keys=True))


if __name__ == "__main__":
    main()
