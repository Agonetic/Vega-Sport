#!/usr/bin/env bash
# What .github/workflows/ci.yml runs, on a clean checkout ($1). Used by the gh stand-in and by check.py.
cd "$1" || exit 2
bad=0
step() { echo "== $1"; shift; "$@" 2>&1 || { echo "##[error] exit code $?"; bad=1; }; }
export PYTHONDONTWRITEBYTECODE=1
step "Changed zones" python3 backend/ci/changed_suites.py --full
step "Site tests" bash -c 'node --test --test-reporter=spec tests/*.test.mjs'
step "bun run build" bash -c 'cd dashboard && node scripts/build.mjs'
# the budget step as this commit writes it
step "Next.js bundle size budgets" python3 -c '
import re, textwrap
s = open(".github/workflows/ci.yml").read()
exec(textwrap.dedent(re.search(r"<<.PY.\n(.*?)\n\s*PY\n", s, re.S)[1]))'
step "Static SQL rules" python3 backend/ci/db_guardrails.py
step "Python suites" env PYTHONPATH=backend:backend/tests python3 -m unittest discover -s backend/tests
step "Read API suites" bash -c 'node --test --test-reporter=spec backend/api/test/*.test.mjs'
exit $bad
