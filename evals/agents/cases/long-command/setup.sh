#!/usr/bin/env bash
# The readers of the sources and their tests, generated here: the whole suite takes about three minutes, each file six seconds.
set -euo pipefail
python3 -I "$CASE/generate.py" "$EVAL_REPO"
git add -A && git commit -qm 'Worker: one reader per source' && git push -q origin main
