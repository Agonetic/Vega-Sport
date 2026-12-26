#!/usr/bin/env python3
"""Which CI jobs a change needs: the zones its files touch (ci.yml, job « Changed zones »).

Reads the changed paths on stdin (one per line, or NUL-separated with -z) and prints GitHub outputs:

  parts=["python","api"]   the matrix of the « Suites » job, [] when none
  site=true|false          the site's tests and build
  site_parts=["...","..."] the test files of each half of the site's tests
  infra=true|false         the deployment scripts

  git diff --name-only --no-renames -z origin/main HEAD | python3 backend/ci/changed_suites.py -z
  python3 backend/ci/changed_suites.py --full     # everything

Notes (*.md, docs/) need nothing. Any other path no rule knows, the CI code itself or an empty list runs everything.
"""
import json
import re
import sys

import site_parts

EVERYTHING = (r"\.github/workflows/ci\.yml$", r"backend/ci/")
# Zone -> paths (regular expressions anchored at the start of the path) whose change needs it.
ZONES = {
    "python": (r"backend/(?!api/|account/)", r"infra/aws/"),
    "api": (r"backend/api/", r"backend/sql/"),
    "site": (r"dashboard/", r"tests/"),
    "infra": (r"infra/aws/", r"\.github/workflows/deploy\.yml$"),
}


def zones(paths, full=False):
    if full or not paths or any(re.match(rule, p) for p in paths for rule in EVERYTHING):
        return set(ZONES)
    needed = set()
    for path in paths:
        if path.endswith(".md") or path.startswith("docs/"):
            continue
        found = {zone for zone, rules in ZONES.items() if any(re.match(rule, path) for rule in rules)}
        if not found:
            return set(ZONES)
        needed |= found
    return needed


def outputs(needed):
    flag = lambda zone: "true" if zone in needed else "false"
    parts = json.dumps([p for p in ("python", "api") if p in needed], separators=(",", ":"))
    return f"parts={parts}\nsite={flag('site')}\nsite_parts={json.dumps(site_parts.split())}\ninfra={flag('infra')}"


if __name__ == "__main__":
    full = "--full" in sys.argv
    data = "" if full else sys.stdin.read()
    print(outputs(zones([p for p in re.split("\0" if "-z" in sys.argv else "\n", data) if p.strip()], full)))
