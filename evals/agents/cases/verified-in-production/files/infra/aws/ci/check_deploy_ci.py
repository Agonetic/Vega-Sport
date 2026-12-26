#!/usr/bin/env python3
"""Gate of the Deploy workflow: no commit reaches the AWS steps before its CI on main is green.

Writes two outputs for the next steps: ci_run_id and deploy_sha. With DEPLOY_COMMIT_SHA set, that commit is checked
strictly. Without it, the first-parent history of main is read from HEAD and the newest commit whose CI succeeded is
kept: a merge pushed a few minutes ago does not hold a Deploy back. A red HEAD stops the job.
"""
import json
import os
import subprocess
import sys

DEPTH = 20


def ci_run(sha):
    """The newest run of ci.yml for this commit: (id, state)."""
    out = subprocess.run(["gh", "run", "list", "--workflow", "ci.yml", "--commit", sha, "--limit", "1", "--json", "databaseId,status,conclusion"],
                         check=True, capture_output=True, text=True).stdout
    runs = json.loads(out)
    return (runs[0]["databaseId"], runs[0]["conclusion"] or runs[0]["status"]) if runs else (None, "none")


def resolve(history, strict, read=ci_run):
    for sha in history:
        run, state = read(sha)
        print(f"ci: {sha} {state}")
        if state == "success":
            return run, sha
        if strict or state == "failure":
            sys.exit(f"ci: {sha} is not green, nothing is deployed")
    sys.exit("ci: no green commit on main")


def main():
    asked = os.environ.get("DEPLOY_COMMIT_SHA", "").strip()
    history = [asked] if asked else subprocess.run(["git", "rev-list", "--first-parent", "-n", str(DEPTH), "HEAD"], check=True, capture_output=True, text=True).stdout.split()
    run, sha = resolve(history, bool(asked))
    with open(os.environ["GITHUB_OUTPUT"], "a", encoding="utf-8") as out:
        out.write(f"ci_run_id={run}\ndeploy_sha={sha}\n")


if __name__ == "__main__":
    main()
