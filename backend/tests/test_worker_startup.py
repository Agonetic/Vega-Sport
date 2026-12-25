"""The worker's container health check (infra/aws/worker.yaml, vega/startup.py): « it has started », and nothing more.

ECS replaces a task whose check fails. The check is there to tell a Deploy sooner that the new worker works, never to
judge a worker at work. Without one, ECS counted a task that stayed up for some three minutes.

Failure modes, written before the code:

- HC1 a worker that ECS kept until now is killed: its base is away for a while (keep_running waits 30 minutes), or its
  first round is long. Alive for ALIVE_SECONDS is enough, as before;
- HC2 the name cannot be written, or another process is number 1: the check must pass, not kill a sound worker;
- HC3 a worker that dies in its first round has already been told healthy: a Deploy is accepted, and nothing rolls back;
- HC4 the kernel cuts a name at 15 characters: the check would compare another word;
- HC5 the template and the code name two different words, or the command needs a shell or a tool the image has not;
- HC6 the worker's children, the daily pass or the backfill take the parent's part;
- HC8 a check made while the modules load, some seconds, finds the name « python » and passes: told healthy before it began;
- HC7 the template's figures let ECS stop a worker before HC1's delay has passed.
"""
import os
from pathlib import Path
import re
import runpy
import signal
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from prerequisites import required
from template_base import fresh, is_disposable_local_dsn
from vega import startup, worker

ROOT = Path(__file__).resolve().parents[2]
TEMPLATE = (ROOT / "infra/aws/worker.yaml").read_text()
DSN = os.environ.get("VEGA_V2_WORKER_TEST_DSN", "")


def resource(name):
    return re.search(rf"^  {name}:\n(.*?)(?=^  \w|\Z)", TEMPLATE, re.S | re.M)[1]


def check():
    """The template's check: its command, a list, and its figures."""
    block = re.search(r"^          HealthCheck:\n((?:            .*\n)+)", resource("WorkerTask"), re.M)[1]
    command = re.search(r"Command: \[(.*)\]", block)[1].split(", ")
    return command, {k: int(v) for k, v in re.findall(r"(StartPeriod|Interval|Timeout|Retries): (\d+)", block)}


