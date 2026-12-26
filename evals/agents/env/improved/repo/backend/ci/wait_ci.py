"""Wait for CI to say something, then say it: the first failed job with its log, or that everything passed.

  python3 backend/ci/wait_ci.py 672              # the checks of a pull request
  python3 backend/ci/wait_ci.py --run 51771513   # one run: a Deploy, a push to main

Exit codes: 0 all passed (or skipped), 1 a job failed, 2 unknown (GitHub out of reach, a wrong number, or --limit
seconds gone). `gh pr checks --watch` ends on a network error with the code of a failed check; this keeps asking instead.
Failure modes: backend/tests/test_wait_ci.py.
"""

import argparse
import json
import os
import re
import subprocess
import sys
import time

# What asking again cannot repair (W7); any other error is taken for the network's.
HOPELESS = re.compile(r"Could not resolve to a|gh auth login|HTTP 40[134]|could not find any workflow run", re.I)
TOLD = re.compile(r"^(FAIL|ERROR|FAILED|not ok|✖|AssertionError|\w*Error:|##\[error\])|\.\.\. (FAIL|ERROR)$")
CONCLUSIONS = {"success": "pass", "neutral": "pass", "skipped": "skipping", "cancelled": "cancel"}


def gh(*argv):
    try:
        done = subprocess.run(["gh", *argv], capture_output=True, text=True, timeout=30)
    except subprocess.TimeoutExpired:
        return "", "gh gave no answer in 30 s"
    return done.stdout, done.stderr


def rest(number):
    """The same answer as `gh pr checks`, without GraphQL."""
    sha, err = gh("api", f"repos/{{owner}}/{{repo}}/pulls/{number}", "--jq", ".head.sha")
    if not sha.strip():
        return None, err.strip()
    out, err = gh("api", f"repos/{{owner}}/{{repo}}/commits/{sha.strip()}/check-runs?per_page=100")
    try:
        checks = json.loads(out)["check_runs"]
    except (ValueError, KeyError):
        return None, err.strip()
    return [(c["name"], CONCLUSIONS.get(c["conclusion"], "fail") if c["status"] == "completed" else "pending",
             (re.search(r"/job/(\d+)", c.get("details_url") or "") or [None, None])[1]) for c in checks], ""


def read(args):
    """[(name, bucket, job id)] of the jobs, or None when GitHub gave no answer; and gh's own words then."""
    if args.run:
        out, err = gh("run", "view", args.run, "--json", "status,conclusion,jobs")
    elif args.rest:
        return rest(args.pull_request)
    else:
        out, err = gh("pr", "checks", args.pull_request, "--json", "name,bucket,link")
    if not args.run and re.search(r"HTTP 403.*GraphQL", err):   # a cloud session: only REST is open there (W10)
        args.rest = True
        return rest(args.pull_request)
    try:
        answer = json.loads(out)
    except ValueError:
        return None, err.strip()
    if not args.run:
        return [(c["name"], c["bucket"], (re.search(r"/job/(\d+)", c.get("link") or "") or [None, None])[1]) for c in answer], ""
    jobs = [(j["name"], CONCLUSIONS.get(j["conclusion"], "fail") if j["status"] == "completed" else "pending", str(j["databaseId"]))
            for j in answer["jobs"]]
    # The run's own state: its last jobs may not be created yet.
    whole = CONCLUSIONS.get(answer["conclusion"], "fail") if answer["status"] == "completed" else "pending"
    return jobs + [("the run", whole, None)], ""


def tell(name, job):
    print(f"FAILED: {name}" + (f" (job {job})" if job else ""))
    if not job:
        return
    # Readable while the run goes on, unlike `gh run view --log`.
    out, err = gh("api", "--allow-escape-sequences", f"repos/{{owner}}/{{repo}}/actions/jobs/{job}/logs")
    lines = [re.sub(r"^\S+Z |\x1b\[[0-9;]*m", "", line) for line in out.splitlines()]
    if not lines:
        print(f"its log could not be read: {err.strip()[:300]}")
        return
    print("\n".join([line for line in lines if TOLD.search(line)][:30] or lines[-40:]))


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("pull_request", nargs="?")
    parser.add_argument("--run")
    parser.add_argument("--interval", type=float, default=10, help="seconds between two reads")
    parser.add_argument("--limit", type=float, default=3600, help="seconds before giving up")
    args = parser.parse_args(argv)
    args.rest = os.environ.get("GH_GRAPHQL") == "refused"   # said by .claude/hooks/agent.py at the start of a session
    if bool(args.pull_request) == bool(args.run):
        parser.error("a pull request's number, or --run and a run's id")
    end, green, words = time.monotonic() + args.limit, 0, ""
    while time.monotonic() < end:
        jobs, words = read(args)
        if jobs is None and HOPELESS.search(words):
            break
        buckets = {bucket for _, bucket, _ in jobs or ()}
        failed = [(name, job) for name, bucket, job in jobs or () if bucket == "fail" or bucket == "cancel" and "pending" not in buckets]
        if failed:
            for name, job in sorted(failed, key=lambda f: f[1] is None)[:3]:
                tell(name, job)
            return 1
        # Green twice in a row: the jobs that a first job creates appear a moment after it ends (W5).
        # A read without an answer says nothing: it neither counts nor starts the count again (W9).
        if jobs is not None:
            green = green + 1 if jobs and "pending" not in buckets else 0
        if green == 2:
            print(f"passed: {sum(bucket == 'pass' for name, bucket, _ in jobs if name != 'the run')} jobs")
            return 0
        time.sleep(args.interval)
    print(f"unknown: no verdict{', ' + words if words else ' within the limit'}", file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
