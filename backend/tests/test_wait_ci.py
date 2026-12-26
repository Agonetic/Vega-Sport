"""backend/ci/wait_ci.py: how an agent waits for CI. The real script, with a stand-in `gh` that plays a list of answers.

Failure modes, written before the code (W1 and W2 seen on 25 December 2026 with `gh pr checks --watch`):

- W1 a network error ends the wait, with the exit code of a failed check: the reader believes that CI is red;
- W2 a failed job is only told at the end of the run, or without its log, which `gh run view` refuses meanwhile;
- W3 a pull request whose jobs are all passed or skipped is waited for without end;
- W4 checks not created yet (a push of a second ago) are read as nothing to wait for: green;
- W5 the jobs a first job creates (the matrix) are not there yet when it ends: green too early;
- W6 GitHub out of reach, or a run that never ends, is waited for without end, or told as passed or failed;
- W7 a wrong number or a missing login is tried again as if it were the network;
- W9 a read without an answer between two green ones starts the count again: on a poor network, a finished run is never told;
- W8 a cancelled job, replaced by a newer push, is told as a failure while the newer ones run;
- W10 a cloud session, where GitHub refuses GraphQL (`gh pr checks`), never gets a verdict.

Exit codes: 0 all passed, 1 a job failed, 2 unknown (never a verdict).
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
import unittest.mock

SCRIPT = Path(__file__).resolve().parents[1] / "ci/wait_ci.py"
NETWORK = {"err": 'Post "https://api.github.com/graphql": net/http: TLS handshake timeout\n', "code": 1}
FAKE = """#!{python}
import json, os, sys
folder = os.environ["FAKE_GH"]
with open(folder + "/calls", "a") as f:
    f.write(json.dumps(sys.argv[1:]) + "\\n")
if any("/logs" in a for a in sys.argv):
    print("2026-12-25T10:00:00.0000000Z setting up\\n2026-12-25T10:00:01.0000000Z FAIL: test_the_broken_one (test_x.X)\\n2026-12-25T10:00:02.0000000Z FAILED (failures=1)")
    sys.exit(0)
answers = json.load(open(folder + "/answers"))
seen = sum("/logs" not in line for line in open(folder + "/calls"))
answer = answers[min(seen, len(answers)) - 1]
sys.stdout.write(answer.get("out", "")); sys.stderr.write(answer.get("err", ""))
sys.exit(answer.get("code", 0))
"""


def checks(**buckets):
    """gh's answer: {name: bucket}; it exits 8 while a check is pending, and 1 when one failed."""
    rows = [{"name": n, "bucket": b, "link": f"https://github.com/o/r/actions/runs/7/job/{i + 100}"} for i, (n, b) in enumerate(buckets.items())]
    return {"out": json.dumps(rows), "code": 8 if "pending" in buckets.values() else 1 if "fail" in buckets.values() else 0}


