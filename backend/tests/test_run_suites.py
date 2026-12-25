"""One command runs a suite on its own PostgreSQL, a few at a time on the machine (backend/ci/run_suites.py).

Every test runs the command itself on real servers. Failure modes: docs/audits/2026-12-25/FAILURE_MODES_SUITE_RUNNER.md.
"""

import json
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import time
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "ci"))
from prerequisites import required  # noqa: E402

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = ROOT / "backend/ci/run_suites.py"

# A small suite on two bases: it writes what it sees, stays `HOLD` seconds, then passes or fails.
PROBE = '''
import json, os, tempfile, time, unittest
import psycopg

class Probe(unittest.TestCase):
    def test_probe(self):
        dsn = os.environ["VEGA_V2_STORE_TEST_DSN"]
        with open(os.path.join(tempfile.gettempdir(), "same-name"), "x") as f:  # refused if another target has it
            f.write("left behind")
        seen = {"start": time.time(), "dsn": dsn, "pid": os.getpid(), "temporary": tempfile.gettempdir(),
                "sources": {},
                "given": sorted(k for k in os.environ if k.startswith("VEGA_V2_") and k.endswith("_DSN"))}
        with psycopg.connect(dsn, autocommit=True) as db:
            seen["settings"] = {n: db.execute("SELECT current_setting(%s)", (n,)).fetchone()[0] for n in (
                "server_version_num", "fsync", "full_page_writes", "synchronous_commit", "shared_preload_libraries",
                "max_locks_per_transaction", "server_encoding")}
            seen["sources"] = dict(db.execute("SELECT name, source FROM pg_settings WHERE name = ANY(%s)",
                                              (["fsync", "max_locks_per_transaction", "shared_preload_libraries"],)).fetchall())
            db.execute("CREATE TABLE only_mine()")
        with self.assertRaises(psycopg.OperationalError):
            psycopg.connect(dsn.replace("//postgres:", "//postgres:wrong"), connect_timeout=5)
        time.sleep(float(os.environ.get("HOLD", "0")))
        seen["end"] = time.time()
        with open(os.path.join(os.environ["SEEN"], f"{os.getpid()}.json"), "w") as f:
            json.dump(seen, f)
        print("PROBE", __name__, "LAST LINE")
        self.assertNotIn("bad", __name__)
'''


def available():
    return subprocess.run([sys.executable, str(SCRIPT), "--check"], capture_output=True).returncode == 0


def alive(pid):
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


