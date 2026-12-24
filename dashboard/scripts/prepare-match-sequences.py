"""Prepare a loopback-only match review from the same competition files as core.match_actions.

In dashboard, run uv run --with duckdb scripts/prepare-match-sequences.py \
    outputs/chances/sources/events_UCL.parquet outputs/chances/sources/opta_fixtures.parquet 2026-2027
These files are offline parity references. The dashboard reads /advanced/actions.
Use only shot IDs to join the two feeds. Never join actions by rounded minute.
"""

import argparse
import json
from itertools import groupby
from pathlib import Path

import duckdb

SHOTS = {13, 14, 15, 16}
DEFENCE = {7: "tackle", 8: "intercept", 49: "recovery"}
ON_BALL = {
    1: "pass",
    2: "offside",
    3: "dribble",
    **DEFENCE,
    10: "save",
    11: "claim",
    12: "clearance",
    50: "loss",
}
PLAY = {1, 2, 3, 4}
# Restart, ball out, foul, end of play or a goal. An opponent clearance or
# deflection can be part of the same attacking wave, unlike a controlled recovery.
STOPS = {4, 5, 6, 30, 32, 74}


def location(x, y):
    return min(11, int(x * 0.12)) + 12 * min(7, int(y * 0.08))


def surface(connection, args):
    # Local pass-only expected threat. Freeze transitions before the season.
    # An incomplete pass ends the move. Direct goals are terminal rewards.
    rows = connection.execute(
        """
        SELECT x, y, end_x, end_y, type_id, outcome
          FROM read_parquet(?) WHERE season < ? AND season >= ?
          AND period_id BETWEEN 1 AND 4 AND type_id IN (1,13,14,15,16)
          AND x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100
    """,
        [args.events, args.season, str(int(args.season[:4]) - 3)],
    ).fetchall()
    counts, goals = [0] * 96, [0] * 96
    moves = [[0] * 96 for _ in counts]
    for x, y, ex, ey, kind, ok in rows:
        i = location(x, y)
        counts[i] += 1
        if kind == 16:
            goals[i] += 1
        if (
            kind == 1
            and ok
            and ex is not None
            and ey is not None
            and 0 <= ex <= 100
            and 0 <= ey <= 100
        ):
            moves[i][location(ex, ey)] += 1
    if not min(counts):
        return None
    values = [0.0] * 96
    for _ in range(250):
        update = [
            (goals[i] + sum(a * b for a, b in zip(row, values))) / counts[i]
            for i, row in enumerate(moves)
        ]
        if max(abs(a - b) for a, b in zip(values, update)) < 1e-8:
            break
        values = update
    return [round(v, 6) for v in update]


def action_values(connection, args):
    # Descriptive local VAEP approximation. The lookup is fixed before the
    # season. No score, time or label from a replayed game enters these bins.
    # After each non-goal action, find the next goal in the same period.
    result = connection.execute(
        """
        WITH actions AS (
          SELECT team_id, type_id, outcome, x, y,
            first_value(CASE WHEN type_id=16 THEN team_id END IGNORE NULLS) OVER (
              PARTITION BY match_id, period_id ORDER BY minute, second, file_row_number
              ROWS BETWEEN 1 FOLLOWING AND 10 FOLLOWING
            ) AS scorer
          FROM read_parquet(?,file_row_number=true)
          WHERE season < ? AND season >= ? AND period_id BETWEEN 1 AND 4
            AND team_id IS NOT NULL AND type_id IN (1,2,3,7,8,10,11,12,13,14,15,16,49,50)
            AND x BETWEEN 0 AND 100 AND y BETWEEN 0 AND 100
        )
        SELECT type_id, outcome, least(5,floor(x*.06))+6*least(3,floor(y*.04)),
          count(*), count(*) FILTER(WHERE scorer=team_id), count(*) FILTER(WHERE scorer<>team_id)
        FROM actions WHERE type_id<>16 GROUP BY 1,2,3
    """,
        [args.events, args.season, str(int(args.season[:4]) - 3)],
    ).fetchall()
    base = {}
    for kind, ok, _, n, scored, conceded in result:
        totals = base.setdefault((kind, bool(ok)), [0, 0])
        totals[0] += n
        totals[1] += scored - conceded
    values = {}
    for kind, ok, zone, n, scored, conceded in result:
        total, net = base[(kind, bool(ok))]
        values[(kind, bool(ok), zone)] = (scored - conceded + 40 * net / total) / (
            n + 40
        )
    return values


