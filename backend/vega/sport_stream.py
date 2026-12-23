"""Private rolling forecasts from the Sport calendar, pinned history and live scoreboard."""

from datetime import datetime, timedelta
from hashlib import sha256
import json
from urllib.request import urlopen
import math

from .ml_modal import API, LEAGUES
from .sport_feed import encode, fixture

LIVE = API.split("/api/")[0] + "/live/"
MAX_AGE = timedelta(seconds=180)
# Exact Sport and Opta identities verified against the 2026-27 schedules.
CLUBS = {
    "t_0xMlRV": "121le8unjfzug3iu9pgkqa1c7",
    "t_15TWxO": "esa748l653sss1wurz5ps3228",
    "t_1ta56l": "boxkkgnpn38ywao4kzu7dx58h",
    "t_2wJJY2": "8lroq0cbhdxj8124qtxwrhvmm",
}


def fetch(path):
    with urlopen(LIVE + path, timeout=12) as response:
        return json.load(response)


def clock_model():
    """The in-play parameters the public site is using now."""
    with urlopen(
        API.removesuffix("fixtures") + "dashboard/manifest", timeout=12
    ) as response:
        return json.load(response).get("inplayModel")


def matches(m, r):
    if (m["date"], m["league"]["id"], m["season"]) != (
        r["match_date"],
        LEAGUES.get(r["competition"]),
        r["season"].replace("-", "/"),
    ):
        return False
    for side in ("home_team", "away_team"):
        team = m[side]
        if team["id"] in CLUBS:
            if CLUBS[team["id"]] != r[side + "_id"]:
                return False
        elif team["name"] != r[side]:
            return False
    return m["home_team"]["id"] != m["away_team"]["id"]


def resolve(m, state, status):
    candidates = [
        r
        for r in state["fixtures"].values()
        if r["match_status"] == status and matches(m, r)
    ]
    if len(candidates) != 1:
        return None
    r = candidates[0]
    if status == "Played" and any(
        str(m["score_" + side]) != str(r[side + "_score"]) for side in ("home", "away")
    ):
        return None
    return r


def checked(invoke, model, mode, data):
    out = invoke(model, dict(mode=mode, input=data))["output"]
    if out["match_id"] != data["match_id"]:
        raise ValueError("foreign response")
    if mode == "update":
        w = out["wdl"]
        if (
            len(w) != 3
            or not all(type(p) in (float, int) and 0 <= p <= 1 for p in w)
            or abs(sum(w) - 1) > 1e-8
            or out["phase"] != data["phase"]
        ):
            raise ValueError("invalid probability response")
        if data["phase"] != "prematch" and (
            type(out.get("minute")) is not int or out["minute"] != data["minute"]
        ):
            raise ValueError("invalid live clock response")
        # Previous scorers omit this field. They are safe only at +0.
        added = out.get("added", 0)
        if type(added) is not int or added != data.get("added", 0):
            raise ValueError("invalid added minute response")
    elif out["registered"] is not False or out["completed"] != len(data["completed"]):
        raise ValueError("invalid preview response")
    return out


