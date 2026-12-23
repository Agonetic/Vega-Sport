"""Private 50/50 blend of the public forecast and MatchNet. Paired before kickoff, never published."""

from datetime import datetime, timedelta
from math import sqrt

from . import forecast_trial as trial

START = datetime.fromisoformat("2026-12-24T00:00:00Z")
STOP = datetime.fromisoformat("2027-07-01T00:00:00Z")
KEPT = ("at", "key", "issued", "source", "release", "current", "matchnet")


def blend(current, matchnet):
    """Normalized geometric mean, the equal-weight pool of the December replay."""
    p = [sqrt(a * b) for a, b in zip(current, matchnet)]
    total = sum(p)
    return [x / total for x in p] if total else None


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
            pair = trial.pair(m, previews.get(m["id"]), now, start)
            if pair:
                r["pre"] = {k: pair[k] for k in KEPT}
                r["pre"]["blend"] = blend(pair["current"], pair["matchnet"])
            continue
        if r["pre"] and start - datetime.fromisoformat(r["pre"]["at"]) > timedelta(
            hours=1
        ):
            r["pre"] = None
        r["score"] = trial.regulation_score(m)


def report(state):
    """MatchNet and the blend against the public forecast, on the same matches."""
    rows = [r for r in state.values() if r["pre"] and r["pre"]["blend"]]
    return [trial.summarize(rows, "pre", k) for k in ("matchnet", "blend")]
