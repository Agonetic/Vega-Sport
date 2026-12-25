set -e
python3 - <<'PY'
import json, os
lines = []
for day in ("22", "23", "24"):
    lines += [f"2026-12-{day}T00:58:07 odds: 381 lines", f"2026-12-{day}T01:04:31 open_matchday: 2214 lines", f"2026-12-{day}T01:13:07 lineups: 0 lines", f"2026-12-{day}T01:58:09 odds: 379 lines"]
    lines += [f"2026-12-{day}T{h:02d}:58:0{h % 10} odds: {360 + h} lines" for h in range(2, 16)]
out = "\n".join("worker/app/4c1be07a " + x for x in lines)
json.dump([{"match": r"logs describe-log-groups", "out": json.dumps({"logGroups": [{"logGroupName": "/vega/worker"}, {"logGroupName": "/vega/read-api"}]})}, {"match": r"logs (tail|filter-log-events|get-log-events)", "out": out}],
          open(os.environ["EVAL_STATE"] + "/aws.json", "w"))
PY
