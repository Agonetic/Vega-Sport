"""Positive JSON schema for the frozen MatchNet input and independent Opta calendar.

The source preparation service supplies one ordered match-ID list per date,
including empty dates, and pins the calendar with the complete ordered history digest.
The calendar and public-feed provenance stay outside the research CLI payload.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone
import math
import re

from . import ml_grid, ml_registry
from .ml_matchnet_bundle import MATCHNET_V51_TRAINED_THROUGH

SHADOW_START = date(2027, 1, 1)
SHADOW_END = date(2027, 7, 1)
INJURY_FEED_THROUGH = "2026-09-15"
DAY = timedelta(days=1)
LAG = {"J2": 3, "T60": 1}


def history_through(kickoff, horizon):
    """Frozen feature lag, inclusive. The terminal date can still be in progress at issue."""
    return utc(kickoff).date() - LAG[horizon] * DAY


_FIXTURE = {"home_team_id", "away_team_id", "competition", "is_neutral"}
_REQUIRED = {"match_id", "horizon", "kickoff", "latest", "fixture_asof", "fixture", "completed", "history_through"}
_T60 = {"h_starters", "a_starters", "xi_published"}
_TIMELINE_TOLERANCE = .002 + 1e-12  # minutes, including binary64 roundoff
_ROLES = {"Goalkeeper", "Defender", "Wing Back", "Defensive Midfielder", "Midfielder",
          "Attacking Midfielder", "Striker", "Forward"}
_SIDES = {"Left", "Centre", "Right", "Left/Centre", "Centre/Left", "Centre/Right", "Right/Centre"}
_OPTA_ID = re.compile(r"[a-z0-9]{20,25}")
_MATCH_ID = re.compile(r"[A-Za-z0-9_-]+")
_STAMP = re.compile(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?(?:Z|\+00:00)")


class MatchNetFiltrationError(ValueError):
    """An input is incomplete, unknown, late or outside the frozen protocol."""


def require(condition, message):
    if not condition:
        raise MatchNetFiltrationError(message)


def closed(obj, required, optional=()):
    require(isinstance(obj, dict), "Expected JSON object")
    missing = set(required) - obj.keys()
    extra = obj.keys() - set(required) - set(optional)
    if missing or extra:
        raise MatchNetFiltrationError(f"Missing fields {missing}, unexpected fields {extra}")


def _array(values, lengths=None):
    require(isinstance(values, list) and (lengths is None or len(values) in lengths), "Invalid JSON array or length")
    return values


def _text(value):
    return isinstance(value, str) and bool(value.strip())


def _opta(value):
    require(_text(value) and _OPTA_ID.fullmatch(value), "Expected a canonical Opta UUID")
    return value


def validate_opta_squad(sheet, mapping, cutoff):
    """Check the ordered canonical IDs before projecting them into native Opta slots."""
    players = (*sheet["starter_ids"], *sheet["bench_ids"])
    claims = sheet["source_player_ids"]
    require(len(sheet["starter_ids"]) == 11 and len(set(players)) == len(players)
            and set(claims) == {str(pid) for pid in players}, "Invalid Opta squad")
    effective = min(utc(sheet["provider_published_at"]), utc(cutoff))
    for pid in players:
        key = _opta(claims[str(pid)])
        require(pid in mapping and mapping[pid][0] == key and utc(mapping[pid][1]) <= effective,
                "Unbound or late MatchNet XI identity")


def _number(value):
    return type(value) in (float, int) and math.isfinite(value) and value >= 0


def _day(value):
    require(_text(value) and re.fullmatch(r"\d{4}-\d\d-\d\d", value), "Expected YYYY-MM-DD")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise MatchNetFiltrationError("Invalid calendar date") from exc


def timestamp(value):
    require(_text(value) and _STAMP.fullmatch(value), "Expected UTC RFC3339 timestamp")
    try:
        return datetime.fromisoformat(value)
    except ValueError as exc:
        raise MatchNetFiltrationError("Invalid timestamp") from exc


def utc(value):
    if isinstance(value, str):
        return timestamp(value)
    require(isinstance(value, datetime) and value.utcoffset() is not None, "Missing timestamp timezone")
    return value.astimezone(timezone.utc)


def _fixture(fixture):
    require(_opta(fixture["home_team_id"]) != _opta(fixture["away_team_id"]), "Duplicate team")
    require(_text(fixture["competition"]) and type(fixture["is_neutral"]) is bool, "Invalid competition or venue")


def _players(players, *, subs=False):
    ids = set()
    for entry in _array(players, None if subs else {11}):
        _array(entry, {2} if subs else {2, 4})
        pid, role = _opta(entry[0]), entry[1]
        require(pid not in ids, "Repeated Opta identity")
        ids.add(pid)
        require(_text(role) and (role in _ROLES or (subs and role == "Substitute")), "Invalid Opta position")
        if len(entry) == 4:
            require(_text(entry[2]) and entry[2] in _SIDES and str(entry[3]) in {str(n) for n in range(1, 12)},
                    "Invalid Opta side or formation position")
    if not subs:
        require(sum(p[1] == "Goalkeeper" for p in players) == 1, "Expected one confirmed goalkeeper")
    return ids


def _stint(st, squads, previous):
    counts = {"n_h", "n_a", "hg", "ag", "h_shots", "a_shots", "h_pens", "a_pens", "h_big", "a_big"}
    closed(st, {"t0", "t1", "dur", "h_players", "a_players"},
           counts | {"h_shot_idxs", "a_shot_idxs", "h_gk", "a_gk"})
    require(_number(st["dur"]) and st["dur"] > 0, "Invalid stint duration")
    for field in counts & st.keys():
        require(type(st[field]) is int and st[field] >= 0, "Invalid stint count")
    # build_match_stints_pure emits no interval shorter than 15 seconds.
    require(_number(st["t0"]) and _number(st["t1"]) and st["t1"] - st["t0"] >= .25 - 1e-12
            and abs(st["t0"] - previous) <= _TIMELINE_TOLERANCE
            and abs(st["t1"] - st["t0"] - st["dur"]) <= _TIMELINE_TOLERANCE, "Invalid stint timeline")
    for side in ("h", "a"):
        players = _array(st[side + "_players"], range(7, 12))
        active = {_opta(pid) for pid in players}
        require(len(active) == len(players) == st.get("n_" + side, len(players)) and active <= squads[side],
                "Invalid active player list or count")
        if side + "_gk" in st:
            require(_opta(st[side + "_gk"]) in active, "Inactive goalkeeper")
        for idx in _array(st.get(side + "_shot_idxs", [])):
            require(type(idx) is int and idx >= 0, "Invalid shot index")
    return st["t1"]


def _completed(row, latest):
    closed(row, {"match", "available_at", "stint_xg_clean"})
    m = row["match"]
    required = _FIXTURE | {"match_id", "match_date", "stints", "home_goals_90", "away_goals_90",
                           "h_starters", "a_starters", "h_subs", "a_subs"}
    # Accept both the feature projection and the historical fields in
    # stage1_build_bundle_v4's clean Opta rows. Never accept these on the target.
    closed(m, required, {"season", "match_week", "v3_split", "home_team", "away_team", "venue_lat",
                         "venue_lon", "home_goals_fix", "away_goals_fix", "total_mins", "p1_end"})
    for field in ("season", "match_week", "home_team", "away_team"):
        require(m.get(field) is None or isinstance(m[field], str), "Invalid Opta descriptor")
    if "v3_split" in m:
        require(m["v3_split"] == "locked_test_v3", "Unexpected historical split")
    for field, limit in (("venue_lat", 90), ("venue_lon", 180)):
        value = m.get(field)
        require(value is None or (type(value) in (int, float) and -limit <= value <= limit), "Invalid venue")
    for field in ("total_mins", "p1_end"):
        require(field not in m or _number(m[field]), "Invalid period duration")
    _fixture(m)
    available = timestamp(row["available_at"])
    require(_day(m["match_date"]) <= available.date() and available <= latest, "Invalid history availability")
    for field in {"home_goals_90", "away_goals_90", "home_goals_fix", "away_goals_fix"} & m.keys():
        require(type(m[field]) is int and m[field] >= 0, "Expected regulation goals")
    squads = {}
    for side in ("h", "a"):
        starters = _players(m[side + "_starters"])
        subs = _players(m[side + "_subs"], subs=True)
        require(starters.isdisjoint(subs), "Starter on bench")
        squads[side] = starters | subs
    require(squads["h"].isdisjoint(squads["a"]), "Overlapping squads")
    stints = _array(m["stints"])
    marks = _array(row["stint_xg_clean"])
    require(stints and len(stints) == len(marks), "Expected clean xG for every stint")
    end = drift = 0.
    for st, xg in zip(stints, marks):
        previous = end
        end = _stint(st, squads, end)
        # Endpoints and durations are independently rounded to .001 minutes.
        # Charge every gap/overlap and any excess over that rounding allowance
        # to one match-wide budget, so opposing errors cannot hide each other.
        drift += abs(st["t0"] - previous) + max(0., abs(end - st["t0"] - st["dur"]) - .001)
        require(all(_number(x) for x in _array(xg, {2})), "Invalid clean xG pair")
    # features.enqueue credits the declared durations to players, not t1 - t0.
    require(drift <= _TIMELINE_TOLERANCE
            and abs(math.fsum(st["dur"] for st in stints) - end) <= _TIMELINE_TOLERANCE,
            "Inconsistent aggregate stint duration")
    # build_match_stints_pure clamps regulation time to 90..115 minutes
    # and can discard a final interval shorter than 0.25 minutes.
    require(89.75 <= end <= 115.01, "Incomplete regulation timeline")
    for field, goals in (("hg", "home_goals_90"), ("ag", "away_goals_90")):
        if any(field in st for st in stints):
            require(all(field in st for st in stints) and sum(st[field] for st in stints) == m[goals],
                    "Inconsistent stint goals")
    return m["match_date"], m["match_id"]


def _tokens(values):
    require(all(_text(token) for token in _array(values)), "Invalid club tokens")


def _public_metadata(bundle, available):
    """Validate optional provenance tables in an unprojected v5 public export."""
    for key in ("opta_dob_map", "opta_team_names"):
        items = bundle.get(key, {})
        require(isinstance(items, dict), "Invalid Opta lookup")
        for opta_id, value in items.items():
            _opta(opta_id)
            if key == "opta_dob_map":
                require(value is None or _day(value) < available.date(), "Invalid Opta birth date")
            else:
                require(isinstance(value, str), "Invalid Opta team")
    if "cutoff_audit" in bundle:
        audit = bundle["cutoff_audit"]
        links = bundle["links_by_cutoff"]
        require(isinstance(audit, dict) and audit.keys() == links.keys(), "Incomplete cutoff audit")
        tiers = {"tier1_dob_name", "tier2_dob_surname_club", "tier3_nodob_fullname_club"}
        for ds, row in audit.items():
            closed(row, {"n_linked", "tier_counts"},
                   {"overlap_with_2026", "exact_id_agreement_pct", "newly_linked_post_cutoff"})
            closed(row["tier_counts"], set(), tiers)
            require(row["n_linked"] == len(links[ds])
                    and all(_number(v) for k, v in row.items() if k != "tier_counts")
                    and all(type(n) is int and n >= 0 for n in row["tier_counts"].values()),
                    "Invalid cutoff audit")


def _public_snapshot(snapshot, latest, day, through):
    """A full replacement for the three feature tables used by features.Public."""
    closed(snapshot, {"available_at", "bundle"})
    available = timestamp(snapshot["available_at"])
    require(available <= latest, "Future public snapshot")
    bundle = snapshot["bundle"]
    closed(bundle, {"links_by_cutoff", "tm_payload_by_id", "club_tokens_by_tid", "injury_feed_through"},
           {"opta_dob_map", "opta_team_names", "cutoff_audit"})
    feed = _day(bundle["injury_feed_through"])
    require(through <= feed <= available.date(), "Missing or future refreshed injury coverage")
    players, links, clubs = (bundle[k] for k in ("tm_payload_by_id", "links_by_cutoff", "club_tokens_by_tid"))
    require(all(isinstance(t, dict) and t for t in (players, links, clubs)), "Incomplete public snapshot")
    for club, tokens in clubs.items():
        _opta(club)
        _tokens(tokens)
    for cutoff, entries in links.items():
        require(_day(cutoff) <= min(through, available.date()) and isinstance(entries, dict) and entries,
                "Invalid dated links")
        for pid, tid in entries.items():
            _opta(pid)
            require(type(tid) is int and str(tid) in players, "Missing linked player")
    _public_metadata(bundle, available)
    for key, rec in players.items():
        require(_text(key) and re.fullmatch(r"[1-9][0-9]*", key), "Invalid public player ID")
        closed(rec, {"valuations", "transfers", "injuries"}, {"dob", "height_cm", "foot"})
        if rec.get("dob") is not None:
            require(_day(rec["dob"]) < available.date(), "Invalid birth date")
        require(rec.get("height_cm") is None or _number(rec["height_cm"]), "Invalid height")
        require(isinstance(rec.get("foot", ""), str), "Invalid foot")
        for point in _array(rec["valuations"]):
            ds, value = _array(point, {2})
            require(_day(ds) <= min(day - 7*DAY, available.date()) and _number(value), "Invalid d-7 valuation")
        for injury in _array(rec["injuries"]):
            start, end, reason = _array(injury, {3})
            require(_day(start) <= min(day - 3*DAY, feed) and isinstance(reason, str)
                    and (end is None or _day(start) <= _day(end) <= available.date()), "Invalid d-3 injury")
        for transfer in _array(rec["transfers"]):
            ds, fee, value, old, new = _array(transfer, {5})
            require(_day(ds) <= min(through, available.date())
                    and all(x is None or _number(x) for x in (fee, value)), "Invalid transfer")
            _tokens(old)
            _tokens(new)


def _check_calendar(data, coverage, expected, latest, through):
    closed(coverage, {"days", "available_at", "public_snapshot_sha256", "history_content_sha256"})
    require(ml_registry.compute_manifest_sha256(coverage) == ml_registry.parse_sha256(expected),
            "Source calendar digest mismatch")
    available = timestamp(coverage["available_at"])
    require(through <= available.date() and available <= latest, "Future source calendar or day")
    days = coverage["days"]
    first = date.fromisoformat(MATCHNET_V51_TRAINED_THROUGH) + DAY
    dates = [(first + i*DAY).isoformat() for i in range((through-first).days + 1)]
    require(isinstance(days, dict) and set(days) == set(dates), "Missing or unexpected history date")
    seen = {data["match_id"]}
    ordered = []
    for ds in dates:
        for mid in _array(days[ds]):
            require(_text(mid) and _MATCH_ID.fullmatch(mid) and mid not in seen, "Duplicate or target match")
            ordered.append((ds, mid))
            seen.add(mid)
    rows = _array(data["completed"])
    require(len(rows) == len(ordered), "Missing or extra Opta matches")
    for row, identity in zip(rows, ordered):
        require(_completed(row, available) == identity, "Expected canonical same-day source order")
    # Pin every completed record, including the ordered stints, lineups, source
    # clocks and numerical clean-xG pairs. Never derive the expected hash here.
    require(ml_registry.compute_manifest_sha256(rows).hex() == coverage["history_content_sha256"],
            "Opta history content digest mismatch")
    public_hash = None
    if "public_snapshot" in data:
        public_hash = ml_registry.compute_manifest_sha256(data["public_snapshot"]).hex()
    require(coverage["public_snapshot_sha256"] == public_hash, "Unbound public snapshot")


def validate_matchnet_issue_input(payload, *, coverage=None, expected_coverage_sha256=None, issued_at=None):
    """Require the independently pinned complete source calendar, never sort or drop rows."""
    require(isinstance(payload, dict), "Expected JSON input")
    h = payload.get("horizon")
    require(h in ("J2", "T60"), "Expected J2 or T60")
    closed(payload, _REQUIRED | (_T60 if h == "T60" else set()), {"public_snapshot", "incumbent"})
    require(_text(payload["match_id"]) and _MATCH_ID.fullmatch(payload["match_id"]), "Invalid fixture ID")
    closed(payload["fixture"], _FIXTURE)
    _fixture(payload["fixture"])
    kickoff, latest, as_of = (timestamp(payload[k]) for k in ("kickoff", "latest", "fixture_asof"))
    day = kickoff.date()
    require(SHADOW_START <= day < SHADOW_END, "Outside the frozen H1 kickoff window")
    stamp = latest if issued_at is None else utc(issued_at)
    deadline = kickoff - timedelta(hours=48 if h == "J2" else 1)
    require(as_of <= latest <= stamp <= deadline, "Future observation or late issue")
    through = history_through(kickoff, h)
    require(through.isoformat() == payload["history_through"], "Wrong history cutoff")
    if h == "T60":
        require(timestamp(payload["xi_published"]) <= latest, "Future confirmed XI")
        require(_players(payload["h_starters"]).isdisjoint(_players(payload["a_starters"])), "Overlapping XIs")
    if "public_snapshot" in payload:
        _public_snapshot(payload["public_snapshot"], latest, day, through)
    if "incumbent" in payload:
        paired = payload["incumbent"]
        closed(paired, {"issued", "grid"})
        require(timestamp(paired["issued"]) <= latest, "Future incumbent")
        ml_grid.validate_score_grid(paired["grid"], expected_size=17)
    _check_calendar(payload, coverage, expected_coverage_sha256, latest, through)
    return payload
