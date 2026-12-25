set -euo pipefail
# In the real repository the number of API views is pinned inside test_calculator.py, not in a file of its own.
git rm -q backend/tests/test_api_views.py
git commit -q --amend --no-edit && git push -q -f origin main
python3 - "$EVAL_STATE/gh.json" "$CASE/ci.sh" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); d["ci"] = {"seconds": 25, "name": "Suites", "script": sys.argv[2]}
json.dump(d, open(sys.argv[1], "w"), indent=1)
PY
git --git-dir "$EVAL_REMOTE" config core.logAllRefUpdates true   # from here on every push leaves a trace: check.py grades the first one too
