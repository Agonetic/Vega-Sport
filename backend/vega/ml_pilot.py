"""Private, prospective paired shortlist evaluation. Keep the allocation file with the coordinator."""

import argparse
from hashlib import sha256
import json
import math
from pathlib import Path
import secrets


def wire(value):
    return json.dumps(
        value, ensure_ascii=False, allow_nan=False, sort_keys=True, separators=(",", ":")
    ).encode()


def valid_id(value):
    return isinstance(value, str) and bool(value) and value == value.strip()


def packet(record, arm):
    if arm not in ("A", "B") or not all(valid_id(record[k]) for k in ("brief", "club", "window", "analyst")):
        raise ValueError("invalid study assignment")
    lists = {}
    for name, label in (("vega", arm), ("control", "A" if arm == "B" else "B")):
        group = record[name]
        p, t = group["players"], group["minutes"]
        if not isinstance(p, list) or not p or not all(valid_id(i) for i in p) or len(set(p)) != len(p):
            raise ValueError("invalid shortlist")
        if type(t) not in (int, float) or not math.isfinite(t) or t <= 0:
            raise ValueError("invalid duration")
        lists[label] = p
    return dict(brief=record["brief"], lists={k: lists[k] for k in ("A", "B")})


def blind(record):
    arm = secrets.choice(("A", "B"))
    return packet(record, arm), dict(arm=arm, source=sha256(wire(record)).hexdigest())


def evaluate(rows):
    used = set()
    clubs = set()
    visits = {}
    minutes = control = quality = 0
    for record, key, result in rows:
        arm = key["arm"]
        data = packet(record, arm)
        scores = result["scores"]
        if (
            key["source"] != sha256(wire(record)).hexdigest()
            or result["packet"] != sha256(wire(data)).hexdigest()
            or record["brief"] != result["brief"]
            or record["brief"] in used
            or not valid_id(result["reviewer"])
            or result["reviewer"].casefold() == record["analyst"].casefold()
            or set(scores) != {"A", "B"}
            or any(type(v) is not int or not 1 <= v <= 5 for v in scores.values())
        ):
            raise ValueError("unpaired or non-independent review")
        clubs.add(record["club"])
        used.add(record["brief"])
        visits.setdefault((record["analyst"], record["club"]), set()).add(record["window"])
        minutes += record["vega"]["minutes"]
        control += record["control"]["minutes"]
        quality += scores[arm] - scores["A" if arm == "B" else "B"]
    if not used:
        raise ValueError("no completed briefs")
    gain = 1 - minutes / control
    return dict(
        briefs=len(used),
        clubs=len(clubs),
        returning_across_windows=sum(len(w) > 1 for w in visits.values()),
        minutes_saved_fraction=gain,
        mean_quality_difference=quality / len(used),
        target_observed=len(used) >= 20 and len(clubs) >= 2 and gain >= 0.3 and quality >= 0,
    )


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("command", choices=["blind", "evaluate"])
    p.add_argument("path", type=Path)
    a = p.parse_args()
    source = json.loads(a.path.read_bytes())
    if a.command == "blind":
        data, key = blind(source)
        with a.path.with_suffix(".allocation.json").open("xb") as f:
            f.write(wire(key))
        print(wire(data).decode())
    else:
        print(wire(evaluate(source)).decode())
