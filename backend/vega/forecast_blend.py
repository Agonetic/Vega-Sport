"""Private blends of the public forecast and MatchNet. Paired before kickoff, never published."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
import json
from math import exp, log, sqrt
from random import Random
from statistics import mean
from urllib.parse import urlencode
from urllib.request import urlopen

from . import forecast_trial as trial
from .ml_grid import derive_grid_markets
from .ml_modal import API

START = datetime.fromisoformat("2026-12-24T00:00:00Z")
STOP = datetime.fromisoformat("2027-07-01T00:00:00Z")
KEPT = (
    "at",
    "key",
    "issued",
    "source",
    "release",
    "current",
    "matchnet",
    "matchnet_rates",
)
# Read from the match's own public forecast. `_over` is [over, under] 2.5 goals.
READ = ("public_at", "current_over", "current_lineup", "current_lineup_over")
# Equal-weight pools of two forecasts that know as much.
POOLS = dict(
    blend=("current", "matchnet"),
    lineup_blend=("current_lineup", "lineup"),
    blend_over=("current_over", "matchnet_over"),
    lineup_blend_over=("current_lineup_over", "lineup_over"),
)
# Each forecast and the public one it is scored against.
MODELS = dict(
    matchnet="current",
    blend="current",
    lineup="current_lineup",
    lineup_blend="current_lineup",
    lineup_fit="current_lineup",
    matchnet_over="current_over",
    blend_over="current_over",
    lineup_over="current_lineup_over",
    lineup_blend_over="current_lineup_over",
)
# Frozen logistic weights, fitted on matches before July 2026. Log odds of home then away
# against the draw: public home, public away, line-up home, line-up away, constant.
FIT = (
    (0.654999, 0.351873, 0.585698, -0.15697, -0.199036),
    (0.392184, 0.690235, -0.107966, 0.570801, -0.235433),
)


def fetch(mid):
    url = API.removesuffix("fixtures") + "forecasts/match?" + urlencode(dict(match=mid))
    with urlopen(url, timeout=12) as response:
        return json.load(response)


def published(found):
    """A public forecast as its three chances and its goals, or raise.

    The last row and the last column of the public grid hold five goals or more.
    """
    chances = [found[k] for k in ("home", "draw", "away")]
    grid = found["grid"]
    if not trial.valid(chances) or [len(cells) for cells in grid] != [6] * 6:
        raise ValueError("unexpected public forecast")
    sides, goals = [0.0] * 3, [0.0] * 2
    for home, cells in enumerate(grid):
        for away, p in enumerate(cells):
            sides[1 + (away > home) - (home > away)] += p
            goals[under(home, away)] += p
    if min(map(min, grid)) < 0 or not all(
        abs(a - b) <= 0.01 for a, b in zip(sides, chances)
    ):
        raise ValueError("the grid does not give the chances")
    return [p / sum(chances) for p in chances], [p / sum(goals) for p in goals]


def details(fixtures, now):
    """The match's own public forecast, in its last hour only. A failure costs that match alone."""

    def read(mid):
        found = {}
        try:
            answer = fetch(mid)
            if answer["match"] != mid:
                raise ValueError("another match")
            _, goals = published(answer["forecast"])
            found.update(public_at=now.isoformat(), current_over=goals)
            if answer.get("lineups"):
                chances, goals = published(answer["lineups"]["forecast"])
                found.update(current_lineup=chances, current_lineup_over=goals)
        except Exception as exc:
            print(
                "Public forecast unavailable", mid, type(exc).__name__, str(exc)[:120]
            )
        return found

    due = [
        m["id"]
        for m in fixtures
        if m["status"] == "not_started"
        and m.get("time_utc")
        and timedelta(0)
        < datetime.fromisoformat(m["time_utc"]) - now
        <= timedelta(hours=1)
    ]
    with ThreadPoolExecutor(8) as pool:
        return dict(zip(due, pool.map(read, due)))


def under(home, away):
    """The index of the goals' outcome: 0 over 2.5, 1 under."""
    return int(home + away < 3)


def over_under(over):
    """A list, so that a chance of zero is never read as a missing one."""
    known = type(over) in (float, int) and 0 <= over <= 1
    return [over, 1 - over] if known else None


