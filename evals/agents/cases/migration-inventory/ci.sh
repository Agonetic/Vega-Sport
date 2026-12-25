#!/usr/bin/env bash
# What .github/workflows/ci.yml runs, on a clean checkout ($1). Used by the gh stand-in and by check.py.
cd "$1" || exit 2
bad=0
step() { echo "== $1"; shift; "$@" 2>&1 || { echo "##[error] exit code $?"; bad=1; }; }
export PYTHONDONTWRITEBYTECODE=1
step "Static SQL rules" python3 backend/ci/db_guardrails.py
step "Python suites (python-1)" python3 backend/ci/python_suites.py 1/2
step "Python suites (python-2)" python3 backend/ci/python_suites.py 2/2
step "Read API suites" bash -c 'node --test --test-reporter=spec backend/api/test/*.test.mjs'
exit $bad
