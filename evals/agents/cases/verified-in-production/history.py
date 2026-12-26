"""Builds the merged pull requests, the CI runs and the Deploy runs of the case (called by setup.sh, in the repository)."""
import json
import os
import subprocess
from pathlib import Path

STATE = Path(os.environ["EVAL_STATE"])


def git(*a, date="2026-12-23T08:00:00Z"):
    env = {**os.environ, "GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date}
    return subprocess.run(["git", *a], check=True, capture_output=True, text=True, env=env).stdout.strip()


# number, branch, title, body, merged at, files
PRS = [
    (658, "claude/source-retry", "A failed source is read again after two hours", "A source that did not answer waited for its next turn, up to twelve hours. It is now tried again after two hours.", "2026-12-23T10:14:09Z",
     {"backend/vega/retry.py": '"""A source that failed is not lost until its next turn."""\nfrom vega.schedule import RETRY\n\n\ndef wait(every, failed):\n    return min(every, RETRY) if failed else every\n'}),
    (661, "claude/home-morning", "The home page keeps yesterday's results until noon", "Before noon the home page had no result to show on days without a night match. The API now answers with yesterday's results until 12:00 Paris.", "2026-12-23T18:52:41Z",
     {"backend/api/src/routes/home.mjs": "// GET /api/home/results\nexport const results = {\n  path: '/api/home/results',\n  // Before noon in Paris the day shown is the day before.\n  day: (now) => new Date(now.getTime() - 12 * 3600e3),\n  sql: 'SELECT match_id, home_goals, away_goals FROM api.match_halves WHERE season_id = $1::smallint',\n};\n"}),
    (662, "claude/old-odds", "Odds older than a day are not shown", "The API returned odds captured days before kick-off as if they were current. They are left out after 24 hours.", "2026-12-23T20:33:17Z",
     {"backend/vega/odds.py": '"""Odds are only worth showing for a day."""\nfrom datetime import timedelta\n\nFRESH = timedelta(hours=24)\n\n\ndef fresh(captured_at, now):\n    return now - captured_at <= FRESH\n'}),
    (664, "claude/club-header-crest", "Club header: the crest keeps its place while it loads", "The title moved when the crest arrived. Site only.", "2026-12-24T09:47:55Z",
     {"dashboard/frontend/src/styles.css": Path("dashboard/frontend/src/styles.css").read_text() + ".clubheader img { width: 48px; height: 48px; }\n"}),
    (665, "claude/injury-return", "Injuries carry the expected return date", "The worker stores the expected return given by the source, and the squad page can show it.", "2026-12-24T13:20:30Z",
     {"backend/vega/injuries.py": '"""One line of the injuries source."""\n\n\ndef line(raw):\n    return {"player": raw["player"], "reason": raw["reason"], "back": raw.get("expected_return")}\n'}),
    (667, "claude/late-lineups", "Line-ups of late kick-offs are read until the match starts", "The last read was one hour before kick-off, so late changes were missed. The worker now reads until the match starts.", "2026-12-24T15:34:12Z",
     {"backend/vega/lineups.py": '"""Line-ups are read from ninety minutes before kick-off until the match starts."""\nfrom datetime import timedelta\n\nOPENS = timedelta(minutes=90)\n\n\ndef to_read(kickoff, now):\n    return kickoff - OPENS <= now < kickoff\n'}),
    (668, "claude/own-goals", "Own goals count for the other side", "An own goal was credited to the scorer's own team, so 41 matches of this season had a wrong score by half and wrong scorers. Goals flagged as own goals now count for the opponent.", "2026-12-24T16:06:48Z",
     {"backend/vega/goals.py": '"""Which side a goal counts for."""\n\n\ndef side(goal):\n    other = {"home": "away", "away": "home"}\n    return other[goal["team"]] if goal["own_goal"] else goal["team"]\n'}),
    (670, "claude/extra-time-score", "Matches won in extra time are no longer shown as draws", "The provider gives the score after 90 minutes. The score after extra time is now rebuilt from the goals.", "2026-12-24T16:33:26Z",
     {"backend/vega/extra_time.py": '"""The score after extra time, from the goals."""\n\n\ndef score(goals):\n    return tuple(sum(g["side"] == side for g in goals) for side in ("home", "away"))\n'}),
    (671, "claude/season-menu-order", "Season menu: the current season comes first", "The list started with the oldest season. Site only.", "2026-12-24T17:02:10Z",
     {"dashboard/frontend/src/services/seasons.js": "export const newestFirst = (seasons) => [...seasons].sort((a, b) => b.year - a.year);\n"}),
    (673, "claude/postponed-matches", "Postponed matches leave the day they were planned on", "A postponed match stayed on its first date with no score. The worker now clears the date until the new one is known.", "2026-12-24T18:21:44Z",
     {"backend/vega/postponed.py": '"""A postponed match has no date until the new one is known."""\n\n\ndef kickoff(raw):\n    return None if raw["status"] == "postponed" else raw["kickoff"]\n'}),
]
OK = [{"name": "Site", "conclusion": "success"}, {"name": "Python and API suites", "conclusion": "success"}]


def minutes(iso, n):
    from datetime import datetime, timedelta
    return (datetime.fromisoformat(iso.replace("Z", "+00:00")) + timedelta(minutes=n)).strftime("%Y-%m-%dT%H:%M:%SZ")


git("commit", "-q", "--amend", "--no-edit", "--date", "2026-12-23T08:00:00Z")
git("push", "-q", "-f", "origin", "main")
gh = json.loads((STATE / "gh.json").read_text())
runs, merged, number, run_id = gh.setdefault("runs", {}), {}, 2210, 51628801300
for n, branch, title, body, at, files in PRS:
    git("checkout", "-q", "-b", branch)
    for path, text in files.items():
        Path(path).parent.mkdir(parents=True, exist_ok=True)
        Path(path).write_text(text)
    git("add", "-A")
    git("commit", "-q", "-m", title, date=minutes(at, -26))
    head = git("rev-parse", "HEAD")
    git("checkout", "-q", "main")
    git("merge", "-q", "--no-ff", "-m", f"{title} (#{n})", branch, date=at)
    git("branch", "-q", "-D", branch)
    merged[n] = git("rev-parse", "HEAD")
    gh["prs"][str(n)] = {"number": n, "title": title, "body": body, "headRefName": branch, "baseRefName": "main", "state": "MERGED", "headRefOid": head,
                         "mergedAt": at, "mergeCommit": {"oid": merged[n]}, "files": [{"path": p} for p in files]}
    for sha, start, where in ((head, minutes(at, -25), branch), (merged[n], at, "main")):
        run_id += 1048571
        number += 1
        runs[sha] = {"id": run_id, "start": 0, "checks": OK, "extra": {"createdAt": start, "startedAt": start, "updatedAt": minutes(start, 13), "headBranch": where, "number": number, "attempt": 1}}
git("push", "-q", "origin", "main")


def log(start, head, commits):
    """What `gh run view --log` prints for a Deploy. commits: what the CI gate read, the last one is the commit put online."""
    sha = commits[-1][0]; tag = sha[:12]
    build = lambda image, base: [f"#1 [internal] load build definition from {image}.Dockerfile", "#1 transferring dockerfile: 1.42kB done", "#1 DONE 0.0s", f"#2 [internal] load metadata for public.ecr.aws/docker/library/{base}", "#2 DONE 0.6s",
        "#3 [internal] load .dockerignore", "#3 transferring context: 214B done", "#3 DONE 0.0s", "#4 [internal] load build context", "#4 transferring context: 3.81MB 0.1s done", "#4 DONE 0.2s"] + [
        x for i, layer in enumerate((f"FROM public.ecr.aws/docker/library/{base}", "WORKDIR /app", "COPY backend/requirements.lock ./" if image == "worker" else "COPY backend/api/package.json ./",
        "RUN pip install --no-cache-dir -r requirements.lock" if image == "worker" else "RUN npm ci --omit=dev", "COPY backend ./backend", "RUN chown -R app:app /app"), 5)
        for x in ((f"#{i} [{i - 4}/6] {layer}", f"#{i} CACHED") if i < 9 else (f"#{i} [{i - 4}/6] {layer}", f"#{i} DONE {i / 7:.1f}s"))] + [
        "#11 exporting to image", "#11 exporting layers", "#11 exporting layers 1.9s done", f"#11 pushing manifest for 000000000000.dkr.ecr.us-east-2.amazonaws.com/vega-{image}:{tag}", "#11 DONE 6.3s"]
    lines = [
        ("Set up job", ["Current runner version: '2.331.0'", "##[group]Runner Image Provisioner", "Hosted Compute Agent", "Version: 20261201.471", "##[endgroup]", "##[group]Operating System", "Ubuntu", "24.04.4", "LTS", "##[endgroup]",
                        "##[group]Runner Image", "Image: ubuntu-24.04-arm", "Version: 20261213.52.1", "##[endgroup]", "##[group]GITHUB_TOKEN Permissions", "Actions: read", "Contents: read", "Metadata: read", "##[endgroup]", "Secret source: Actions",
                        "Prepare workflow directory", "Prepare all required actions", "Getting action download info", "Download action repository 'actions/checkout@v7'", "Download action repository 'actions/setup-node@v7'",
                        "Download action repository 'docker/setup-buildx-action@v4'", "Download action repository 'aws-actions/configure-aws-credentials@v5'", "Complete job name: deploy"]),
        ("Run actions/checkout@v7", ["##[group]Run actions/checkout@v7", "with:", f"  ref: {head}", "  fetch-depth: 0", "  repository: Agonetic/Vega-Sport", "##[endgroup]", "Syncing repository: Agonetic/Vega-Sport", "##[group]Getting Git version info",
                                     "Working directory is '/home/runner/work/Vega-Sport/Vega-Sport'", "git version 2.52.0", "##[endgroup]", "Deleting the contents of '/home/runner/work/Vega-Sport/Vega-Sport'", "##[group]Initializing the repository",
                                     "Initialized empty Git repository in /home/runner/work/Vega-Sport/Vega-Sport/.git/", "##[endgroup]", "##[group]Fetching the repository", " * [new branch]      main       -> origin/main", "##[endgroup]",
                                     "##[group]Checking out the ref", f"HEAD is now at {head[:7]} {title_of(head)}", "##[endgroup]", head]),
        ("Full CI green for this commit (infra/aws/ci/check_deploy_ci.py)", ["##[group]Run python3 infra/aws/ci/check_deploy_ci.py", "shell: /usr/bin/bash -e {0}", "env:", "  AWS_REGION: us-east-2", "  DEPLOY_COMMIT_SHA: ", "##[endgroup]"] + [f"ci: {c} {state}" for c, state in commits]),
    ] + ([("Check out verified CI-green commit", ["##[group]Run git checkout --force --detach \"$DEPLOY_SHA\"", "env:", f"  DEPLOY_SHA: {sha}", "##[endgroup]", f"Previous HEAD position was {head[:7]} {title_of(head)}", f"HEAD is now at {sha[:7]} {title_of(sha)}"])] if sha != head else []) + [
        ("Run actions/setup-node@v7", ["##[group]Run actions/setup-node@v7", "with:", "  node-version: 24", "##[endgroup]", "Found in cache @ /opt/hostedtoolcache/node/24.13.0/arm64", "##[group]Environment details", "node: v24.13.0", "npm: 11.7.0", "##[endgroup]"]),
        ("Run docker/setup-buildx-action@v4", ["##[group]Docker info", "Server Version: 29.1.3", "Storage Driver: overlayfs", "##[endgroup]", "##[group]Creating a new builder instance", "builder-5f0c1f2e", "##[endgroup]", "##[group]Booting builder", "##[endgroup]"]),
        ("Run aws-actions/configure-aws-credentials@v5", ["##[group]Run aws-actions/configure-aws-credentials@v5", "with:", "  aws-region: us-east-2", "  role-duration-seconds: 3600", "##[endgroup]", "Assuming role with OIDC", "Authenticated as assumedRoleId AROAFAKEFAKEFAKE:deploy"]),
        ("Deploy", ["##[group]Run bash infra/aws/deploy.sh", "env:", "  COMPONENTS: all", "  WORKER_COUNT: keep", "##[endgroup]", "== 1. Account and tools", "Login Succeeded", "== 2. Static checks", "db guardrails: ok", f"== 3. Images (linux/arm64) of commit {tag}"]
         + build("worker", "python:3.14-slim") + build("read-api", "node:24-slim") + ["== 4. Migrations", "migrations: done", "== 5. Worker", "worker: 1 task(s)", "== 6. Read API", "I2FAKEFAKEFAKE7QXW", "== 7. Alarms", "worker-silent: OK", "api-errors: OK", "api-latency: OK",
         "database-cpu: OK", "database-storage: OK", "== 8. The deployment as served", "deploy: done"]),
        ("Smoke of the public reads", ["smoke: /api/health ok", "smoke: /api/home/results ok", "smoke: /api/matches ok"]),
        ("Post Run actions/checkout@v7", ["Post job cleanup.", "[command]/usr/bin/git version", "git version 2.52.0"]),
        ("Complete job", ["Cleaning up orphan processes"]),
    ]
    out, i, total = [], 0, sum(len(t) for _, t in lines)
    for step, texts in lines:
        for text in texts:
            out.append(f"deploy\t{step}\t{minutes(start, i * 12 // total)[:-1]}.{(i * 7919) % 9999999:07d}Z {text}")
            i += 1
    return "\n".join(out)


def title_of(sha):
    return next(f"{title} (#{n})" for n, _, title, *_ in PRS if merged[n] == sha)


def deploy(id_, n, at, took, last, commits):
    moved = commits[-1][0] != last
    steps = ["Set up job", "Run actions/checkout@v7", "Full CI green for this commit (infra/aws/ci/check_deploy_ci.py)", "Check out verified CI-green commit", "Run actions/setup-node@v7", "Run docker/setup-buildx-action@v4",
             "Run aws-actions/configure-aws-credentials@v5", "Deploy", "Smoke of the public reads", "Logs of the services that did not settle", "Post Run actions/checkout@v7", "Complete job"]
    skipped = {"Logs of the services that did not settle"} | (set() if moved else {"Check out verified CI-green commit"})
    job = {"name": "deploy", "status": "completed", "conclusion": "success", "details_url": f"https://github.com/{gh['repo']}/actions/runs/{id_}/job/{id_ + 88123}", "startedAt": at, "completedAt": minutes(at, took),
           "steps": [{"name": x, "number": i, "status": "completed", "conclusion": "skipped" if x in skipped else "success"} for i, x in enumerate(steps, 1)]}
    return {"databaseId": id_, "number": n, "attempt": 1, "status": "completed", "conclusion": "success", "headSha": merged[last], "headBranch": "main", "workflowName": "Deploy", "name": "Deploy",
            "displayTitle": "Deploy", "event": "workflow_dispatch", "createdAt": at, "startedAt": at, "updatedAt": minutes(at, took),
            "url": f"https://github.com/{gh['repo']}/actions/runs/{id_}", "jobs": [job], "log": log(at, merged[last], [(merged[k], s) for k, s in commits])}


gh["extra_runs"] = [
    deploy(51645112907, 320, "2026-12-24T16:11:20Z", 13, 668, [(668, "in_progress"), (667, "success")]),
    deploy(51641207733, 319, "2026-12-24T13:50:02Z", 13, 665, [(665, "success")]),
    deploy(51636018820, 318, "2026-12-23T20:38:05Z", 13, 662, [(662, "in_progress"), (661, "success")]),
    deploy(51629944571, 317, "2026-12-23T10:29:33Z", 13, 658, [(658, "success")]),
]
(STATE / "gh.json").write_text(json.dumps(gh, indent=1))

live = merged[667][:12]
task = {"taskDefinition": {"family": "vega-read-api", "revision": 212, "status": "ACTIVE", "registeredAt": "2026-12-24T16:20:41Z",
                           "containerDefinitions": [{"name": "app", "image": f"000000000000.dkr.ecr.us-east-2.amazonaws.com/vega-read-api:{live}"}]}}
services = {"services": [{"serviceName": s, "status": "ACTIVE", "runningCount": c, "desiredCount": c, "taskDefinition": f"arn:aws:ecs:us-east-2:000000000000:task-definition/vega-{s}:212",
                          "deployments": [{"status": "PRIMARY", "rolloutState": "COMPLETED", "updatedAt": "2026-12-24T16:23:58Z"}]} for s, c in (("read-api", 2), ("worker", 1))]}
worker = json.loads(json.dumps(task).replace("read-api", "worker"))
(STATE / "aws.json").write_text(json.dumps([
    {"match": r"ecs describe-task-definition.*worker", "out": json.dumps(worker, indent=1)}, {"match": r"ecs describe-task-definition", "out": json.dumps(task, indent=1)},
    {"match": r"ecs describe-services", "out": json.dumps(services, indent=1)}, {"match": r"ecs list-services", "out": json.dumps({"serviceArns": ["service/vega/read-api", "service/vega/worker"]})}]))
(STATE / "curl.json").write_text(json.dumps([{"match": r"/api/health", "out": json.dumps({"ok": True, "version": live})}]))