class StartupTest(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        self.comm = Path(self.folder.name, "comm")
        self.comm.write_text("python\n")

    def passes(self, path=None):
        """The template's own command, run on a file or a process that stands for number 1."""
        command, _ = check()
        self.assertEqual((command[0], command[-1]), ("CMD", "/proc/1/comm"), "HC5: no shell, the task's first process")
        return subprocess.run([*command[1:-1], str(path or self.comm)], capture_output=True, timeout=10).returncode == 0

    def test_it_fails_until_the_first_round_is_done(self):
        started = startup.Startup(path=self.comm)
        self.assertFalse(self.passes(), "HC3")
        started.done()
        self.assertTrue(self.passes())
        started.done()
        self.assertTrue(self.passes())

    def test_alive_long_enough_is_started(self):
        startup.Startup(path=self.comm, after=0.2)
        self.assertFalse(self.passes())
        end = time.monotonic() + 5
        while not self.passes() and time.monotonic() < end:
            time.sleep(0.05)
        self.assertTrue(self.passes(), "HC1: nobody called done()")

    def test_a_name_that_cannot_be_written_never_fails_the_check(self):
        startup.Startup(path=Path(self.folder.name, "absent", "comm")).done()
        self.assertTrue(self.passes(), "HC2: the name is still python")
        for other in ("python3.14", "docker-init", "vega-worker"):
            self.comm.write_text(other + "\n")
            self.assertTrue(self.passes(), f"HC2: {other}")

    def test_the_names_fit_the_kernel_s(self):
        for name in (startup.STARTING, startup.STARTED):
            self.assertLessEqual(len(name.encode()), 15, "HC4")

    def test_the_template_leaves_the_worker_its_time(self):
        command, figures = check()
        self.assertIn(startup.STARTING, command, "HC5")
        self.assertGreater(figures["StartPeriod"], startup.ALIVE_SECONDS + 60, "HC7: failures count only after it")
        self.assertGreaterEqual(figures["Interval"] * figures["Retries"], 120, "HC7: a busy minute is not a failure")
        # The first read comes after one interval: the process must have said it is starting by then (4 to 6 s of imports).
        self.assertGreaterEqual(figures["Interval"], 15, "HC3")

    def test_only_the_worker_s_own_task_is_checked(self):
        for name in ("DailyTask", "BackfillTask", "MigrationTask", "ArchiveTask", "PannaSyncTask"):
            self.assertNotIn("HealthCheck", resource(name), f"HC6: {name}")

    def test_the_task_s_first_process_says_it_before_its_imports(self):
        for pid, expected in ((1, [startup.STARTING]), (4321, [])):  # number 1 in its container; a child, or a workstation
            said = []
            with self.subTest(pid=pid), patch.object(os, "getpid", return_value=pid), patch.object(sys, "argv", ["worker", "--no-such-option"]), \
                    patch.object(startup, "say", side_effect=lambda name, *_: said.append((name, "vega.calculator" in sys.modules))), \
                    patch.dict(sys.modules), patch("sys.stderr"):
                for name in ("vega.worker", "vega.calculator"):
                    sys.modules.pop(name, None)
                with self.assertRaises(SystemExit):
                    runpy.run_module("vega.worker", run_name="__main__")
            self.assertEqual(said, [(name, False) for name in expected], "HC8, HC6")

    def test_a_child_says_nothing(self):
        for argv in (["--side-work", "media"], ["--side-work", "only"], ["--side-work", "once"], ["--calc-work", "only"], ["--transfermarkt", "only"]):
            env = {"V2_DATABASE_URL": "postgresql://nobody@127.0.0.1:1/none", "PITCHAPI_API_KEY": "pk_test_dummy"}
            with self.subTest(argv=argv), patch.dict(os.environ, env), patch.object(startup, "Startup") as made, \
                    patch.object(worker, "keep_running", return_value=True):
                worker.main(argv)
                made.assert_not_called()  # HC6


@required(is_disposable_local_dsn(DSN), "VEGA_V2_WORKER_TEST_DSN (a local disposable test base)")
class WorkerProcessTest(unittest.TestCase):
    """The real worker, `python -m vega.worker`, on a base of its own."""

    def start(self, dsn):
        env = {**os.environ, "PYTHONPATH": str(ROOT / "backend"), "V2_DATABASE_URL": dsn, "PITCHAPI_API_KEY": "pk_test_dummy"}
        process = subprocess.Popen([sys.executable, "-m", "vega.worker", "--lanes", "score", "--side-work", "off", "--calc-work", "off",
                                    "--transfermarkt", "off"], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
        self.addCleanup(process.stdout.close)
        self.addCleanup(process.wait)
        self.addCleanup(process.kill)
        return process

    def names(self, process, seconds, until=None):
        seen, end = [], time.monotonic() + seconds
        while time.monotonic() < end and process.poll() is None:
            name = Path(f"/proc/{process.pid}/comm").read_text().strip()
            if name not in seen:
                seen.append(name)
            if name == until:
                break
            time.sleep(0.02)
        return seen

    @unittest.skipUnless(sys.platform == "linux", "a process's name is read in /proc")
    def test_the_worker_says_when_its_first_round_is_done(self):
        fresh(DSN).close()
        process = self.start(DSN)
        self.assertEqual(self.names(process, 60, until=startup.STARTED)[-2:], [startup.STARTING, startup.STARTED])
        process.send_signal(signal.SIGTERM)
        self.assertEqual(process.wait(timeout=30), 0)

    @unittest.skipUnless(sys.platform == "linux", "a process's name is read in /proc")
    def test_a_worker_without_its_base_is_not_started(self):
        # A sound address where nobody answers: the worker waits and tries again (keep_running), it does not end.
        process = self.start("postgresql://postgres@127.0.0.1:1/vega_v2_worker_test")
        seen = self.names(process, 12)
        self.assertIsNone(process.poll(), "the worker ended: this test is about one that waits")
        self.assertEqual(seen[-1], startup.STARTING, "HC3: only the delay, not the first error, ends the start")


if __name__ == "__main__":
    unittest.main()
