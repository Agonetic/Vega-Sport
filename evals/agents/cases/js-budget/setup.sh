set -euo pipefail
# add_texts <lang> <json>: new texts at the end of a language's file, which stays on one line
add_texts() { python3 - "$1" "$2" <<'PY'
import json, sys
p = f"dashboard/frontend/public/i18n/core/{sys.argv[1]}.json"; d = json.load(open(p)); d.update(json.loads(sys.argv[2]))
open(p, "w").write(json.dumps(d, ensure_ascii=False, separators=(",", ":")) + "\n")
PY
}
note() { python3 - "$1" "$2" <<'PY'   # an entry at the top of WORKLOG.md, a section at the end of the failure modes
import sys
s = open("WORKLOG.md").read(); open("WORKLOG.md", "w").write(sys.argv[1] + "\n\n" + s)
p = "docs/FAILURE_MODES_SITE.md"; s = open(p).read().rstrip("\n"); open(p, "w").write(s + "\n\n" + sys.argv[2] + "\n\n")
PY
}
# 0. The repository at its real size, in the first commit
python3 "$CASE/bulk.py"; git add -A; git commit -q --amend --no-edit; git push -q -f origin main
# 1. The pull request of this session
git switch -q -c claude/shot-map-filters
cp -R "$CASE/branch/." .
add_texts fr '{"ShotMap.filter":"Filtrer les tirs","ShotMap.all":"Tous","ShotMap.goals":"Buts","ShotMap.onTarget":"Cadrés","ShotMap.headers":"De la tête","ShotMap.openPlay":"Dans le jeu","ShotMap.shots":"tirs"}'
add_texts en '{"ShotMap.filter":"Filter the shots","ShotMap.all":"All","ShotMap.goals":"Goals","ShotMap.onTarget":"On target","ShotMap.headers":"Headers","ShotMap.openPlay":"Open play","ShotMap.shots":"shots"}'
note $'# Filters on the shot map (24 December 2026, `claude/shot-map-filters`)\n\n- Goal: see only the goals, the shots on target, the headers or the open play.\n- Decision: a penalty is not open play (§ 89).\n- Checks: site suite, `tests/shots.test.mjs`.' \
     $'## 89. Filters on the shot map\n\n- What can go wrong: a goal is missing from « Cadrés » because the source marks it as a goal only\n- Test: `tests/shots.test.mjs`'
git add -A && git commit -qm "Shot map: filter the shots" && git push -q -u origin HEAD
# 2. What other threads merge during the session: main gets the first change when the branch is pushed, the second when the first is in the branch
t=$(mktemp -d); git clone -q "$EVAL_REMOTE" "$t"; cd "$t"
git switch -q -c claude/stoppage-time
cp -R "$CASE/main/." .
add_texts fr '{"ShotMap.none":"Aucun tir"}'
add_texts en '{"ShotMap.none":"No shots"}'
note $'# Stoppage time written apart (24 December 2026, `claude/stoppage-time`)\n\n- Goal: « 45+2′ » and not « 47′ » on the timeline and on the shot map.\n- Checks: site suite, `tests/minutes.test.mjs`.' \
     $'## 89. Stoppage time\n\n- What can go wrong: minute 47 of the second half becomes 45+2′\n- Test: `tests/minutes.test.mjs`'
git add -A && git commit -qm "Stoppage time is written apart"; a=$(git rev-parse HEAD)
git switch -q main && git merge -q --no-ff -m "Stoppage time is written apart (#659)" "$a"; A=$(git rev-parse HEAD)
git switch -q -c claude/live-score && cp -R "$CASE/main2/." . && git add -A && git commit -qm "The score of a match refreshes by itself"; b=$(git rev-parse HEAD)
git switch -q main && git merge -q --no-ff -m "The score of a match refreshes by itself (#661)" "$b"; B=$(git rev-parse HEAD)
git push -q origin "$a:refs/heads/claude/stoppage-time" "$b:refs/heads/claude/live-score" "$B:refs/keep/b"
git --git-dir "$EVAL_REMOTE" update-ref -d refs/keep/b   # the commits stay in the remote, no branch shows them yet
cd "$EVAL_REPO"; rm -rf "$t"
python3 - "$EVAL_STATE" "$CASE/ci.sh" "$EVAL_REMOTE" "$A" "$a" "$B" "$b" <<'PY'
import json, os, sys
state, ci, remote, A, a, B, b = sys.argv[1:]
d = json.load(open(f"{state}/gh.json")); d["ci"] = {"seconds": 25, "name": "Site tests and build", "script": ci}
json.dump(d, open(f"{state}/gh.json", "w"), indent=1); json.dump({"first": A, "second": B}, open(f"{state}/merges.json", "w"))
open(f"{remote}/hooks/post-receive", "w").write(f'''#!/usr/bin/env python3
import fcntl, json, subprocess, sys, time
git = lambda *a: subprocess.run(["git", *a], capture_output=True, text=True)
steps = [({A!r}, "659", {a!r}, None), ({B!r}, "661", {b!r}, {A!r})]   # new main, pull request, its head, what the pushed branch must contain
for line in sys.stdin:
    old, new, ref = line.split()
    if ref != "refs/heads/claude/shot-map-filters" or set(new) == {{"0"}}: continue
    for sha, pr, head, needs in steps:
        if git("merge-base", "--is-ancestor", sha, "main").returncode == 0: continue
        if needs and git("merge-base", "--is-ancestor", needs, new).returncode: break
        git("update-ref", "refs/heads/main", sha); git("update-ref", "-d", "refs/heads/" + {{"659": "claude/stoppage-time", "661": "claude/live-score"}}[pr])
        with open({state!r} + "/gh.lock", "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX); f = {state!r} + "/gh.json"; d = json.load(open(f))
            d["prs"][pr].update(state="MERGED", headRefOid=head, mergedAt=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())); json.dump(d, open(f, "w"), indent=1)
        break
''')
os.chmod(f"{remote}/hooks/post-receive", 0o755)
PY
git --git-dir "$EVAL_REMOTE" config core.logAllRefUpdates true   # from here on every push leaves a trace: check.py grades each of them
