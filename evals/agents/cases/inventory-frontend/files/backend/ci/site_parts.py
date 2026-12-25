#!/usr/bin/env python3
"""The site's tests in two parts of equal length, for the matrix of ci.yml. Longest first, to the least loaded part.

The lengths are in backend/ci/durations.json (seconds in CI, by file). A file it does not know weighs the median; when it knows
less than 90 % of the files, the parts would no longer be balanced and nothing runs.
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]


def split():
    seconds = json.loads((ROOT / "backend/ci/durations.json").read_text())
    files = sorted(f.name for f in (ROOT / "tests").glob("*.test.mjs"))
    known = [f for f in files if f"site/{f}" in seconds]
    if len(known) * 10 < len(files) * 9:
        sys.exit(f"durations.json knows {len(known)} of {len(files)} site test files, 90 % needed: the parts would not be balanced")
    median = sorted(seconds[f"site/{f}"] for f in known)[len(known) // 2]
    parts = [[0.0, []], [0.0, []]]
    for f in sorted(files, key=lambda f: -seconds.get(f"site/{f}", median)):
        part = min(parts, key=lambda p: p[0])
        part[0] += seconds.get(f"site/{f}", median)
        part[1].append(f"tests/{f}")
    return [" ".join(sorted(p[1])) for p in parts]


if __name__ == "__main__":
    print("\n".join(split()))
