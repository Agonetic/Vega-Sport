"""Whether a pull request's run already passed the suites of the commit checked out on main (ci.yml, « Changed zones »).

  python3 backend/ci/tested_tree.py --name          # in a pull request's run: the name of the proof it leaves
  python3 backend/ci/tested_tree.py <green base>    # in a push to main: exit 0 when the suites already passed, else 1

A pull request's run tests its merge commit. The proof is an artifact named after that commit's tree and its first
parent's; the run's own conclusion says whether it passed. A push to main is covered when its tree and its parent's are
the same two, the newest such run is a green pull_request run of ci.yml from this repository, and the parent is the
verified green base main_base.py found. Fails closed: any doubt, reason on stderr, exits 1 and the suites run.

Failure modes: docs/audits/2026-12-25/FAILURE_MODES_MAIN_REUSES_PR_SUITES.md.
"""

import json
import os
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
from main_base import REPOSITORY, SHA, WORKFLOW, command, positive  # noqa: E402


def commit(revision):
    done = command(["git", "rev-parse", "--verify", "--quiet", revision])
    found = done.stdout.strip() if done is not None and done.returncode == 0 else ""
    return found if SHA.fullmatch(found) else None


def proof_name():
    """The proof's name for the commit checked out, or None without a readable first parent."""
    tree, parent = commit("HEAD^{tree}"), commit("HEAD^1^{tree}")
    return f"suites-{tree}-on-{parent}" if tree and parent else None


def ask(address, *fields):
    done = command(["gh", "api", "--method", "GET", address, *fields])
    if done is None or done.returncode != 0:
        return None
    try:
        answer = json.loads(done.stdout)
    except ValueError:
        return None
    return answer if isinstance(answer, dict) else None


def green(run, repository_id):
    path = run.get("path")
    return (
        run.get("event") == "pull_request"
        and isinstance(path, str)
        and path.split("@", 1)[0] == WORKFLOW
        and all(isinstance(run.get(side), dict) and run[side].get("id") == repository_id
                for side in ("repository", "head_repository"))
        and (run.get("status"), run.get("conclusion")) == ("completed", "success")
    )


def refusal(base, env):
    """Why the suites must run, or None when they already passed."""
    repository, repository_id = env.get("GITHUB_REPOSITORY", ""), env.get("GITHUB_REPOSITORY_ID", "")
    if not REPOSITORY.fullmatch(repository) or not repository_id.isdigit():
        return "GITHUB_REPOSITORY or GITHUB_REPOSITORY_ID is malformed"
    if not SHA.fullmatch(base) or commit("HEAD^1") != base:
        return "the verified green base is not this commit's parent"
    name = proof_name()
    if name is None:
        return "this commit's tree or its parent's cannot be read"
    listed = ask(f"repos/{repository}/actions/artifacts", "-f", f"name={name}", "-F", "per_page=100")
    artifacts = listed.get("artifacts") if listed else None
    if not isinstance(artifacts, list):
        return "GitHub did not list the proofs"
    runs = []
    for artifact in artifacts:
        run = artifact.get("workflow_run") if isinstance(artifact, dict) else None
        if not isinstance(run, dict) or not positive(run.get("id")) or artifact.get("name") != name:
            return "GitHub's list of proofs is malformed"
        if artifact.get("expired") is False:
            runs.append(run["id"])
    if not runs:
        return "no pull request's run tested this tree on this parent"
    # Run ids grow: a newer run on the same tree that failed, or is not over, is the one that counts.
    newest = ask(f"repos/{repository}/actions/runs/{max(runs)}")
    if newest is None or not green(newest, int(repository_id)):
        return f"run {max(runs)} is not a green pull request's run of this repository"
    print(f"tested_tree: the suites passed on this tree in run {max(runs)}", file=sys.stderr)
    return None


def main(argv):
    if argv == ["--name"]:
        name = proof_name()
        if name:
            print(name)
        return 0
    if len(argv) != 1:
        sys.exit("usage: tested_tree.py --name | <green base>")
    reason = refusal(argv[0], os.environ)
    if reason:
        print(f"tested_tree: the suites run ({reason})", file=sys.stderr)
    return 1 if reason else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
