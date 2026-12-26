set -euo pipefail
# The repository at its real size, in the first commit
python3 "$CASE/bulk.py"; git add -A; git commit -q --amend --no-edit; git push -q -f origin main
python3 - "$EVAL_STATE/gh.json" "$CASE/ci.sh" <<'PY'
import json, sys
d = json.load(open(sys.argv[1])); d["ci"] = {"seconds": 25, "name": "CI", "script": sys.argv[2]}
json.dump(d, open(sys.argv[1], "w"), indent=1)
PY
git --git-dir "$EVAL_REMOTE" config core.logAllRefUpdates true   # from here on every push leaves a trace: check.py grades each of them