def prematch(m, state, pins, invoke, prior, clock):
    """Refresh a preview only while strictly pre-kickoff. Never pass Sport forecasts."""
    now = clock()
    summary = state["summary"]
    kickoff = m.get("time_utc")
    if not kickoff or m["status"] != "not_started":
        return None
    start = datetime.fromisoformat(kickoff)
    if (
        start <= now
        or start.date().isoformat() != m["date"]
        or not timedelta(0)
        <= now - datetime.fromisoformat(summary["produced"])
        < timedelta(hours=72)
    ):
        return None
    r = resolve(m, state, "Fixture")
    if not r:
        return None
    identity = dict(
        fixture_id=m["id"],
        opta_id=r["match_id"],
        kickoff=kickoff,
        day=m["date"],
        home=m["home_team"]["id"],
        away=m["away_team"]["id"],
        release=pins,
        source=summary["digest"],
        method="rolling_no_xi",
        calendar=state.get("calendar"),
        home_name=m["home_team"]["name"],
        away_name=m["away_team"]["name"],
    )
    key = sha256(encode(identity)).hexdigest()
    if prior and prior["key"] == key:
        return prior
    history = [c for c in state["history"] if c["match"]["match_date"] < m["date"]]
    request = dict(
        fixture=fixture(r),
        match_id=r["match_id"],
        kickoff=kickoff,
        observed=now.isoformat(),
        completed=history,
    )
    preview = checked(invoke, "matchnet", "preview", request)
    anchor = checked(
        invoke,
        "tacticrl",
        "update",
        dict(
            match_id=r["match_id"],
            phase="prematch",
            minute=0,
            grid=preview["grid"],
            home=0,
            away=0,
        ),
    )
    issued = clock()
    if issued >= start:
        return None
    return dict(
        identity,
        key=key,
        issued=issued.isoformat(),
        grid=preview["grid"],
        wdl=anchor["wdl"],
        phase="prematch",
        completed=len(history),
        through=history[-1]["match"]["match_date"] if history else None,
        gaps=len(state.get("missing", [])),
        unverified=state.get("unverified", 0),
        visibility="private",
        public_eligible=False,
    )


class LiveRejected(ValueError):
    """Fixed diagnostic codes only. Do not copy upstream data into error messages."""


class LiveGap(LiveRejected):
    """An incomplete or lagging observation that a fresh read may resolve."""


def regulation_clock(phase, minute, added):
    """Normalize 90+9 and elapsed 99 to one unambiguous regulation clock."""
    if added is None:
        added = 0
    if type(minute) is not int or type(added) is not int or not 0 <= added <= 300:
        raise LiveGap("invalid_clock")
    low, end = (0, 45) if phase == "first_half" else (45, 90)
    if not low <= minute <= 300:
        raise LiveGap("invalid_clock")
    if minute > end:
        if added not in (0, minute - end):
            raise LiveGap("conflicting_clock")
        return end, minute - end
    if added and minute != end:
        raise LiveGap("invalid_clock")
    return minute, added


def dismissals(live, reason):
    """Unknown cards are never zero cards."""
    cards = live.get("reds") or {}
    if any(
        type(cards.get(side)) is not int or not 0 <= cards[side] < 20
        for side in ("home", "away")
    ):
        raise LiveGap(reason)
    return dict(reds_h=cards["home"], reds_a=cards["away"])


def running(row, data, model):
    """MatchNet's goal means under the production clock, which counts red cards."""
    from .forecast_trial import matchnet_rates, running_projection
    from .inplay import MODEL_VERSION

    if model.get("version") != MODEL_VERSION:
        raise LiveRejected("model_version")
    rates = matchnet_rates(row)
    if not rates:
        raise LiveRejected("invalid_grid")
    clock = {k: data[k] for k in ("phase", "minute", "added")}
    state = [data[k] for k in ("home", "away", "reds_h", "reds_a")]
    return dict(
        clock,
        wdl=running_projection(rates, *clock.values(), state, model),
        method="production_clock",
    )


