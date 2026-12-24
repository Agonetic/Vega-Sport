"""Post-freeze Opta F24 to regulation stints, using MatchNet's clean geometric design.

Coefficients are the independently pinned, prefix-only half-year logistic
fits (intercept then the eleven v4 design terms). Never substitute provider
xG, a live shot model or a made-up prior.
"""

from datetime import date
import json
import math

from . import ml_matchnet_inputs as schema, xg
from .ml_registry import compute_manifest_sha256 as digest

# Frozen MatchNet v4/stage1_build_bundle_v4.py uses presence of q29 OR
# q154 for is_assisted. q154 can be assigned retrospectively. This version
# reproduces that design only on independently verified *completed* matches.
# Never use it on the target or in live pre-shot xG (quarantined by #501).
DESIGN_VERSION = "matchnet-v4-history-q29-q154-v1"
_HISTORICAL_ASSIST = frozenset({"29", "154"})


def coefficients(config, day):
    start = date(day.year, 1 if day.month <= 6 else 7, 1)
    fit = config["geometric_xg"][f"{day.year}-H{1 if day.month <= 6 else 2}"]
    schema.closed(fit, {"trained_through", "coefficients"})
    weights = fit["coefficients"]
    schema.require(
        schema._day(fit["trained_through"]) < start
        and len(weights) == 12
        and all(type(w) in (float, int) and math.isfinite(w) for w in weights),
        "Missing or non-causal clean geometric xG fit",
    )
    return weights


def design_row(event, qualifiers):
    x, y = event["x"], event["y"]
    valid = x is not None and y is not None
    if valid:
        schema.require(0 <= x <= 100 and 0 <= y <= 100, "Invalid Opta coordinates")
    xm, ym = xg.opta_to_meters(x, y) if valid else (94.0, 34.0)
    dx, dy = max(0.2, 105.0 - xm), ym - 34.0
    dist = round(math.hypot(dx, dy), 3)
    angle = round(abs(math.atan2(3.66 - dy, dx) - math.atan2(-3.66 - dy, dx)), 4)
    q = qualifiers
    return [
        1.0,
        dist / 30,
        math.log1p(dist),
        angle,
        round(abs(dy), 3) / 20,
        "9" in q,
        "15" in q,
        "23" in q,
        bool(q & {"24", "25", "26"}),
        "108" in q,
        bool(q & _HISTORICAL_ASSIST),
        valid,
    ]


def _shot(event, qualifiers, weights):
    design = design_row(event, qualifiers)
    logit = sum(a * b for a, b in zip(weights, design, strict=True))
    return max(0.003, min(0.96, 1 / (1 + math.exp(-max(-12.0, min(12.0, logit))))))


