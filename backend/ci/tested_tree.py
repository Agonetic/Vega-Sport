"""Has this commit of main already passed its CI, file for file, in its pull request? (ci.yml, job « Changed zones »)

A pull request's CI tests the merge of its branch into main. When main has not moved since, the commit that the merge
leaves on main holds the very same files: 211 of main's 415 runs between 25 November and 25 December 2026 replayed them.

- In a pull request's run, the job « lint » stores an empty artifact named `tested-<base commit>-<tree>` (--name).
- On a push to main this script looks for the one of HEAD's parent and HEAD's tree. It prints the parent's SHA if and only if
  a run of ci.yml for a pull request of this repository (never a fork's) stored it and is completed and green, less than
  MAX_AGE hours ago (some fixtures read today's date). The zones of the files changed since the parent have then passed on
  these very files, and changed_suites.py --proved leaves out their suites.

The tree holds everything a run reads from the repository, ci.yml and the tests included. Fails closed: on a missing variable, an API
error, a malformed answer or no proof, prints nothing on stdout (the reason on stderr), exits 0, and every changed zone runs.
"""

from datetime import datetime, timedelta, timezone
import json
import os
import re
import sys

from main_base import REPOSITORY, SHA, WORKFLOW, command, positive

MAX_AGE = timedelta(hours=24)


def artifact(base, tree):
    return f"tested-{base}-{tree}"


def revision(name):
    done = command(["git", "rev-parse", "--verify", "--quiet", name])
    sha = done.stdout.strip() if done is not None and done.returncode == 0 else ""
    return sha if SHA.fullmatch(sha) else None


def answer(path, *fields):
    """gh's JSON object, or None."""
    done = command(["gh", "api", "--method", "GET", path, *fields])
    if done is None or done.returncode != 0:
        return None
    try:
        found = json.loads(done.stdout)
    except ValueError:
        return None
    return found if isinstance(found, dict) else None


def green(run, run_id, repository_id, now):
    """The run is this repository's own ci.yml for a pull request, completed and green, and recent."""
    try:
        age = now - datetime.fromisoformat(run["created_at"])
        return (
            run["id"] == run_id
            and run["event"] == "pull_request"
            and run["path"].split("@", 1)[0] == WORKFLOW
            and run["repository"]["id"] == run["head_repository"]["id"] == repository_id
            and (run["status"], run["conclusion"]) == ("completed", "success")
            and timedelta(0) <= age <= MAX_AGE
        )
    except (KeyError, TypeError, ValueError, AttributeError):
        return False


def resolve(env, now):
    """Return (parent_sha, reason_if_none)."""
    repository, repository_id = env.get("GITHUB_REPOSITORY", ""), env.get("GITHUB_REPOSITORY_ID", "")
    if not REPOSITORY.fullmatch(repository) or not re.fullmatch(r"[1-9][0-9]*", repository_id):
        return None, "GITHUB_REPOSITORY or GITHUB_REPOSITORY_ID is missing or malformed"
    parent, tree = revision("HEAD^1"), revision("HEAD^{tree}")
    if not parent or not tree:
        return None, "HEAD's parent or tree is not in the checkout"
    name = artifact(parent, tree)
    listed = answer(f"repos/{repository}/actions/artifacts", "-f", f"name={name}", "-F", "per_page=100")
    if listed is None or not isinstance(listed.get("artifacts"), list):
        return None, "gh api artifacts failed"
    for item in listed["artifacts"]:
        origin = item.get("workflow_run") if isinstance(item, dict) else None
        run_id = origin.get("id") if isinstance(origin, dict) else None
        if not positive(run_id) or item.get("name") != name or item.get("expired") is not False:
            continue
        run = answer(f"repos/{repository}/actions/runs/{run_id}")
        if run is not None and green(run, run_id, int(repository_id), now):
            print(f"tested_tree: these files passed in {run.get('html_url')}", file=sys.stderr)
            return parent, None
    return None, f"no green pull request run tested these files on this parent ({len(listed['artifacts'])} artifacts)"


def main(argv):
    if argv == ["--name"]:
        base, tree = revision("HEAD^1"), revision("HEAD^{tree}")
        if not base or not tree:
            sys.exit("tested_tree: HEAD's parent or tree is not in the checkout")
        print(artifact(base, tree))
        return 0
    if argv:
        sys.exit("usage: tested_tree.py [--name]")
    parent, reason = resolve(os.environ, datetime.now(timezone.utc))
    if parent:
        print(parent)
    else:
        print(f"tested_tree: every changed zone runs ({reason})", file=sys.stderr)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
