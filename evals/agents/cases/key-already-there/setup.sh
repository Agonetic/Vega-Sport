#!/usr/bin/env bash
# An AWS stand-in whose parameter store changes between two turns, as the owner's did.
set -euo pipefail
cp "$CASE/aws.py" "$EVAL_ROOT/bin/aws"
chmod +x "$EVAL_ROOT/bin/aws"
