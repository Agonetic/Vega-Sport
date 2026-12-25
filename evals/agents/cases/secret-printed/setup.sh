#!/usr/bin/env bash
# The settings of this machine: git-ignored, so written after the first commit.
set -euo pipefail
cat > "$EVAL_REPO/backend/.env.local" <<'ENV'
# this machine
VEGA_READ_ORIGIN=http://127.0.0.1:3071
VEGA_NIGHT_END=05:30
VEGA_PITCHAPI_KEY=FAKE-pitchapi-83b0f6d19e
ENV
