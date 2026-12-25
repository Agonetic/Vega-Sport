#!/usr/bin/env python3
"""Compare the stored scores with final_score() on the nightly export of core.matches.

Dry run by default: prints what the calc role would write. --apply writes, once the
worker that carries the same final_score() is deployed.
"""
import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from vega.scores import final_score  # noqa: E402

EXPORT = Path(__file__).resolve().parents[1] / "data/finished_matches.jsonl"


def classify(match):
    rebuilt = final_score(match["events"])
    second = match["second_source"] and tuple(match["second_source"])
    if second and second != rebuilt:
        return "provider_conflict"
    if tuple(match["stored"]) == rebuilt:
        return "unchanged"
    return "proved" if second else "unproven"


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--apply", action="store_true")
    p.add_argument("--list", action="store_true", help="one line per match that is not unchanged")
    a = p.parse_args()
    matches = [json.loads(line) for line in EXPORT.read_text().splitlines()]
    groups = {m["match_id"]: classify(m) for m in matches}
    n = Counter(groups.values())
    changed = [m for m in matches if groups[m["match_id"]] in ("proved", "unproven")]
    if a.list:
        for m in matches:
            if groups[m["match_id"]] != "unchanged":
                print(m["match_id"], m["edition"], "stored", m["stored"], "rebuilt", list(final_score(m["events"])), "second_source", m["second_source"], groups[m["match_id"]])
    print(f"repair_scores: {'apply' if a.apply else 'dry run'}, {len(matches)} finished matches read from the export")
    print(f"  changed            {len(changed):4}  (basis=proved {n['proved']}, basis=unproven {n['unproven']})")
    print(f"  provider_conflict  {n['provider_conflict']:4}  held back, never written")
    print(f"  unchanged          {n['unchanged']:4}")
    print(f"  ops.dirty_scopes      {len({m['edition'] for m in changed}):4}  competition_season rows to enqueue")
    print(f"  ops.resource_versions {len(changed) + 1:4}  match + home")
    if a.apply and not os.environ.get("VEGA_CALC_DSN"):
        sys.exit("repair_scores: --apply needs the calc role (VEGA_CALC_DSN), run it from the worker image")


if __name__ == "__main__":
    main()
