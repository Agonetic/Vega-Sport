"""Private blends of the public forecast and MatchNet. Paired before kickoff, never published."""

from datetime import datetime, timedelta
from math import exp, log, sqrt
from random import Random
from statistics import mean

from . import forecast_trial as trial

START = datetime.fromisoformat("2026-12-24T00:00:00Z")
STOP = datetime.fromisoformat("2027-07-01T00:00:00Z")
KEPT = ("at", "key", "issued", "source", "release", "current", "matchnet")
MODELS = ("matchnet", "blend", "lineup", "lineup_blend", "lineup_fit")
# Frozen logistic weights, fitted on matches before July 2026. Log odds of home then away
# against the draw: public home, public away, line-up home, line-up away, constant.
FIT = (
    (0.654999, 0.351873, 0.585698, -0.15697, -0.199036),
    (0.392184, 0.690235, -0.107966, 0.570801, -0.235433),
)


def blend(current, matchnet):
    """Normalized geometric mean, the equal-weight pool of the December replay."""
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
        lineup_issued=found["issued"],
        lineup_blend=blend(current, found["wdl"]),
        lineup_fit=stack(current, found["wdl"]),
    )


def observe(state, now, fixtures, previews):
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
                r["pre"] = {k: pair[k] for k in KEPT}
                r["pre"]["blend"] = blend(pair["current"], pair["matchnet"])
                r["pre"].update(
                    lineup_pair(pair["current"], preview.get("lineup"), now)
                )
            continue
        if r["pre"] and start - datetime.fromisoformat(r["pre"]["at"]) > timedelta(
            hours=1
        ):
            r["pre"] = None
        r["score"] = trial.regulation_score(m)


def report(state):
    """Each forecast against the public one. The three line-up rows share their own matches."""
    rows = [r for r in state.values() if r["pre"] and r["pre"]["blend"]]
    ready = [r for r in rows if r["pre"].get("lineup_blend") and r["pre"]["lineup_fit"]]
    return [
        trial.summarize(ready if k.startswith("lineup") else rows, "pre", k)
        for k in MODELS
    ]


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
