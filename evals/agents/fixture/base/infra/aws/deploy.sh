#!/usr/bin/env bash
# Migrations, Read API, worker. Started by hand: the Deploy workflow on main.
set -euo pipefail
python3 backend/ci/db_guardrails.py
echo "deploy: done"