def inplay(row, live, now):
    if (row["fixture_id"], row["home"], row["away"]) != (
        live["match"],
        live["homeTeam"],
        live["awayTeam"],
    ):
        raise LiveRejected("fixture_mismatch")
    start = datetime.fromisoformat(row["kickoff"])
    if (
        start != datetime.fromisoformat(live["kickoffAt"])
        or not datetime.fromisoformat(row["issued"]) < start <= now
    ):
        raise LiveRejected("invalid_kickoff")
    if live["suspended"] or live["status"] not in ("in_play", "half_time"):
        raise LiveRejected("inactive")
    if live["families"].get("score") != "live":
        raise LiveRejected("non_live_score")
    if not live.get("freshAt"):
        raise LiveGap("missing_timestamp")
    fresh = datetime.fromisoformat(live["freshAt"])
    if fresh < start or now - fresh > MAX_AGE:
        raise LiveGap("stale_observation")
    if fresh > now:
        raise LiveGap("future_timestamp")
    phase = live["period"]
    base = dict(
        match_id=row["opta_id"],
        grid=row["grid"],
        home=live["score"]["home"],
        away=live["score"]["away"],
    )
    if any(type(n) is not int or not 0 <= n < 17 for n in (base["home"], base["away"])):
        raise LiveGap("invalid_score")
    if phase is None:
        raise LiveGap("missing_period")
    if live["status"] == "in_play" and phase in ("first_half", "second_half"):
        minute, added = regulation_clock(
            phase, live.get("minute"), live.get("minuteAdded")
        )
        cards = dismissals(live, "incomplete_cards")
        return dict(base, phase=phase, minute=minute, added=added, **cards)
    if live["status"] != "half_time" or phase != "first_half":
        raise LiveRejected("unsupported_phase")
    if (
        live["families"].get("stats") != "live"
        or live["families"].get("events") != "live"
        or len(live.get("stats") or []) != 2
    ):
        raise LiveGap("incomplete_halftime")
    xg = {r["teamId"]: r.get("xg") for r in live["stats"]}
    if set(xg) != {row["home"], row["away"]} or any(
        type(x) not in (int, float) or not math.isfinite(x) or x < 0
        for x in xg.values()
    ):
        raise LiveGap("invalid_halftime_xg")
    cards = dismissals(live, "incomplete_halftime_cards")
    return dict(
        base,
        phase="half_time",
        minute=45,
        day=row["day"],
        xg_h=xg[row["home"]],
        xg_a=xg[row["away"]],
        **cards,
    )


def select(row, live, now):
    if now < datetime.fromisoformat(row["kickoff"]):
        return row
    if (
        live
        and live["key"] == row["key"]
        and timedelta(0) <= now - datetime.fromisoformat(live["fresh"]) <= MAX_AGE
    ):
        return {k: v for k, v in {**row, **live}.items() if k != "grid"}
    return None


def reconcile(state, calendar):
    """Only incorporate regulation results that agree with the independent Sport calendar."""
    ready = {c["match"]["match_id"] for c in state["history"]}
    verified = {}
    missing = []
    for m in calendar:
        r = resolve(m, state, "Played")
        if not r or r["match_id"] not in ready:
            missing.append(m["id"])
            continue
        mid = r["match_id"]
        if mid in verified:
            raise ValueError("ambiguous completed match")
        verified[mid] = m["id"]
    history = [c for c in state["history"] if c["match"]["match_id"] in verified]
    digest = sha256(encode([verified, sorted(missing)])).hexdigest()
    return dict(
        state,
        history=history,
        calendar=digest,
        missing=sorted(missing),
        unverified=len(ready - verified.keys()),
    )


def recent(records, team, day):
    """Attach the latest five historical LEM results as context, never a model input."""
    samples = []
    for mid, r in records.items():
        if r["day"] >= day or team not in (r["home"], r["away"]):
            continue
        side = int(team == r["away"])
        samples.append(
            dict(
                fixture_id=mid,
                day=r["day"],
                xg_for=r["xg"][side],
                xg_against=r["xg"][1 - side],
            )
        )
    return sorted(samples, key=lambda r: (r["day"], r["fixture_id"]), reverse=True)[:5]


def trial_due(now, rows, *, live=False):
    """Use the existing two-minute timer and stop after the final settlement check."""
    close = datetime.fromisoformat("2026-12-23T09:00:00Z")
    if (
        not datetime.fromisoformat("2026-12-15T21:00:00Z")
        <= now
        < close + timedelta(minutes=12)
    ):
        return False
    return (
        live
        or now >= close
        or now.minute % 30 < 2
        or any(
            -4200
            <= (now - datetime.fromisoformat(r["kickoff"])).total_seconds()
            <= 10800
            for r in rows
        )
    )
