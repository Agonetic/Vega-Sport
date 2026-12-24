"""Private, prospective one-week evaluation. No queries or writes to public forecasts."""

from datetime import datetime, timedelta
from hashlib import sha256
from hmac import compare_digest
from math import fsum, log
from statistics import mean
from random import Random
import re

from . import forecast, inplay
from .ml_grid import GridValidationError, validate_score_grid
from .ml_modal import LEAGUES

START = datetime.fromisoformat("2026-12-15T23:00:00Z")
STOP = datetime.fromisoformat("2026-12-22T23:00:00Z")
CLOSE = datetime.fromisoformat("2026-12-23T09:00:00Z")
STAGES = ("pre", "25", "ht", "70")
TTL = timedelta(seconds=180)
VOID = ("canceled", "postponed", "abandoned", "awarded")
LAST_STOP = max(stop for stop, _ in inplay.STOPPAGE_MIX)


def authorized(header, digest):
    if not isinstance(header, str) or not re.fullmatch(
        r"Bearer [A-Za-z0-9_-]{43}", header
    ):
        return False
    return compare_digest(sha256(header[7:].encode()).hexdigest(), digest)


def valid(values):
    return (
        isinstance(values, (list, tuple))
        and len(values) == 3
        and all(type(x) in (float, int) and 0 <= x <= 1 for x in values)
        and abs(sum(values) - 1) < 1e-3
    )


def rates_from_lem(row, day, now):
    """Descriptive xG projection, not a native LEM match forecast."""
    if (
        not row.get("lem")
        or not row.get("lem_observed")
        or datetime.fromisoformat(row["lem_observed"]) > now
    ):
        return None
    samples = []
    for side in ("home", "away"):
        matches = row["lem"][side][:5]
        pairs = {
            r["fixture_id"]: (r["xg_for"], r["xg_against"])
            for r in matches
            if r["day"] < day
            and all(
                type(x) in (float, int) and 0 <= x <= 100
                for x in (r["xg_for"], r["xg_against"])
            )
        }
        if len(pairs) < 2:
            return None
        samples.append([mean(xs) for xs in zip(*pairs.values())])
    return [(samples[i][0] + samples[1 - i][1]) / 2 for i in (0, 1)]


def stage(phase, minute):
    if phase == "first_half" and 25 <= minute < 30:
        return "25"
    if phase == "half_time" and minute == 45:
        return "ht"
    if phase == "second_half" and 70 <= minute < 75:
        return "70"
    return None


def loss(p, y):
    return dict(
        log=-log(max(1e-15, p[y])),
        brier=sum((v - int(i == y)) ** 2 for i, v in enumerate(p)),
        accuracy=int(p.index(max(p)) == y),
    )


def matchnet_rates(row):
    """Freeze the grid's goal means for a private in-play projection only."""
    try:
        grid = validate_score_grid(row.get("grid"), expected_size=17)
    except GridValidationError:
        return None
    # Confirm the grid is the source of the pre-match probabilities.
    outcome = [[], [], []]
    for home, cells in enumerate(grid):
        for away, p in enumerate(cells):
            outcome[1 + (away > home) - (home > away)].append(p)
    if any(abs(fsum(bucket) - v) > 1e-8 for bucket, v in zip(outcome, row["wdl"])):
        return None
    return [
        fsum(i * fsum(cells) for i, cells in enumerate(axis))
        for axis in (grid, zip(*grid))
    ]


def regulation_score(m):
    """The final score of a match settled in regulation, else None."""
    goals = [m.get(k) for k in ("score_home", "score_away")]
    if (
        m["status"] == "finished"
        and not m.get("has_playoff")
        and m.get("score_penalty_home") is None
        and m.get("score_penalty_away") is None
        and all(type(x) is int and 0 <= x < 100 for x in goals)
    ):
        return goals
    return None


def pair(m, row, now, kickoff):
    if (
        m["status"] != "not_started"
        or not row
        or not now < kickoff
        or (m["id"], m["home_team"]["id"], m["away_team"]["id"], kickoff)
        != (
            row["fixture_id"],
            row["home"],
            row["away"],
            datetime.fromisoformat(row["kickoff"]),
        )
        or datetime.fromisoformat(row["issued"]) > now
        or not valid(row["wdl"])
    ):
        return None
    values = [(m.get("forecast") or {}).get(k) for k in ("home", "draw", "away")]
    if not valid(values):
        return None
    rates = [(m.get("rates") or {}).get(k) for k in ("home", "away")]
    if not all(type(v) in (int, float) and 0 < v < 100 for v in rates):
        rates = None
    lem = rates_from_lem(row, kickoff.date().isoformat(), now)
    return dict(
        at=now.isoformat(),
        key=row["key"],
        issued=row["issued"],
        source=row["source"],
        release=row["release"],
        rates=rates,
        current=[x / sum(values) for x in values],
        matchnet=row["wdl"],
        matchnet_rates=matchnet_rates(row),
        lem_rates=lem,
        lem=list(forecast.outcome(forecast.score_grid(*lem))) if lem else None,
    )