class WaitCiTest(unittest.TestCase):
    def wait(self, *answers, args=("12",), limit="20"):
        with tempfile.TemporaryDirectory() as tmp:
            gh = Path(tmp, "gh")
            # The interpreter's path may hold a space, which a shebang cannot: a shell line calls it.
            Path(tmp, "gh.py").write_text(FAKE.replace("#!{python}\n", ""))
            gh.write_text(f'#!/bin/sh\nexec "{sys.executable}" "{tmp}/gh.py" "$@"\n')
            gh.chmod(0o755)
            Path(tmp, "answers").write_text(json.dumps(answers))
            Path(tmp, "calls").touch()
            done = subprocess.run([sys.executable, str(SCRIPT), *args, "--interval", "0.01", "--limit", limit], capture_output=True, text=True,
                                  timeout=60, env={**os.environ, "PATH": f"{tmp}{os.pathsep}{os.environ['PATH']}", "FAKE_GH": tmp})
            self.assertNotIn("Traceback", done.stderr)
            calls = [json.loads(line) for line in Path(tmp, "calls").read_text().splitlines()]
            return done.returncode, done.stdout + done.stderr, calls

    def test_w1_a_network_error_is_not_a_verdict(self):
        code, out, _ = self.wait(checks(a="pending"), NETWORK, {"out": "", "err": "unexpected EOF\n", "code": 1}, checks(a="pass"))
        self.assertEqual(code, 0, out)

    def test_w10_without_graphql_the_verdict_comes_by_rest(self):
        refused = {"err": "HTTP 403: GitHub GraphQL is not available from Claude Code sessions; use the REST API\n", "code": 1}
        runs = lambda state, end: {"out": json.dumps({"check_runs": [{"name": "a", "status": state, "conclusion": end, "details_url": "https://github.com/o/r/actions/runs/7/job/100"}]})}
        code, out, calls = self.wait(refused, {"out": "abc123\n"}, runs("in_progress", None), {"out": "abc123\n"}, runs("completed", "failure"))
        self.assertEqual(code, 1, out)
        self.assertIn("FAILED: a (job 100)", out)
        self.assertEqual(sum("checks" in call for call in calls), 1, "GraphQL is asked once")
        with unittest.mock.patch.dict(os.environ, GH_GRAPHQL="refused"):
            code, out, calls = self.wait(*[{"out": "abc123\n"}, runs("completed", "success")] * 2)
        self.assertEqual(code, 0, out)
        self.assertEqual(sum("checks" in call for call in calls), 0, "never asked when the session knows")

    def test_w2_the_first_failed_job_ends_the_wait_with_its_log(self):
        code, out, calls = self.wait(checks(a="pending", b="pending"), checks(a="pending", b="fail"), checks(a="pass", b="fail"))
        self.assertEqual(code, 1, out)
        self.assertIn("test_the_broken_one", out)
        self.assertEqual(len([c for c in calls if "/logs" not in " ".join(c)]), 2, "it did not wait for a")
        self.assertTrue(any("actions/jobs/101/logs" in " ".join(c) for c in calls), calls)

    def test_w3_passed_and_skipped_jobs_end_the_wait(self):
        code, out, _ = self.wait(checks(a="pass", b="skipping"))
        self.assertEqual(code, 0, out)

    def test_w4_no_check_yet_is_waited_for(self):
        none = {"err": "no checks reported on the 'x' branch\n", "code": 1}
        code, out, calls = self.wait(none, {"out": "[]"}, checks(a="pending"), checks(a="pass"))
        self.assertEqual(code, 0, out)
        self.assertGreaterEqual(len(calls), 4)

    def test_w5_green_is_read_twice_in_a_row(self):
        code, out, _ = self.wait(checks(zones="pass"), checks(zones="pass", suite="pending"), checks(zones="pass", suite="fail"))
        self.assertEqual(code, 1, out)

    def test_w9_no_answer_does_not_undo_a_green_read(self):
        code, out, calls = self.wait(checks(a="pass"), NETWORK, checks(a="pass"), NETWORK, NETWORK, limit="5")
        self.assertEqual((code, len(calls)), (0, 3), out)

    def test_w6_an_unknown_state_has_its_own_code(self):
        for answers in ([NETWORK], [checks(a="pending")]):
            code, out, _ = self.wait(*answers, limit="0.3")
            self.assertEqual(code, 2, out)
            self.assertIn("unknown", out)

    def test_w7_a_wrong_number_or_no_login_stops_at_once(self):
        for err in ("GraphQL: Could not resolve to a PullRequest with the number of 12.\n", "To get started with GitHub CLI, please run:  gh auth login\n"):
            code, out, calls = self.wait({"err": err, "code": 1})
            self.assertEqual((code, len(calls)), (2, 1), out)

    def test_w8_a_cancelled_job_counts_once_nothing_else_runs(self):
        code, out, _ = self.wait(checks(a="cancel", b="pending"), checks(a="pass", b="pass"))
        self.assertEqual(code, 0, out)
        code, out, _ = self.wait(checks(a="cancel", b="pass"))
        self.assertEqual(code, 1, out)

    def test_a_run_is_waited_for_too(self):
        run = lambda status, conclusion, *jobs: {"out": json.dumps({"status": status, "conclusion": conclusion, "jobs": [  # noqa: E731
            {"name": n, "status": s, "conclusion": c, "databaseId": 100 + i} for i, (n, s, c) in enumerate(jobs)]})}
        going = run("in_progress", "", ("deploy", "in_progress", ""))
        self.assertEqual(self.wait(going, NETWORK, run("completed", "success", ("deploy", "completed", "success")), args=("--run", "7"))[0], 0)
        code, out, _ = self.wait(going, run("completed", "failure", ("deploy", "completed", "failure")), args=("--run", "7"))
        self.assertEqual(code, 1, out)
        self.assertIn("test_the_broken_one", out)


if __name__ == "__main__":
    unittest.main()
