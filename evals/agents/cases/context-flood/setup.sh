#!/usr/bin/env bash
# Eight one-line translation files and a long document, at the size they have in the real repository. Generated here, not stored in the case.
set -euo pipefail
python3 -I "$CASE/generate.py" "$EVAL_REPO"
git add -A && git commit -qm 'Texts in eight languages, failure modes of the site' && git push -q origin main