def running_projection(rates, phase, minute, added, state, model):
    """Extend only a verified in-play observation, never a settled result."""
    if not rates:
        return None

    def project(at, extra=0, scale=1):
        return list(
            inplay.ctmc_outcome(
                rates[0] * scale, rates[1] * scale, at, *state, model, added=extra
            )
        )

    if minute == 90:
        # At +7 the conditional mixture has one minute left. Outside its
        # support keep a positive fraction of that minute while play continues.
        final_step = LAST_STOP - 1
        if added > final_step:
            return project(90, final_step, 1 / (1 + added - final_step))
        return project(90, added)
    if phase == "first_half" and minute == 45:
        # The second half remains in full. Retain a diminishing share of the
        # final first-half minute until an explicit half-time break arrives.
        share = 0.5 / (1 + added)
        return [p + share * (q - p) for p, q in zip(project(45), project(44))]
    return project(minute)


def _align(pre, live, now, kickoff, model):
    if not pre or not pre["rates"]:
        return None, "no_anchor"
    if not live:
        return None, "no_pulse"
    if live.get("key") != pre["key"]:
        return None, "key_mismatch"
    if model.get("version") != inplay.MODEL_VERSION:
        return None, "model_version"
    phase, minute = live.get("phase"), live.get("minute")
    added = live.get("added")
    if added is None:
        added = 0
    if (
        type(minute) is not int
        or type(added) is not int
        or not 0 <= added <= 300
        or not (
            phase == "half_time"
            and minute == 45
            and not added
            or phase == "first_half"
            and 0 <= minute <= 45
            and (not added or minute == 45)
            or phase == "second_half"
            and 45 <= minute <= 90
            and (not added or minute == 90)
        )
    ):
        return None, "invalid_clock"
    try:
        stamp = datetime.fromisoformat(live["fresh"])
        if not kickoff <= stamp <= datetime.fromisoformat(live["updated"]) <= now:
            return None, "invalid_timestamp"
    except (ValueError, KeyError, TypeError):
        return None, "invalid_timestamp"
    if now - stamp > TTL:
        return None, "stale"
    if not valid(live.get("wdl")):
        return None, "invalid_probabilities"
    if not all(isinstance(live.get(k), dict) for k in ("score", "reds")):
        return None, "invalid_state"
    state = [live[k].get(side) for k in ("score", "reds") for side in ("home", "away")]
    if not all(type(x) is int and 0 <= x < 20 for x in state):
        return None, "invalid_state"

    def project(rates):
        return running_projection(rates, phase, minute, added, state, model)

    return dict(
        at=now.isoformat(),
        fresh=live["fresh"],
        revision=live["revision"],
        phase=phase,
        minute=minute,
        score=state[:2],
        reds=state[2:],
        added=added,
        version=model["version"],
        extended=minute == 90 and added >= LAST_STOP,
        # Keep the actual baseline while it is defined. Only the labelled
        # extension at 90+8 and later replaces an unavailable public value.
        current=(
            list(inplay.ctmc_outcome(*pre["rates"], minute, *state, model))
            if phase == "first_half" and minute == 45
            else project(pre["rates"])
        ),
        matchnet=project(pre.get("matchnet_rates")),
        lem=project(pre["lem_rates"]),
        tacticrl=live["wdl"],
    ), "paired"


def aligned(pre, live, now, kickoff, model):
    return _align(pre, live, now, kickoff, model)[0]


def record_clock(record, live, now, reason):
    """Bounded private trace. Never retain raw input or credentials."""
    if not live:
        return
    entry = dict(at=now.isoformat(), reason=reason)
    for k in ("revision", "minute", "added"):
        value = live.get(k)
        entry[k] = value if type(value) is int else None
    log = record.setdefault("diagnostics", [])
    log.append(entry)
    del log[:-120]