def completed(match, available, squads, actions, config):
    """Build from an independently enumerated match. Reject partial feeds."""
    day = schema._day(match["match_date"])
    weights = coefficients(config, day)
    sides = {match[side + "_team_id"]: side[0] for side in ("home", "away")}
    active = {"h": set(), "a": set()}
    bench = {"h": set(), "a": set()}
    for side in active:
        match[side + "_starters"], match[side + "_subs"] = [], []
    for row in sorted(squads, key=lambda r: (r["formation_place"] or 99, r["opta_player_key"])):
        side = sides[row["team"]]
        pid, role = row["opta_player_key"], row["position"]
        schema.require(pid == row["player"] and row["is_starter"] is not None, "Ambiguous Opta squad")
        if row["is_starter"]:
            schema.require(row["sub_on_minute"] in (None, 0), "Starter joined later")
            active[side].add(pid)
            match[side + "_starters"].append([pid, role])
        else:
            bench[side].add(pid)
            match[side + "_subs"].append([pid, role])
    schema.require(all(len(s) == 11 for s in active.values()), "Missing starting players")
    ends = {}
    events = []
    for row in actions:
        period, minute, second = row["period_code"], row["minute"], row["second"]
        schema.require(
            minute is not None and minute >= 0 and second is not None and 0 <= second <= 59,
            "Missing Opta action clock",
        )
        at = minute + second / 60.0
        if row["type_code"] == 30:
            ends[period] = max(at, ends.get(period, 0))
        else:
            events.append((period, at, row))
    schema.require(ends.keys() == {1, 2} and ends[1] >= 45 and ends[2] >= 90, "Incomplete regulation")
    half = min(58.0, ends[1])
    end = min(115.0, half + min(62.0, ends[2] - 45.0))
    changes, shots = [], []
    for period, at, event in events:
        schema.require(at <= ends[period] and (period == 1 or at >= 45), "Out of period action")
        t = min(at, half) if period == 1 else min(end, half + at - 45.0)
        raw = json.loads(event["qualifiers"] or "{}")
        schema.require(isinstance(raw, dict), "Malformed F24 qualifiers")
        q = set(raw)
        kind = event["type_code"]
        if kind == 17 and not q.intersection({"32", "33"}):
            continue
        side = sides[event["team"]]
        if kind in (17, 18, 19):
            changes.append((t, kind == 19, side, event["player"], kind))
        elif kind == 16 and "28" in q:
            shots.append((t, "a" if side == "h" else "h", True, None, False))
        else:
            shots.append((t, side, kind == 16, _shot(event, q, weights), "9" in q))

    stints, marks = [], []
    previous = 0.0

    def finish(at):
        nonlocal previous
        if at - previous < 0.25:
            return
        # features.enqueue credits dur to each active player. Derive it from
        # the serialized endpoints so independent rounding cannot accumulate.
        t0, t1 = round(previous, 3), round(at, 3)
        st = dict(t0=t0, t1=t1, dur=round(t1 - t0, 3))
        for side in ("h", "a"):
            st.update(
                {
                    side + "_players": sorted(active[side]),
                    "n_" + side: len(active[side]),
                    side + "g": 0,
                    side + "_shots": 0,
                    side + "_pens": 0,
                }
            )
        stints.append(st)
        marks.append([0.0, 0.0])
        previous = at

    groups = []
    for change in sorted(changes):
        if not groups or change[0] - groups[-1][0] > 0.08:
            groups.append((change[0], []))
        groups[-1][1].append(change)
    withdrawn = {"h": set(), "a": set()}
    for at, group in groups:
        # A player can be sent off after leaving the pitch. That card
        # changes neither active players nor the boundaries of a stint.
        group = [c for c in group if not (c[4] == 17 and c[3] in withdrawn[c[2]])]
        if not group:
            continue
        finish(at)
        for _, enters, side, player, kind in sorted(group, key=lambda c: c[1]):
            if enters:
                bench[side].remove(player)
                active[side].add(player)
            elif kind == 17 and player in bench[side]:
                bench[side].remove(player)
            else:
                active[side].remove(player)
                if kind == 18:
                    withdrawn[side].add(player)
    finish(end)
    for t, side, goal, mark, penalty in shots:
        i = next((i for i, st in enumerate(stints) if t <= st["t1"] + 0.0001), len(stints) - 1)
        stints[i][side + "g"] += int(goal)
        if mark is not None:
            stints[i][side + "_shots"] += 1
            stints[i][side + "_pens"] += int(penalty)
            marks[i][int(side == "a")] += mark
    row = dict(match=dict(match, stints=stints), available_at=available.isoformat(), stint_xg_clean=marks)
    schema._completed(row, available)  # Includes the match-wide drift and sum(dur) checks from #515.
    lineage = dict(
        design_version=DESIGN_VERSION,
        match_id=match["match_id"],
        actions_sha256=digest(actions).hex(),
        squads_sha256=digest(squads).hex(),
        fit_sha256=digest(weights).hex(),
        row_sha256=digest(row).hex(),
    )
    return row, lineage