def extract(rows, values):
    shots, defence, run = [], [], []
    actions, markers = [], []
    chain = 0
    before = None
    last = period = None
    attacking = None
    for event_id, code, name, side, minute, second, x, y, ex, ey, ok, half, raw in rows:
        if half not in PLAY:
            continue
        if code in STOPS or half != period:
            run = []
            last = None
            period = half
        if code in (17, 19) and side and minute is not None and second is not None:
            flags = json.loads(raw or "{}")
            kind = (
                "sub"
                if code == 19
                else "red"
                if "33" in flags or "32" in flags
                else "yellow"
            )
            markers.append(
                dict(
                    at=minute * 60 + second,
                    period=half,
                    kind=kind,
                    side=side,
                    name=name or "",
                )
            )
        if code not in SHOTS and code not in ON_BALL:
            continue
        if side is None or minute is None or second is None:
            run = []
            continue
        time = minute * 60 + second
        if last is not None and (time < last or time - last > 15):
            run = []
        last_continuous = last is not None and 0 <= time - last <= 15
        last = time
        if x is None or y is None or not 0 <= x <= 100 or not 0 <= y <= 100:
            run = []
            continue
        qualifiers = json.loads(raw or "{}")
        restart = code == 1 and any(k in qualifiers for k in ("5", "6", "107", "124"))
        if restart:
            run = []
        if code in SHOTS or code in (1, 2, 3, 11, 49) or (code in (7, 8) and ok):
            if attacking != side:
                run = []
            attacking = side
        kind = "shot" if code in SHOTS else ON_BALL[code]
        if code == 1 and "6" in qualifiers:
            kind = "corner"
        if not run:
            chain += 1
        event = dict(
            kind=kind,
            at=time,
            period=half,
            side=side,
            name=name or "",
            x=x,
            y=y,
            chain=chain,
            ok=bool(ok),
            restart=restart,
            seq=len(actions),
        )
        if code in (1, 2):
            event["complete"] = bool(ok)
            if ex is not None and ey is not None and 0 <= ex <= 100 and 0 <= ey <= 100:
                event.update(ex=ex, ey=ey)
        if code in DEFENCE and ok:
            defence.append(event)
        if code in SHOTS:
            event["id"] = str(event_id)
            event["goal"] = code == 16
        zone = min(5, int(x * 0.06)) + 6 * min(3, int(y * 0.04))
        value = 1 if code == 16 else values.get((code, bool(ok), zone))
        if value is not None:
            prior = 0
            if before and before[0] == half and not restart and last_continuous:
                prior = before[2] if before[1] == side else -before[2]
            event["localValue"] = round(value - prior, 6)
        before = (half, side, value) if value is not None and code != 16 else None
        if code in SHOTS:
            event["onTarget"] = code == 16 or (code == 15 and "82" not in qualifiers)
        actions.append(event)
        if attacking is not None:
            run.append(event)
        if code in SHOTS:
            shots.append(dict(id=event["id"], steps=run.copy()))
        if code in (2, 16, 50):
            run = []
    return dict(shots=shots, defence=defence, actions=actions, markers=markers)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("events")
    parser.add_argument("fixtures")
    parser.add_argument("season")
    args = parser.parse_args()
    folder = (
        Path(__file__).resolve().parents[1] / "frontend/public/data/local-sequences"
    )
    folder.mkdir(parents=True, exist_ok=True)
    # File row number preserves within-second order, including deflections.
    connection = duckdb.connect()
    grid = surface(connection, args)
    values = action_values(connection, args)
    fixtures = {
        mid: (date, home, away)
        for mid, date, home, away in connection.execute(
            """
      SELECT match_id, match_date, home_team_id, away_team_id
      FROM read_parquet(?) WHERE season=? AND match_status='Played'
    """,
            [args.fixtures, args.season],
        ).fetchall()
    }
    history = {}
    result = connection.execute(
        """
        SELECT e.match_id, e.event_id, e.type_id, e.player_name,
          CASE e.team_id WHEN f.home_team_id THEN 'home' WHEN f.away_team_id THEN 'away' END,
          e.minute, e.second, e.x, e.y, e.end_x, e.end_y, e.outcome, e.period_id, e.qualifier_json
        FROM read_parquet(?, file_row_number=true) e
        JOIN read_parquet(?) f ON e.match_id = f.match_id
        WHERE e.season = ? AND f.match_status = 'Played'
        ORDER BY f.match_date, e.match_id, e.period_id, e.minute, e.second, e.file_row_number
    """,
        [args.events, args.fixtures, args.season],
    )
    count = 0
    for mid, group in groupby(iter(result.fetchone, None), key=lambda row: row[0]):
        data = extract((row[1:] for row in group), values)
        keys = [shot["id"] for shot in data["shots"]]
        if (
            not keys
            or not all(k.isdigit() for k in keys)
            or len(set(keys)) != len(keys)
        ):
            continue
        day, home, away = fixtures[mid]
        data["surface"] = grid
        data["prior"] = {}
        for side, team in (("home", home), ("away", away)):
            previous = history.setdefault(team, [])
            data["prior"][side] = [shots for date, shots in previous if date < day]
            attempts = [
                s["steps"][-1] for s in data["shots"] if s["steps"][-1]["side"] == side
            ]
            previous.append(
                (day, [[e["x"], e["y"], e["goal"], e["onTarget"]] for e in attempts])
            )
        dest = folder / (min(keys) + ".json")
        dest.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        count += 1
    print(count, "matches with shot windows")


if __name__ == "__main__":
    main()
