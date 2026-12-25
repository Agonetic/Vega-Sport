"""A merge does not run again the suites its pull request passed (backend/ci/tested_tree.py, ci.yml « Changed zones »).

Each test plays the step's own script, read from ci.yml, in a real git repository, with a stand-in for `gh`.
Failure modes: docs/audits/2026-12-25/FAILURE_MODES_MAIN_REUSES_PR_SUITES.md.
"""

import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import textwrap
import unittest

ROOT = Path(__file__).resolve().parents[2]
CI = (ROOT / ".github/workflows/ci.yml").read_text()
REPO, REPO_ID = "Agonetic/Vega-Sport", 1441213700
WORKFLOW = ".github/workflows/ci.yml"

# Answers by address: {"runs": {sha: [run]}, "artifacts": {name: [artifact]}, "run": {id: run}, "broken": [part of an address]}.
FAKE_GH = """#!/usr/bin/env python3
import json, os, re, sys
world = json.load(open(os.environ["FAKE_WORLD"]))
args = sys.argv[1:]
url = next(a for a in args if a.startswith("repos/"))
fields = dict(a.split("=", 1) for a in args if "=" in a and not a.startswith("repos/"))
if any(b in url for b in world["broken"]):
    sys.exit("HTTP 500")
if url.endswith("/workflows/ci.yml/runs"):
    runs = [r for sha, found in world["runs"].items() if fields.get("head_sha", sha) == sha for r in found]
    body = {"total_count": len(runs), "workflow_runs": runs}
elif url.endswith("/actions/artifacts"):
    found = world["artifacts"].get(fields["name"], [])
    body = {"total_count": len(found), "artifacts": found}
else:
    body = world["run"][re.search(r"/actions/runs/([0-9]+)$", url).group(1)]
print(json.dumps([body] if "--slurp" in args else body))
"""


def step():
    """The script of the step « zones », as ci.yml holds it."""
    block = re.search(r"- id: zones\n.*?\n        run: \|\n(.*?)\n(?=      - |  \w)", CI, re.S)
    return textwrap.dedent(block.group(1))


class TestedTreeTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)
        self.repo, self.bin = self.work / "repo", self.work / "bin"
        self.bin.mkdir()
        (self.bin / "gh").write_text(FAKE_GH)
        (self.bin / "gh").chmod(0o755)
        (self.repo / "backend/ci").mkdir(parents=True)
        for script in (ROOT / "backend/ci").glob("*.py"):
            shutil.copy(script, self.repo / "backend/ci")
        self.git("init", "-q", "-b", "main")
        self.commit("backend/vega/worker.py", "a = 1\n")
        self.parent = self.commit("backend/vega/store.py", "b = 1\n")
        # The pull request: its branch, then the merge commit GitHub tests (first parent: main).
        self.git("switch", "-q", "-c", "work")
        self.commit("backend/vega/worker.py", "a = 2\n")
        self.git("switch", "-q", "--detach", "main")
        self.git("merge", "-q", "--no-ff", "-m", "merge", "work")
        self.tested = self.git("rev-parse", "HEAD")
        self.world = {"runs": {self.parent: [self.run_of(self.parent)]}, "artifacts": {}, "run": {}, "broken": []}

    def git(self, *args):
        config = ["-c", "user.name=CI test", "-c", "user.email=ci@example.invalid", "-c", "commit.gpgsign=false"]
        done = subprocess.run(["git", *config, *args], cwd=self.repo, capture_output=True, text=True)
        self.assertEqual(done.returncode, 0, done.stderr)
        return done.stdout.strip()

    def commit(self, path, text):
        (self.repo / path).parent.mkdir(parents=True, exist_ok=True)
        (self.repo / path).write_text(text)
        self.git("add", "backend/ci/*.py", path)
        self.git("commit", "-q", "-m", path)
        return self.git("rev-parse", "HEAD")

    def run_of(self, sha, number=20, **changes):
        side = {"id": REPO_ID, "full_name": REPO}
        return {"id": 5000 + number, "run_number": number, "run_attempt": 1, "event": "push", "status": "completed",
                "conclusion": "success", "head_sha": sha, "head_branch": "main", "path": WORKFLOW,
                "repository": side, "head_repository": side, **changes}

    def play(self, event, ref="refs/heads/main", full="false"):
        """The step's outputs for the commit checked out."""
        out, world = self.work / "output", self.work / "world.json"
        out.write_text("")
        world.write_text(json.dumps(self.world))
        env = {**os.environ, "PATH": f"{self.bin}{os.pathsep}{os.environ['PATH']}", "FAKE_WORLD": str(world), "FULL": full,
               "EVENT": event, "REF": ref, "BEFORE": "", "GH_TOKEN": "test", "RUNNER_TEMP": str(self.work),
               "GITHUB_OUTPUT": str(out), "GITHUB_REPOSITORY": REPO, "GITHUB_REPOSITORY_ID": str(REPO_ID),
               "GITHUB_SHA": self.git("rev-parse", "HEAD"), "PYTHONDONTWRITEBYTECODE": "1"}
        done = subprocess.run(["bash", "-e", "-c", step()], cwd=self.repo, env=env, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertNotIn("Traceback", done.stderr)
        return dict(line.split("=", 1) for line in out.read_text().splitlines())

    def pull_request(self, **changes):
        """The pull request's run: what it leaves, then recorded in GitHub's answers as green, `changes` aside."""
        self.git("switch", "-q", "--detach", self.tested)
        outputs = self.play("pull_request", "refs/pull/7/merge")
        self.proof(outputs["tested"], self.run_of("f" * 40, 30, **{"event": "pull_request", "head_branch": "work", **changes}))
        return outputs

    def proof(self, name, run, expired=False):
        self.world["run"][str(run["id"])] = run
        self.world["artifacts"].setdefault(name, []).append(
            {"id": run["id"] * 10, "name": name, "expired": expired, "workflow_run": {"id": run["id"]}})

    def recorded(self):
        """The pull request's run, as GitHub answers it."""
        (run,) = self.world["run"].values()
        return run

    def squash(self):
        """The pull request merged as the repository does it: one commit on main, the files of the branch."""
        self.git("switch", "-q", "main")
        self.git("merge", "-q", "--squash", "work")
        self.git("commit", "-q", "-m", "squashed (#7)")

    def assertSuitesRun(self, outputs):
        self.assertIn("python-1", json.loads(outputs["parts"]))
        self.assertIn("python", json.loads(outputs["suites"]))

    def test_TT1_the_same_tree_and_parent_already_green_run_no_suite(self):
        before = self.pull_request()
        self.assertSuitesRun(before)
        self.squash()
        self.assertEqual(self.git("rev-parse", "HEAD^{tree}"), self.git("rev-parse", self.tested + "^{tree}"))
        after = self.play("push")
        self.assertEqual((after["suites"], after["parts"]), ("[]", "[]"))
        for zone in ("site", "infra", "image", "package"):
            self.assertEqual(after[zone], before[zone], zone)
        self.assertEqual(after["image"], "true")

    def test_TT2_main_moved_before_the_merge(self):
        self.pull_request()
        self.git("switch", "-q", "main")
        moved = self.commit("backend/vega/jobs.py", "c = 1\n")
        self.world["runs"][moved] = [self.run_of(moved, 21)]
        self.squash()
        self.assertSuitesRun(self.play("push"))

    def test_TT2b_the_same_tree_from_another_parent(self):
        # The parent already holds half of the pull request: the final files are the same, the changed ones are not.
        self.git("switch", "-q", "work")
        self.commit("backend/vega/jobs.py", "c = 1\n")
        self.git("switch", "-q", "--detach", "main")
        self.git("merge", "-q", "--no-ff", "-m", "merge", "work")
        self.tested = self.git("rev-parse", "HEAD")
        self.pull_request()
        self.git("switch", "-q", "main")
        half = self.commit("backend/vega/jobs.py", "c = 1\n")
        self.world["runs"][half] = [self.run_of(half, 21)]
        self.squash()
        self.assertEqual(self.git("rev-parse", "HEAD^{tree}"), self.git("rev-parse", self.tested + "^{tree}"))
        self.assertSuitesRun(self.play("push"))

    def test_TT3_a_run_that_is_not_green_proves_nothing(self):
        self.pull_request()
        self.squash()
        for status, conclusion in (("completed", "failure"), ("completed", "cancelled"), ("in_progress", None)):
            with self.subTest(conclusion or status):
                self.recorded().update(status=status, conclusion=conclusion)
                self.assertSuitesRun(self.play("push"))

    def test_TT3b_a_newer_red_run_on_the_same_tree_wins(self):
        name = self.pull_request()["tested"]
        self.proof(name, self.run_of("f" * 40, 31, event="pull_request", head_branch="work", conclusion="failure"))
        self.squash()
        self.assertSuitesRun(self.play("push"))

    def test_TT4_a_parent_that_is_not_green(self):
        self.pull_request()
        first = self.git("rev-parse", "main^")
        self.world["runs"] = {self.parent: [self.run_of(self.parent, conclusion="failure")], first: [self.run_of(first, 19)]}
        self.squash()
        self.assertSuitesRun(self.play("push"))

    def test_TT5_a_proof_from_elsewhere(self):
        fork = {"id": 999, "full_name": "fork/Vega-Sport"}
        name = self.pull_request()["tested"]
        self.squash()
        green = dict(self.recorded())
        for label, changes in (("fork", {"head_repository": fork}), ("workflow", {"path": ".github/workflows/pilot.yml"}),
                               ("event", {"event": "workflow_dispatch"})):
            with self.subTest(label):
                self.recorded().update({**green, **changes})
                self.assertSuitesRun(self.play("push"))
        with self.subTest("expired"):
            self.recorded().update(green)
            self.world["artifacts"][name][0]["expired"] = True
            self.assertSuitesRun(self.play("push"))
        # The control: the same answers, green and not expired, do start nothing.
        self.world["artifacts"][name][0]["expired"] = False
        self.assertEqual(self.play("push")["parts"], "[]")

    def test_TT6_an_api_that_fails_or_answers_something_else(self):
        name = self.pull_request()["tested"]
        self.squash()
        for broken in ("/actions/artifacts", "/actions/runs/"):
            with self.subTest(broken):
                self.world["broken"] = [broken]
                self.assertSuitesRun(self.play("push"))
        self.world["broken"] = []
        for odd in ([None], [{"name": "x"}], "text"):
            with self.subTest(odd=odd):
                self.world["artifacts"][name] = odd
                self.assertSuitesRun(self.play("push"))

    def test_TT7_only_a_pull_request_that_starts_suites_leaves_a_proof(self):
        self.assertRegex(self.pull_request()["tested"], r"^suites-[0-9a-f]{40}-on-[0-9a-f]{40}$")
        self.squash()
        self.assertNotIn("tested", self.play("push"))
        self.git("switch", "-q", "-c", "text", self.parent)
        self.commit("docs/note.md", "nothing runs\n")
        self.git("switch", "-q", "--detach", self.parent)
        self.git("merge", "-q", "--no-ff", "-m", "merge", "text")
        outputs = self.play("pull_request", "refs/pull/8/merge")
        self.assertEqual(outputs["parts"], "[]")
        self.assertNotIn("tested", outputs)

    def test_TT8_a_manual_run_or_a_forced_push_runs_everything(self):
        self.pull_request()
        self.squash()
        for event in ("push", "workflow_dispatch"):
            with self.subTest(event):
                self.assertSuitesRun(self.play(event, full="true"))

    def test_the_proof_is_kept_a_day_and_never_fails_the_run(self):
        upload = re.search(r"if: steps\.zones\.outputs\.tested != ''\n(.*?)\n(?=      - |  \w)", CI, re.S)
        self.assertIsNotNone(upload)
        self.assertIn("continue-on-error: true", upload.group(1))
        self.assertIn("name: ${{ steps.zones.outputs.tested }}", upload.group(1))
        self.assertRegex(upload.group(1), r"retention-days: 1\b")


if __name__ == "__main__":
    unittest.main()
