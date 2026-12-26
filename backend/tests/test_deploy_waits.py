"""The Deploy sees at once what has ended: a stack's update and a migrate task's container
(docs/audits/2026-12-25/FAILURE_MODES_MIGRATION_WAITS.md, MW1 to MW13; the whole Deploy is in test_deploy_flow.py).

The functions are those of infra/aws/deploy.sh, run by bash against a scripted `aws`; the last test runs the real AWS CLI
against a CloudFormation of its own on this machine.
"""

import http.server
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from urllib.parse import parse_qs

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = (ROOT / "infra/aws/deploy.sh").read_text(encoding="utf-8")
CHANGE = "arn:aws:cloudformation:us-east-2:123456789012:changeSet/awscli-cloudformation-package-deploy-1766700000/0aa0a000-1111"
CREATED = ("\nWaiting for changeset to be created..\nChangeset created successfully. Run the following command to review changes:\n"
           f"aws cloudformation describe-change-set --change-set-name {CHANGE}\n")
UNCHANGED = "\nWaiting for changeset to be created..\n\nNo changes to deploy. Stack vega-v2-x is up to date\n"
TASK = "arn:aws:ecs:us-east-2:123456789012:task/vega-v2/0001"


def functions(*names):
    out = []
    for name in names:
        found = re.search(rf"(?m)^{name}\(\) \{{.*?\n\}}", SCRIPT, re.S)
        assert found, f"{name}() is not in deploy.sh"
        out.append(found.group(0))
    return "\n".join(out)


class Scripted(unittest.TestCase):
    """`aws` answers the lines of a file in order, the last one again and again; every call is kept."""

    def setUp(self):
        self.tmp = Path(tempfile.mkdtemp(prefix="vega-deploy-waits-"))
        self.addCleanup(shutil.rmtree, self.tmp, True)

    def bash(self, body, answers, env=None, timeout=20):
        """`answers`: {"service operation": [(exit code, stdout, stderr), ...]}."""
        for key, given in answers.items():
            folder = self.tmp / key.replace(" ", "_")
            folder.mkdir()
            for i, (code, out, err) in enumerate(given, 1):
                (folder / f"{i}.code").write_text(str(code))
                (folder / f"{i}.out").write_text(out)
                (folder / f"{i}.err").write_text(err)
        fake = self.tmp / "bin"
        fake.mkdir()
        (fake / "aws").write_text(f"""#!/bin/bash
echo "$*" >> "{self.tmp}/calls"
d="{self.tmp}/$1_$2"
[ -d "$d" ] || {{ echo "unexpected call: $*" >&2; exit 99; }}
n=$(( $(cat "$d/n" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$d/n"
[ -f "$d/$n.code" ] || n=$(ls "$d" | grep -c '\\.code$')
cat "$d/$n.out"; cat "$d/$n.err" >&2; exit "$(cat "$d/$n.code")"
""")
        (fake / "aws").chmod(0o755)
        started = time.monotonic()
        done = subprocess.run(["bash", "-c", "set -euo pipefail\nrole=(--role-arn the-role)\nMIGRATE_ROUNDS=6\n"
                               + functions("call", "wait_stack", "stack", "wait_task") + "\n" + body],
                              capture_output=True, text=True, timeout=timeout,
                              env={"PATH": f"{fake}:/usr/bin:/bin", "STACK_PAUSE": "0", "MIGRATE_POLL": "0", "MIGRATE_REPLAY_PAUSE": "0", **(env or {})})
        self.seconds = time.monotonic() - started
        self.log = done.stdout + done.stderr
        calls = self.tmp / "calls"
        self.calls = calls.read_text().splitlines() if calls.exists() else []
        return done

    def operations(self):
        return [" ".join(c.split()[:2]) for c in self.calls]


def answer(text, code=0, err=""):
    return code, text + "\n" if text else "", err


STATUS = "cloudformation describe-stacks"
EXECUTE = "cloudformation execute-change-set"
DEPLOY = "cloudformation deploy"