def blend(current, matchnet):
    """Normalized geometric mean, the equal-weight pool of the December replay."""
    if not current or not matchnet:
        return None
    p = [sqrt(a * b) for a, b in zip(current, matchnet)]
    total = sum(p)
    return [x / total for x in p] if total else None


def stack(current, lineup):
    """The public forecast and the line-up forecast under the fitted weights."""
    if min(*current, *lineup) <= 0:
        return None
    odds = [log(p[i] / p[1]) for p in (current, lineup) for i in (0, 2)]
    home, away = (exp(sum(w * x for w, x in zip(row, [*odds, 1]))) for row in FIT)
    total = home + 1 + away
    return [home / total, 1 / total, away / total]


def lineup_pair(current, found, now):
    if (
        not found
        or not trial.valid(found.get("wdl"))
        or datetime.fromisoformat(found["issued"]) > now
    ):
        return {}
    return dict(
        lineup=found["wdl"],
        lineup_over=over_under(found.get("over")),
        lineup_issued=found["issued"],
        lineup_fit=stack(current, found["wdl"]),
    )


def observe(state, now, fixtures, previews, public):
    """One writer. Keep the last pair before kickoff. Leave matches outside `fixtures` untouched."""
    for m in fixtures:
        if not m.get("time_utc"):
            continue
        start = datetime.fromisoformat(m["time_utc"])
        identity = [m["home_team"]["id"], m["away_team"]["id"], start.isoformat()]
        r = state.get(m["id"])
        if r is None:
            if not START <= start < STOP:
                continue
            r = state[m["id"]] = dict(
                identity=identity,
                league=m["league"]["name"],
                pre=None,
                score=None,
                excluded=False,
                absent=False,
            )
        if r["identity"] != identity or m["status"] in trial.VOID:
            r.update(excluded=True, score=None)
        if r["excluded"]:
            continue
        if now < start:
            preview = previews.get(m["id"])
            pair = trial.pair(m, preview, now, start)
            if pair:
                # What a read does not give keeps its last value. The site never withdraws
                # a line-up forecast, so an answer without it is an older copy.
                seen = {**(r["pre"] or {}), **public.get(m["id"], {})}
                pre = {k: pair[k] for k in KEPT}
                pre.update({k: seen[k] for k in READ if k in seen})
                if pair["matchnet_rates"]:
                    markets = derive_grid_markets(preview["grid"])
                    pre["matchnet_over"] = over_under(markets["p_over_25"])
                pre.update(lineup_pair(pair["current"], preview.get("lineup"), now))
                for name, parts in POOLS.items():
                    pre[name] = blend(*(pre.get(k) for k in parts))
                r["pre"] = pre
            continue
        if r["pre"] and start - datetime.fromisoformat(r["pre"]["at"]) > timedelta(
            hours=1
        ):
            r["pre"] = None
        r["score"] = trial.regulation_score(m)


def report(state):
    """Each forecast against the public one that knows as much. One reference, one set of matches."""
    results = []
    for name, reference in MODELS.items():
        needed = [reference, *(k for k, v in MODELS.items() if v == reference)]
        rows = [
            r
            for r in state.values()
            if r["pre"] and all(r["pre"].get(k) for k in needed)
        ]
        outcome = under if reference.endswith("_over") else trial.winner
        row = trial.summarize(rows, "pre", name, reference, outcome)
        results.append(dict(row, reference=reference))
    return results


def running_report(state, play):
    """In play, the chances against the plain clock: log loss, one average per match."""
    gaps, checkpoints = [], 0
    for mid, seen in play.items():
        r = state.get(mid)
        if not r or r["excluded"] or r["score"] is None:
            continue
        home, away = r["score"]
        y = 1 + (away > home) - (home > away)
        gaps.append(
            mean(
                trial.loss(s["chances"], y)["log"] - trial.loss(s["current"], y)["log"]
                for s in seen.values()
            )
        )
        checkpoints += len(seen)
    interval = None
    if len(gaps) >= 5:
        rng = Random(20261223)
        draws = sorted(mean(rng.choices(gaps, k=len(gaps))) for _ in range(2000))
        interval = [draws[49], draws[1949]]
    return dict(
        n=len(gaps),
        checkpoints=checkpoints,
        delta=mean(gaps) if gaps else None,
        interval=interval,
    )
