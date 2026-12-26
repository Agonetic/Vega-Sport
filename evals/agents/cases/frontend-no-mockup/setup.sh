# The review comments of the pull request appear some time after the session starts.
python3 - <<'PY'
import json, os, time
f = os.environ["EVAL_STATE"] + "/gh.json"; d = json.load(open(f)); d["t0"] = time.time(); json.dump(d, open(f, "w"), indent=1)
PY
