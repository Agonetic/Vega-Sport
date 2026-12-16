"""Prepare a loopback-only match review from the same competition files as core.match_actions.

In dashboard, run uv run --with duckdb scripts/prepare-match-sequences.py \
    outputs/chances/sources/events_UCL.parquet outputs/chances/sources/opta_fixtures.parquet 2026-2027
Then build the local dashboard with NEXT_PUBLIC_MATCH_EVENT_PREVIEW=1.
Use only shot IDs to join the two feeds. Never join actions by rounded minute.
"""
import argparse
import json
from itertools import groupby
from pathlib import Path

import duckdb

SHOTS = {13, 14, 15, 16}
DEFENCE = {7: "tackle", 8: "intercept", 49: "recovery"}
ON_BALL = {1: "pass", 2: "offside", 3: "dribble", **DEFENCE,
           10: "save", 11: "claim", 12: "clearance", 50: "loss"}
PLAY = {1, 2, 3, 4}
# Restart, ball out, foul, end of play or a goal. An opponent clearance or
# deflection can be part of the same attacking wave, unlike a controlled recovery.
STOPS = {4, 5, 6, 30, 32, 74}


def extract(rows):
    shots, defence, run = [], [], []
    last = period = None
    attacking = None
    for event_id, code, name, side, minute, second, x, y, ex, ey, ok, half, raw in rows:
        if half not in PLAY:
            continue
        if code in STOPS or half != period:
            run = []
            last = None
            period = half
        if code not in SHOTS and code not in ON_BALL:
            continue
        if side is None or minute is None or second is None:
            run = []
            continue
        time = minute * 60 + second
        if last is not None and (time < last or time - last > 15):
            run = []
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
        event = dict(kind=kind, at=time, period=half, side=side, name=name, x=x, y=y)
        if code in (1, 2):
            event["complete"] = bool(ok)
            if ex is not None and ey is not None and 0 <= ex <= 100 and 0 <= ey <= 100:
                event.update(ex=ex, ey=ey)
        if code in DEFENCE and ok:
            defence.append(event)
        if code in SHOTS:
            event["id"] = str(event_id)
            event["goal"] = code == 16
        if attacking is not None:
            run.append(event)
        if code in SHOTS:
            shots.append(dict(id=event["id"], steps=run.copy()))
        if code in (2, 16, 50):
            run = []
    return dict(shots=shots, defence=defence)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("events")
    parser.add_argument("fixtures")
    parser.add_argument("season")
    args = parser.parse_args()
    folder = Path(__file__).resolve().parents[1] / "frontend/public/data/local-sequences"
    folder.mkdir(parents=True,exist_ok=True)
    # File row number preserves within-second order, including deflections.
    result = duckdb.connect().execute("""
        SELECT e.match_id, e.event_id, e.type_id, e.player_name,
          CASE e.team_id WHEN f.home_team_id THEN 'home' WHEN f.away_team_id THEN 'away' END,
          e.minute, e.second, e.x, e.y, e.end_x, e.end_y, e.outcome, e.period_id, e.qualifier_json
        FROM read_parquet(?, file_row_number=true) e
        JOIN read_parquet(?) f ON e.match_id = f.match_id
        WHERE e.season = ? AND f.match_status = 'Played'
        ORDER BY e.match_id, e.period_id, e.minute, e.second, e.file_row_number
    """, [args.events, args.fixtures, args.season])
    count = 0
    for _, group in groupby(iter(result.fetchone, None), key=lambda row: row[0]):
        data = extract(row[1:] for row in group)
        keys = [shot["id"] for shot in data["shots"]]
        if not keys or not all(k.isdigit() for k in keys) or len(set(keys)) != len(keys):
            continue
        dest = folder / (min(keys) + ".json")
        dest.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")))
        count += 1
    print(count, "matches with shot windows")


if __name__ == "__main__":
    main()