def observe(state, now, fixtures, previews, pulses, model):
    """One writer. Keep observations and corrections, never backfill a missed checkpoint."""
    if now > CLOSE:
        return
    seen = set()
    for m in fixtures:
        mid = m["id"]
        if not m.get("time_utc") or m["league"]["id"] not in LEAGUES.values():
            continue
        start = datetime.fromisoformat(m["time_utc"])
        if not START <= start < STOP:
            continue
        if mid in seen:
            raise ValueError("ambiguous fixture")
        seen.add(mid)
        identity = [
            m["home_team"]["id"],
            m["away_team"]["id"],
            m["league"]["id"],
            start.isoformat(),
        ]
        r = state.setdefault(
            mid,
            dict(
                identity=identity,
                id=mid,
                home=m["home_team"]["name"],
                away=m["away_team"]["name"],
                league=m["league"]["name"],
                kickoff=start.isoformat(),
                pre=None,
                live=None,
                checkpoints={},
                history=[],
                score=None,
            ),
        )
        r["live"] = None
        if r["identity"] != identity or m["status"] in VOID:
            record_clock(r, pulses.get(mid), now, "excluded")
            r.update(excluded=True, score=None)
            continue
        if r.get("excluded"):
            continue
        r["absent"] = False
        status = m["status"]
        if now < start:
            sample = pair(m, previews.get(mid), now, start)
            if sample:
                if not r["pre"] or any(
                    v != r["pre"].get(k) for k, v in sample.items() if k != "at"
                ):
                    r["history"].append(sample)
                r["pre"] = sample
            elif status != "not_started":
                r["pre"] = None
            continue
        if r["pre"] and start - datetime.fromisoformat(r["pre"]["at"]) > timedelta(
            hours=1
        ):
            r["pre"] = None
        if status == "finished":
            record_clock(r, pulses.get(mid), now, "finished")
            goals = regulation_score(m)
            if goals and goals != r["score"]:
                r["history"].append(dict(at=now.isoformat(), score=goals))
            r["score"] = goals
            continue
        r["score"] = None
        if status not in (
            "not_started",
            "in_play",
            "half_time",
        ):
            record_clock(r, pulses.get(mid), now, "inactive")
            continue
        pulse = pulses.get(mid)
        sample, reason = _align(r["pre"], pulse, now, start, model)
        record_clock(r, pulse, now, reason)
        if not sample:
            continue
        r["live"] = sample
        label = stage(sample["phase"], sample["minute"])
        if label and label not in r["checkpoints"]:
            r["checkpoints"][label] = sample
            r["history"].append(dict(sample, stage=label, inplay_model=model))
    for mid in state.keys() - seen:
        record_clock(state[mid], pulses.get(mid), now, "absent")
        state[mid].update(absent=True, live=None, score=None)


def winner(home, away):
    return 0 if home > away else 2 if home < away else 1


def summarize(rows, stage_name, candidate, reference="current", outcome=winner):
    scores = []
    captured = 0
    for r in rows:
        obs = r["pre"] if stage_name == "pre" else r["checkpoints"].get(stage_name)
        if not obs or not obs.get(candidate) or r.get("excluded") or r["absent"]:
            continue
        captured += 1
        if r["score"] is None:
            continue
        y = outcome(*r["score"])
        scores.append((loss(obs[reference], y), loss(obs[candidate], y)))
    result = dict(
        stage=stage_name,
        model=candidate,
        n=len(scores),
        captured=captured,
        current=None,
        candidate=None,
        delta=None,
        interval=None,
    )
    if scores:
        for i, k in enumerate(("current", "candidate")):
            result[k] = {
                metric: mean(pair[i][metric] for pair in scores)
                for metric in ("log", "brier", "accuracy")
            }
        result["delta"] = {
            k: result["candidate"][k] - result["current"][k] for k in result["current"]
        }
        if len(scores) >= 5:
            rng = Random(20261216)
            result["interval"] = {}
            for metric in ("log", "brier"):
                diff = [b[metric] - a[metric] for a, b in scores]
                draws = sorted(
                    sum(rng.choices(diff, k=len(diff))) / len(diff) for _ in range(2000)
                )
                result["interval"][metric] = [draws[49], draws[1949]]
    return result


def view(state, now):
    """Allowlist the only fields the private dashboard may receive."""
    matches = []
    for r in sorted(state.values(), key=lambda v: (v["kickoff"], v["id"])):
        card = {k: r[k] for k in ("id", "home", "away", "kickoff", "league", "score")}
        card["excluded"] = bool(r.get("excluded") or r["absent"])
        card["pre"] = card["live"] = None
        if not card["excluded"] and r["pre"]:
            card["pre"] = {
                k: r["pre"][k]
                for k in ("at", "matchnet", "lem", "current", "lem_rates")
            }
            if (
                r["live"]
                and timedelta(0)
                <= now - datetime.fromisoformat(r["live"]["fresh"])
                <= TTL
            ):
                card["live"] = r["live"]
        matches.append(card)
    return dict(
        start=START.isoformat(),
        stop=STOP.isoformat(),
        close=CLOSE.isoformat(),
        matches=matches,
        results=[
            summarize(state.values(), label, candidate)
            for label in STAGES
            for candidate in (
                ("matchnet", "lem") if label == "pre" else ("tacticrl", "lem")
            )
        ],
    )