class RunSuitesTest(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory(prefix="vega-run-suites-")
        self.addCleanup(work.cleanup)
        self.work = Path(work.name)
        self.home, self.seen = self.work / "home", self.work / "seen"
        self.seen.mkdir()
        for name in ("probe_a", "probe_b", "probe_c", "probe_bad"):
            (self.work / f"{name}.py").write_text(PROBE)

    def start(self, *targets, slots=2, hold=0, **env):
        env = {**os.environ, "VEGA_SUITES_HOME": str(self.home), "VEGA_SUITE_SLOTS": str(slots), "HOLD": str(hold),
               "SEEN": str(self.seen), **env}
        # From a folder of the test's own: a clean-up gone wrong has nothing of the repository at hand.
        process = subprocess.Popen([sys.executable, str(SCRIPT), *targets], env=env, cwd=self.work, stdout=subprocess.PIPE,
                                   stderr=subprocess.STDOUT, text=True, start_new_session=True)
        self.addCleanup(lambda: process.poll() is None and process.kill())
        return process

    def probe(self, name):
        return str(self.work / f"{name}.py")

    def end(self, process, code=0):
        out, _ = process.communicate(timeout=180)
        self.assertEqual(process.returncode, code, out)
        return out

    def reports(self):
        return [json.loads(p.read_text()) for p in sorted(self.seen.glob("*.json"))]

    def servers(self):
        """The server directories still there."""
        return sorted(p.name for p in self.home.glob("run-*"))

    def until(self, condition, seconds=60):
        limit = time.monotonic() + seconds
        while not condition():
            self.assertLess(time.monotonic(), limit, "nothing happened in time")
            time.sleep(0.1)

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS1_two_sessions_never_pass_the_limit(self):
        first = self.start(self.probe("probe_a"), self.probe("probe_b"), slots=2, hold=2)
        second = self.start(self.probe("probe_c"), slots=2, hold=2)
        out = self.end(first) + self.end(second)
        runs = self.reports()
        self.assertEqual(len(runs), 3)
        at_once = max(sum(r["start"] <= t["start"] < r["end"] for r in runs) for t in runs)
        self.assertLessEqual(at_once, 2)
        self.assertRegex(out, r"waiting for a place \(2 of 2 taken")

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS2_a_killed_run_leaves_nothing_after_the_next(self):
        killed = self.start(self.probe("probe_a"), slots=1, hold=60)
        self.until(lambda: self.servers())
        left = self.servers()
        self.until(lambda: "PROBE" in "" or list(self.home.glob("run-*/ready")))
        killed.send_signal(signal.SIGKILL)
        killed.wait(10)
        killed.stdout.close()
        self.end(self.start(self.probe("probe_b"), slots=1))
        self.assertFalse(set(left) & set(self.servers()))
        self.assertFalse(list(Path(tempfile.gettempdir()).glob("vs-*/same-name")))
        self.assertEqual(self.servers(), [])

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS11_a_base_named_by_an_imported_module_is_created(self):
        (self.work / "shared_base.py").write_text("import os\nDSN = os.environ.get('VEGA_V2_STORE_TEST_DSN')\n")
        (self.work / "between.py").write_text("from shared_base import DSN\n")
        target = self.work / "inherits.py"
        target.write_text("import unittest\nimport psycopg\nfrom between import DSN\n"
                          "@unittest.skipUnless(DSN, 'requires a base')\nclass T(unittest.TestCase):\n    def test_it(self):\n"
                          "        psycopg.connect(DSN).close()\n        print('INHERITED RAN')\n")
        out = self.end(self.start(str(target)))
        self.assertIn("INHERITED RAN", out)
        self.assertNotIn("skipped", out)

    def test_RS12_a_killed_run_takes_its_suite_with_it(self):
        target = self.work / "long.py"
        target.write_text("import json, os, subprocess, time, unittest\nclass T(unittest.TestCase):\n    def test_it(self):\n"
                          "        child = subprocess.Popen(['sleep', '120'])\n"
                          "        with open(os.path.join(os.environ['SEEN'], 'pids.tmp'), 'w') as f:\n"
                          "            json.dump([os.getpid(), child.pid], f)\n"
                          "        os.rename(f.name, f.name[:-4] + '.json')\n        time.sleep(120)\n")
        process = self.start(str(target))
        self.until(lambda: (self.seen / "pids.json").exists())
        pids = json.loads((self.seen / "pids.json").read_text())
        self.assertTrue(all(map(alive, pids)))
        process.send_signal(signal.SIGKILL)
        process.wait(10)
        process.stdout.close()
        self.until(lambda: not any(map(alive, pids)), seconds=10)  # at once: the next run may be a day away

    def test_RS13_a_wrong_number_of_places_is_refused(self):
        plain = self.work / "plain.py"
        plain.write_text("import unittest\nclass T(unittest.TestCase):\n    def test_it(self):\n        print('PLAIN RAN')\n")
        for wrong in ("0", "-1", "two", ""):
            with self.subTest(wrong):
                out = self.end(self.start(str(plain), slots=wrong), code=2)
                self.assertIn("VEGA_SUITE_SLOTS", out)
                self.assertNotIn("PLAIN RAN", out)

    def test_RS10_what_a_killed_run_wrote_never_deletes_another_folder(self):
        plain = self.work / "plain.py"
        plain.write_text("import unittest\nclass T(unittest.TestCase):\n    def test_it(self):\n        pass\n")
        mine = self.work / "mine"
        mine.mkdir()
        (mine / "kept").write_text("not the runner's")
        link = Path(tempfile.mkdtemp(prefix="vs-", dir=self.work))
        link.rmdir()
        link.symlink_to(mine)
        for n, written in enumerate((str(mine), f"{mine}/", str(self.work), "", ".", str(link), f"{link}/../mine", f"vs-x/../{mine.name}")):
            with self.subTest(written=written):
                left = self.home / f"run-{n:012x}"
                left.mkdir(parents=True)
                (left / "owner").touch()
                (left / "temporary").write_text(written)
                self.end(self.start(str(plain)))
                self.assertFalse(left.exists())
                self.assertTrue((mine / "kept").exists())
                self.assertTrue(plain.exists())

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS3_RS4_RS8_a_failure_hides_nothing_and_leaves_nothing(self):
        out = self.end(self.start(self.probe("probe_bad"), self.probe("probe_a"), slots=2), code=1)
        for name in ("probe_bad", "probe_a"):
            self.assertIn(f"PROBE {name} LAST LINE", out)
        self.assertRegex(out, r"probe_bad\.py\s+FAILED")
        self.assertRegex(out, r"probe_a\.py\s+ok")
        # The same base name and the same temporary file, a server and a folder each: both were created twice.
        for own in ("dsn", "temporary"):
            self.assertEqual(len({r[own] for r in self.reports()}), 2, own)
        self.assertFalse([r["temporary"] for r in self.reports() if Path(r["temporary"]).exists()])
        self.assertEqual(self.servers(), [])

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS4_sigterm_stops_the_suite_and_its_server(self):
        process = self.start(self.probe("probe_a"), hold=60)
        self.until(lambda: list(self.home.glob("run-*/ready")))
        time.sleep(1)
        process.terminate()
        started = time.monotonic()
        process.communicate(timeout=30)
        self.assertLess(time.monotonic() - started, 20)
        self.assertNotEqual(process.returncode, 0)
        self.assertEqual(self.servers(), [])

    @required(available(), "PostgreSQL 18 (its binaries or Docker)")
    def test_RS5_ci_s_settings_enough_locks_and_only_its_bases(self):
        self.end(self.start(self.probe("probe_a")))
        (run,) = self.reports()
        settings = run["settings"]
        self.assertEqual(settings.pop("server_version_num")[:2], "18")
        self.assertEqual(settings, {"fsync": "off", "full_page_writes": "off", "synchronous_commit": "on", "server_encoding": "UTF8",
                                    "shared_preload_libraries": "pg_stat_statements", "max_locks_per_transaction": "1024"})
        # In the server's file as in lanes.py: a setting given on its command line could not be changed by a test.
        self.assertEqual(set(run["sources"].values()), {"configuration file"})
        self.assertEqual(run["given"], ["VEGA_V2_STORE_TEST_DSN"])
        self.assertRegex(run["dsn"], r"^postgresql://postgres:[^@]+@127\.0\.0\.1:\d+/vega_v2_store_test$")

    def test_RS6_a_misspelt_target_starts_nothing(self):
        for wrong in ("python-99", "test_no_such_module", "nowhere/test_x.py", "all"):
            with self.subTest(wrong):
                out = self.end(self.start(self.probe("probe_a"), wrong), code=2)
                self.assertIn(wrong, out)
                self.assertFalse(self.home.exists() and self.servers())
        self.assertEqual(self.reports(), [])

    def test_RS7_no_postgresql_is_said_and_never_green(self):
        out = self.end(self.start(self.probe("probe_a"), VEGA_PG_BIN=str(self.work / "none"), DOCKER_HOST="unix:///nonexistent",
                                  DOCKER_CONTEXT=""), code=2)
        self.assertRegex(out, r"PostgreSQL 18")
        self.assertEqual(self.reports(), [])

    def test_RS9_a_target_without_a_base_needs_no_server(self):
        plain = self.work / "plain.py"
        plain.write_text("import unittest\nclass T(unittest.TestCase):\n    def test_it(self):\n        print('PLAIN RAN')\n")
        out = self.end(self.start(str(plain), VEGA_PG_BIN=str(self.work / "none"), DOCKER_HOST="unix:///nonexistent", DOCKER_CONTEXT=""))
        self.assertIn("PLAIN RAN", out)

    def test_the_limit_follows_the_machine(self):
        import run_suites
        gib = 2**30
        self.assertEqual(run_suites.places(10, 16 * gib, None), 2)
        self.assertEqual(run_suites.places(4, 8 * gib, None), 1)
        self.assertEqual(run_suites.places(2, 4 * gib, None), 1)
        self.assertEqual(run_suites.places(4, 16 * gib, "3"), 3)
        for wrong in ("0", "-1", "two", ""):
            with self.subTest(wrong), self.assertRaises(run_suites.Refused):
                run_suites.places(10, 16 * gib, wrong)

    def test_the_instructions_name_the_command(self):
        for path in ("AGENTS.md", "backend/AGENTS.md"):
            self.assertRegex((ROOT / path).read_text(), re.escape("backend/ci/run_suites.py"), path)


if __name__ == "__main__":
    unittest.main()