class StackTest(Scripted):
    def test_MW1_the_end_of_an_update_is_seen_at_the_next_look(self):
        statuses = ["UPDATE_IN_PROGRESS", "UPDATE_IN_PROGRESS", "UPDATE_COMPLETE_CLEANUP_IN_PROGRESS", "UPDATE_COMPLETE"]
        done = self.bash("stack vega-v2-x x.yaml --capabilities CAPABILITY_IAM --parameter-overrides A=1 B=2; echo next",
                         {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")], STATUS: [answer(s) for s in statuses]})
        self.assertEqual(done.returncode, 0, self.log)
        self.assertEqual(self.operations(), [DEPLOY, EXECUTE] + [STATUS] * 4)
        self.assertIn("next", done.stdout)
        self.assertIn("Successfully created/updated stack - vega-v2-x", done.stdout)
        given = self.calls[0]
        self.assertIn("--role-arn the-role", given)
        self.assertIn("--template-file infra/aws/x.yaml", given)
        self.assertTrue(given.endswith("--capabilities CAPABILITY_IAM --parameter-overrides A=1 B=2"), given)
        self.assertIn(f"--change-set-name {CHANGE}", self.calls[1])

    def test_MW1_the_pause_between_two_looks_is_five_seconds(self):
        self.assertRegex(functions("wait_stack"), r"sleep \"\$\{STACK_PAUSE:-5\}\"")
        self.assertNotRegex(SCRIPT, r"(?m)^[^#\n]*aws cloudformation wait\b", "the CLI's own wait looks every 30 s")

    def test_MW2_an_empty_change_set_executes_nothing(self):
        done = self.bash("stack vega-v2-x x.yaml; echo next", {DEPLOY: [(0, UNCHANGED, "")]})
        self.assertEqual((done.returncode, self.operations()), (0, [DEPLOY]), self.log)
        self.assertIn("No changes to deploy", done.stdout)

    def test_MW3_a_rollback_is_awaited_to_its_end_then_fails(self):
        for ended in ("UPDATE_ROLLBACK_COMPLETE", "UPDATE_ROLLBACK_FAILED", "ROLLBACK_COMPLETE", "UPDATE_FAILED"):
            with self.subTest(ended):
                self.setUp()
                done = self.bash("stack vega-v2-x x.yaml; echo next",
                                 {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")],
                                  STATUS: [answer("UPDATE_IN_PROGRESS"), answer("UPDATE_ROLLBACK_IN_PROGRESS"), answer(ended)]})
                self.assertNotEqual(done.returncode, 0)
                self.assertEqual(self.operations().count(STATUS), 3)
                self.assertNotIn("next", done.stdout)
                self.assertIn(ended, done.stderr)
                self.assertIn("vega-v2-x", done.stderr)

    def test_MW4_a_refused_change_set_executes_nothing(self):
        refused = "An error occurred (ValidationError) when calling the CreateChangeSet operation: no"
        done = self.bash("stack vega-v2-x x.yaml; echo next", {DEPLOY: [(254, "", refused)]})
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(self.operations(), [DEPLOY])
        self.assertIn(refused, done.stderr)
        self.assertNotIn("next", done.stdout)

    def test_MW5_an_answer_not_understood_is_never_a_success(self):
        done = self.bash("stack vega-v2-x x.yaml; echo next", {DEPLOY: [(0, "\nWaiting for changeset to be created..\nDone.\n", "")]})
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(self.operations(), [DEPLOY])
        self.assertNotIn("next", done.stdout)
        self.assertIn("names no change set", done.stderr)

    def test_MW6_a_failed_read_is_asked_again_and_the_fifth_in_a_row_fails(self):
        cut = (254, "", "An error occurred (Throttling) when calling the DescribeStacks operation: Rate exceeded")
        ok = {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")]}
        done = self.bash("stack vega-v2-x x.yaml; echo next",
                         {**ok, STATUS: [cut] * 4 + [answer("UPDATE_IN_PROGRESS")] + [cut] * 4 + [answer("UPDATE_COMPLETE")]})
        self.assertEqual(done.returncode, 0, self.log)
        self.setUp()
        done = self.bash("stack vega-v2-x x.yaml; echo next", {**ok, STATUS: [cut]})
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(self.operations().count(STATUS), 5)
        self.assertIn("Throttling", done.stderr)

    def test_MW7_the_change_is_executed_and_read_in_the_stacks_region(self):
        done = self.bash("stack vega-v2-waf waf.yaml --region us-east-1 --parameter-overrides SiteKey=k",
                         {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")], STATUS: [answer("UPDATE_COMPLETE")]})
        self.assertEqual(done.returncode, 0, self.log)
        self.assertEqual(len(self.calls), 3)
        for call in self.calls:
            self.assertEqual(call.count("--region us-east-1"), 1, call)

    def test_MW8_a_first_install_is_awaited(self):
        done = self.bash("stack vega-v2-x x.yaml",
                         {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")], STATUS: [answer("CREATE_IN_PROGRESS"), answer("CREATE_COMPLETE")]})
        self.assertEqual((done.returncode, self.operations().count(STATUS)), (0, 2), self.log)

    def test_MW12_a_lost_answer_to_the_execution_fails(self):
        done = self.bash("stack vega-v2-x x.yaml; echo next", {DEPLOY: [(0, CREATED, "")], EXECUTE: [(255, "", "Read timeout")]})
        self.assertNotEqual(done.returncode, 0)
        self.assertEqual(self.operations(), [DEPLOY, EXECUTE])
        self.assertNotIn("next", done.stdout)

    def test_the_callers_answer_is_kept(self):
        """stack() reads statuses with call(): what the caller read before stays what it was."""
        done = self.bash("AWS_OUT=mine; stack vega-v2-x x.yaml >/dev/null; echo \"$AWS_OUT\"",
                         {DEPLOY: [(0, CREATED, "")], EXECUTE: [answer("")], STATUS: [answer("UPDATE_COMPLETE")]})
        self.assertEqual(done.stdout.strip(), "mine", self.log)


TASKS = "ecs describe-tasks"


class TaskTest(Scripted):
    """The four fields read: the task's status, the exit code, why ECS does not know it, the container's status."""

    def wait(self, *lines, **env):
        body = f'if wait_task {TASK} "$(date +%s)"; then echo "ended $TASK_EXIT"; else echo "not ended $TASK_STATUS"; fi'
        return self.bash(body, {TASKS: [answer("\t".join(x)) for x in lines]}, env=env).stdout.strip()

    RUNNING = ("RUNNING", "None", "None", "RUNNING")

    def test_MW9_the_exit_code_is_read_as_soon_as_the_container_has_ended(self):
        for status in ("STOPPING", "DEPROVISIONING", "RUNNING"):
            for code in ("0", "3", "137"):
                with self.subTest(status, code=code):
                    self.setUp()
                    self.assertEqual(self.wait(self.RUNNING, (status, code, "None", "STOPPED")), f"ended {code}")
                    self.assertEqual(self.operations(), [TASKS] * 2)

    def test_MW10_a_container_without_an_exit_code_is_awaited_until_the_task_stops(self):
        said = self.wait(("PENDING", "None", "None", "PENDING"), ("DEPROVISIONING", "None", "None", "STOPPED"), ("STOPPED", "None", "None", "STOPPED"))
        self.assertEqual((said, len(self.calls)), ("ended None", 3))

    def test_MW11_a_task_that_runs_on_is_awaited_for_the_rounds_then_said_running(self):
        self.assertEqual(self.wait(self.RUNNING, MIGRATE_ROUND_SECONDS="0"), "not ended RUNNING")
        self.assertEqual(len(self.calls), 6, "one look per round when a round lasts no time")

    def test_MW11_a_task_not_visible_yet_is_awaited(self):
        missing = ("None", "None", "MISSING", "None")
        self.assertEqual(self.wait(missing, missing, self.RUNNING, ("STOPPED", "0", "None", "STOPPED")), "ended 0")

    def test_MW11_a_task_not_visible_for_long_uses_up_no_round(self):
        missing = ("None", "None", "MISSING", "None")
        self.assertEqual(self.wait(*[missing] * 20, self.RUNNING, ("STOPPED", "0", "None", "STOPPED")), "ended 0")
        self.assertEqual(len(self.calls), 22)

    def test_MW11_a_task_unknown_beyond_its_retention_is_said_missing(self):
        self.assertEqual(self.wait(("None", "None", "MISSING", "None"), MIGRATE_RETENTION="0"), "not ended MISSING")
        self.assertEqual(len(self.calls), 1)

    def test_MW11_a_round_is_ten_minutes_looked_at_every_three_seconds(self):
        self.assertIn("${MIGRATE_ROUND_SECONDS:-600}", functions("wait_task"))
        self.assertIn("${MIGRATE_POLL:-3}", functions("wait_task"))


class StoppedRunTest(unittest.TestCase):
    def test_WS6_a_stopped_run_leaves_no_process_of_the_workers_update(self):
        """docs/audits/2026-12-26/FAILURE_MODES_WORKER_STEP.md."""
        body = """set -euo pipefail
VEGA_V2_SOURCE_HELPERS=1 source infra/aws/deploy.sh
WORKER_DIR=$(mktemp -d)
echo "Waiting for stack create/update to complete - vega-v2-worker" >"$WORKER_DIR/out"
( trap - EXIT INT TERM HUP; sleep 300 ) & WORKER_PID=$!
sleep 0.3
child=$(pgrep -P "$WORKER_PID" || echo "$WORKER_PID"); pid=$WORKER_PID dir=$WORKER_DIR
trap stop_bg_jobs EXIT
trap 'exit 130' TERM
kill -TERM $$
sleep 5
"""
        script = body.replace("trap stop_bg_jobs EXIT", """trap 'stop_bg_jobs; for p in $pid $child; do kill -0 $p 2>/dev/null && echo "alive $p"; done; [ -e "$dir" ] && echo "left $dir"; true' EXIT""")
        started = time.monotonic()
        done = subprocess.run(["bash", "-c", script], cwd=ROOT, capture_output=True, text=True, timeout=60)
        self.assertEqual(done.returncode, 130, done.stdout + done.stderr)
        self.assertIn("the worker's update goes on in CloudFormation", done.stdout)
        self.assertNotIn("alive", done.stdout)
        self.assertNotIn("left", done.stdout)
        self.assertLess(time.monotonic() - started, 30)


class CloudFormation(http.server.BaseHTTPRequestHandler):
    """The few answers the CLI's `deploy` needs, in the service's own words."""
    asked, empty, statuses, executed = [], False, [], []

    def do_POST(self):
        given = {k: v[0] for k, v in parse_qs(self.rfile.read(int(self.headers["Content-Length"])).decode()).items()}
        op = given["Action"]
        type(self).asked.append(op)
        if op == "ExecuteChangeSet":
            type(self).executed.append(given)
        stack = "<StackId>arn:aws:cloudformation:us-east-2:123456789012:stack/vega-v2-x/1</StackId><StackName>vega-v2-x</StackName><CreationTime>2026-12-25T10:00:00Z</CreationTime>"
        if op == "DescribeStacks":
            executed = "ExecuteChangeSet" in type(self).asked
            status = type(self).statuses.pop(0) if executed and type(self).statuses else "UPDATE_COMPLETE"
            body = f"<Stacks><member>{stack}<StackStatus>{status}</StackStatus></member></Stacks>"
        elif op == "CreateChangeSet":
            body = f"<Id>{CHANGE}</Id><StackId>arn:aws:cloudformation:us-east-2:123456789012:stack/vega-v2-x/1</StackId>"
        elif op == "DescribeChangeSet":
            body = ("<Status>FAILED</Status><StatusReason>The submitted information didn't contain changes. Submit different information to create a change set."
                    "</StatusReason>" if type(self).empty else "<Status>CREATE_COMPLETE</Status><ExecutionStatus>AVAILABLE</ExecutionStatus>")
        else:  # GetTemplateSummary, ExecuteChangeSet
            body = "<Parameters><member><ParameterKey>A</ParameterKey></member></Parameters>" if op == "GetTemplateSummary" else ""
        data = f'<{op}Response xmlns="http://cloudformation.amazonaws.com/doc/2010-05-15/"><{op}Result>{body}</{op}Result></{op}Response>'.encode()
        self.send_response(200)
        self.send_header("Content-Type", "text/xml")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *_):
        pass


@unittest.skipUnless(shutil.which("aws"), "the AWS CLI (on the Deploy's runner and in CI's images)")
class RealCommandLineTest(unittest.TestCase):
    """MW1, MW2, MW5: the words of the AWS CLI itself, which stack() reads."""

    def deploy(self, empty=False, statuses=(), command="stack vega-v2-x x.yaml --parameter-overrides A=1"):
        CloudFormation.asked, CloudFormation.empty, CloudFormation.statuses, CloudFormation.executed = [], empty, list(statuses), []
        server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), CloudFormation)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        tmp = Path(tempfile.mkdtemp(prefix="vega-deploy-waits-"))
        try:
            (tmp / "infra/aws").mkdir(parents=True)
            (tmp / "infra/aws/x.yaml").write_text("Parameters:\n  A: {Type: String}\nResources:\n  T: {Type: 'AWS::SNS::Topic'}\n")
            env = {"PATH": f"{Path(shutil.which('aws')).parent}:{Path(sys.executable).parent}:/usr/bin:/bin", "HOME": str(tmp), "STACK_PAUSE": "0",
                   "AWS_ACCESS_KEY_ID": "test", "AWS_SECRET_ACCESS_KEY": "test", "AWS_REGION": "us-east-2", "AWS_EC2_METADATA_DISABLED": "true",
                   "AWS_ENDPOINT_URL_CLOUDFORMATION": f"http://127.0.0.1:{server.server_address[1]}"}
            done = subprocess.run(["bash", "-c", "set -euo pipefail\nrole=()\n" + functions("call", "wait_stack", "stack")
                                   + f"\n{command}\necho next"], cwd=tmp, env=env, capture_output=True, text=True, timeout=90)
        finally:
            server.shutdown()
            server.server_close()
            shutil.rmtree(tmp, ignore_errors=True)
        return done, CloudFormation.asked

    def test_MW1_a_change(self):
        done, asked = self.deploy(statuses=["UPDATE_IN_PROGRESS", "UPDATE_COMPLETE"])
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(asked[asked.index("ExecuteChangeSet"):], ["ExecuteChangeSet", "DescribeStacks", "DescribeStacks"])
        self.assertIn("next", done.stdout)

    def test_MW13_the_execution_asked_is_the_one_the_cli_asks(self):
        done, _ = self.deploy()
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        ours = CloudFormation.executed
        done, _ = self.deploy(command="aws cloudformation deploy --stack-name vega-v2-x --template-file infra/aws/x.yaml --parameter-overrides A=1")
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertEqual(len(ours), 1)
        self.assertEqual(ours, CloudFormation.executed)
        self.assertEqual((ours[0]["StackName"], ours[0]["DisableRollback"]), ("vega-v2-x", "false"))

    def test_MW2_no_change(self):
        done, asked = self.deploy(empty=True)
        self.assertEqual(done.returncode, 0, done.stdout + done.stderr)
        self.assertNotIn("ExecuteChangeSet", asked)
        self.assertIn("next", done.stdout)


if __name__ == "__main__":
    unittest.main()
