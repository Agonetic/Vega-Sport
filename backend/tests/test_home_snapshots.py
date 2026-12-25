"""The homes kept ready (vega/home_snapshots.py, migration 270; docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md, section
D): when the calculator asks the read API, what it does of its answers, what a failure costs,
and what worker.yaml gives it. What the API answers, and what these statements do on a base, is
backend/api/test/home-snapshots.test.mjs's."""
import io
import os
from contextlib import redirect_stdout
from pathlib import Path
import re
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from vega import home_snapshots, worker
from vega.sources import SourceError

REPO = ROOT.parent
WORKER_STACK = (REPO / "infra/aws/worker.yaml").read_text()
DEPLOY = (REPO / "infra/aws/deploy.sh").read_text()


class Recorder:
    closed = False

    def __init__(self):
        self.statements = []

    def execute(self, sql, args=None):
        self.statements.append((sql.split()[0], args))
        return type("Cursor", (), {"rowcount": 1})()


def answer(n, *, scopes=4, body="{}"):
    row = {"scopes": scopes, "key": f"{n:064x}", "form": "f" * 64, "version": "a" * 16, "at": "2026-12-25T02:00:00.000Z"}
    return row if body is None else {**row, "body": body}


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def turns(keeper, conn, clock, seconds):
    """Every second for `seconds`, what the keeper did: [(second, outcome)]."""
    began, seen = clock.now, []
    while clock.now - began < seconds:
        try:
            done = keeper.step(conn)
        except SourceError as error:
            done = str(error)
        if done:
            seen.append((clock.now - began, done))
        clock.now += 1
    return seen


class KeeperTest(unittest.TestCase):
    def keeper(self, get):
        clock = Clock()
        return home_snapshots.Keeper(get, "https://api.test", "k", clock=clock), Recorder(), clock

    def test_HR_D1_one_scope_a_pass_four_a_round_a_round_every_five_minutes(self):
        asked = []

        def get(url, headers, max_bytes):
            asked.append(url)
            self.assertEqual(headers, {"X-Vega-Ops-Key": "k"})
            return answer(len(asked), body=None if len(asked) == 2 else "{}")

        keeper, conn, clock = self.keeper(get)
        seen = turns(keeper, conn, clock, 301)
        self.assertEqual(seen, [(0, "written"), (5, "current"), (10, "written"), (15, "written"), (300, "written")])
        self.assertEqual(asked, [f"https://api.test/api/ops/home-snapshots/{n}" for n in (0, 1, 2, 3, 0)])
        # The rows of a release no longer deployed go once a round, never those of the one that answers.
        self.assertEqual([s for s, _ in conn.statements], ["INSERT", "DELETE", "UPDATE", "INSERT", "INSERT", "INSERT", "DELETE"])
        self.assertEqual(conn.statements[1][1][0], "f" * 64)

    def test_HR_D1_a_base_with_fewer_scopes(self):
        asked = []
        keeper, conn, clock = self.keeper(lambda url, headers, max_bytes: asked.append(url) or answer(1, scopes=2))
        self.assertEqual([at for at, _ in turns(keeper, conn, clock, 301)], [0, 5, 300])

    def test_ES_D1_the_big_clubs_summary_is_a_fifth_scope_once_the_api_counts_it(self):
        asked, scopes = [], [5]

        def get(url, headers, max_bytes):
            asked.append(int(url[-1]))
            return answer(1, scopes=scopes[0])

        keeper, conn, clock = self.keeper(get)
        self.assertEqual([at for at, _ in turns(keeper, conn, clock, 600)], [at + 300 * n for n in range(2) for at in (0, 5, 10, 15, 20)])
        self.assertEqual(asked, [0, 1, 2, 3, 4] * 2)
        # The API goes back to the release before, or counts more than this worker knows.
        for scopes[0], expected in ((4, [0, 1, 2, 3]), (6, [0, 1, 2, 3, 4])):
            asked.clear()
            turns(keeper, conn, clock, 300)
            self.assertEqual(asked, expected)

    def test_ES_D2_with_five_scopes_an_hour_of_failures_stays_far_from_the_alarm(self):
        down = [False]

        def get(url, headers, max_bytes):
            if down[0]:
                raise SourceError("HTTP_503")
            return answer(1, scopes=5)

        keeper, conn, clock = self.keeper(get)
        turns(keeper, conn, clock, 300)
        down[0] = True
        seen = [at for at, _ in turns(keeper, conn, clock, 8000)]
        self.assertEqual(max(sum(start <= at < start + 900 for at in seen) for start in range(7100)), 10, "of the 25 of alerts.yaml")
        self.assertEqual(max(sum(start <= at < start + 900 for at in seen) for start in range(900, 7100)), 5)

    def test_HR_D2_a_failure_takes_neither_the_other_scopes_nor_the_next_round(self):
        def get(url, headers, max_bytes):
            if url.endswith("/1"):
                raise SourceError("HTTP_503")
            return answer(1)

        keeper, conn, clock = self.keeper(get)
        seen = turns(keeper, conn, clock, 311)
        self.assertEqual(seen, [(0, "written"), (5, "HTTP_503"), (10, "written"), (15, "written"), (300, "written"), (305, "HTTP_503"), (310, "written")])

    def test_HR_D8_a_home_that_keeps_failing_is_asked_less_and_less_often(self):
        # Each 503 is one of the 25 that raise the alarm on the read API over 15 minutes (alerts.yaml).
        down = [True]

        def get(url, headers, max_bytes):
            if down[0]:
                raise SourceError("HTTP_503")
            return answer(1)

        keeper, conn, clock = self.keeper(get)
        seen = [at for at, _ in turns(keeper, conn, clock, 8000)]
        self.assertEqual([at for at in seen if at % 300 == 0], [0, 300, 900, 2100, 3900, 5700, 7500], "5, 10, 20, then 30 minutes")
        self.assertEqual(max(sum(start <= at < start + 900 for at in seen) for start in range(7100)), 8)
        self.assertEqual(max(sum(start <= at < start + 900 for at in seen) for start in range(900, 7100)), 4)
        # Back within half an hour of the read API, then at every round.
        down[0] = False
        seen = [at for at, _ in turns(keeper, conn, clock, 3000)]
        self.assertLessEqual(seen[0], 1800)
        self.assertEqual(seen, [seen[0] + 300 * n + at for n in range(len(seen) // 4) for at in (0, 5, 10, 15)])

    def test_HR_D8_the_scope_that_fails_waits_alone(self):
        def get(url, headers, max_bytes):
            if url.endswith("/1"):
                raise SourceError("HTTP_503")
            return answer(1)

        keeper, conn, clock = self.keeper(get)
        seen = turns(keeper, conn, clock, 1200)
        self.assertEqual([at for at, done in seen if done == "HTTP_503"], [5, 305, 905])
        self.assertEqual([at for at, done in seen if done == "written"], [at + 300 * n for n in range(4) for at in (0, 10, 15)])

    def test_HR_D8_an_answer_that_cannot_be_written_is_not_the_apis_failure(self):
        keeper, conn, clock = self.keeper(lambda url, headers, max_bytes: answer(1))

        def refuse(sql, args=None):
            raise SourceError("base")

        conn.execute = refuse
        self.assertEqual([at for at, _ in turns(keeper, conn, clock, 1200)], [at + 300 * n for n in range(4) for at in (0, 5, 10, 15)])

    def test_HR_D2_an_api_without_the_route_is_asked_four_times_a_round_at_most(self):
        # Between the worker's step of a Deploy and the read API's, or after the API went back to an older release.
        def get(url, headers, max_bytes):
            raise SourceError("HTTP_404")

        keeper, conn, clock = self.keeper(get)
        # And as often afterwards: it is not an error of the read API, and the new release must get its homes as soon as it is there.
        self.assertEqual([at for at, _ in turns(keeper, conn, clock, 1200)], [at + 300 * n for n in range(4) for at in (0, 5, 10, 15)])
        self.assertEqual(conn.statements, [])


class WorkerTest(unittest.TestCase):
    def held(self):
        held = worker.Worker.__new__(worker.Worker)
        held._calc_conn, held._home_snapshots = Recorder(), None
        return held

    def test_HR_D3_off_without_its_settings(self):
        for origin, key in (("", ""), ("https://api.test", ""), ("", "k"), ("http://api.test", "k")):
            with self.subTest(origin=origin, key=key), patch.dict(os.environ, {"V2_READ_API_ORIGIN": origin, "V2_OPS_KEY": key}):
                self.assertIsNone(home_snapshots.settings(), "and the key never leaves over plain HTTP")
                held, out = self.held(), io.StringIO()
                with patch("vega.home_snapshots.json_getter", return_value=lambda *a, **kw: self.fail("asked")), redirect_stdout(out):
                    held.home_snapshots()
                self.assertEqual((held._calc_conn.statements, out.getvalue()), ([], ""))
        with patch.dict(os.environ, {"V2_READ_API_ORIGIN": "https://api.test/", "V2_OPS_KEY": "k"}):
            self.assertEqual(home_snapshots.settings(), ("https://api.test", "k"))

    def test_HR_D2_a_failure_is_one_line_without_the_key(self):
        def get(url, headers, max_bytes):
            raise SourceError("HTTP_503")

        out = io.StringIO()
        with patch.dict(os.environ, {"V2_READ_API_ORIGIN": "https://api.test", "V2_OPS_KEY": "secret-key"}), \
             patch("vega.home_snapshots.json_getter", return_value=get), redirect_stdout(out):
            self.held().home_snapshots()
        self.assertIn("home snapshots error=HTTP_503", out.getvalue())
        self.assertNotIn("secret-key", out.getvalue())

    def test_HR_D1_the_calculator_asks_between_two_of_its_passes(self):
        now, order = [0.0], []
        fake = type("W", (), {
            "calc_conn": Recorder(), "calculate": lambda self, **kw: order.append("calculate") or 0,
            "home_snapshots": lambda self: order.append("homes"),
        })()
        worker.calc_loop(fake, stop=lambda: now[0] > 15, sleep=lambda s: now.__setitem__(0, now[0] + s), clock=lambda: now[0])
        self.assertEqual(order.count("calculate"), 2)
        self.assertEqual(order[:3], ["homes", "calculate", "homes"])


class StackTest(unittest.TestCase):
    """HR-D4: what the worker needs comes with a Deploy, with nothing to do by hand."""

    def task(self, name):
        start = WORKER_STACK.index(f"\n  {name}:\n")
        return WORKER_STACK[start:re.compile(r"\n  \w+:\n").search(WORKER_STACK, start + 5).start()]

    def test_the_worker_alone_has_the_key(self):
        # Its V2_READ_API_ORIGIN is the site's own address of the read API: home-snapshots.test.mjs, HR-D4.
        task = self.task("WorkerTask")
        self.assertIn("{Name: V2_READ_API_ORIGIN, Value: 'https://", task)
        self.assertRegex(task, r"\{Name: V2_OPS_KEY, ValueFrom: !Sub '[^']*parameter\$\{OpsKeyParameter\}'\}")
        self.assertIn("parameter${OpsKeyParameter}'", self.task("ExecutionRole"))
        for other in ("DailyExecutionRole", "DailyTask", "BackfillTask"):
            self.assertNotIn("OpsKeyParameter", self.task(other), other)

    def test_the_key_is_the_one_a_deploy_creates_and_its_rotation_replaces_the_worker(self):
        self.assertIn("OpsKeyParameter: {Type: String, Default: /vega/v2/ops-key}", WORKER_STACK)
        self.assertIn("put /vega/v2/ops-key ", (REPO / "infra/aws/ci/secrets.sh").read_text())
        revisions = [line for line in DEPLOY.splitlines() if "secrets_revision /vega/v2/" in line]
        self.assertEqual(len(revisions), 1)
        self.assertIn(" /vega/v2/ops-key ", revisions[0])
        self.assertIn('ops_parameter=$(worker_param OpsKeyParameter)', DEPLOY)
        # The worker's stack is given its name, which a Deploy of the worker alone reads there (test_deploy_flow.py, VI135_b).
        self.assertIn("worker=(ArchiveSourcesBucket=\"$ARCHIVES\" OpsKeyParameter=/vega/v2/ops-key ", DEPLOY)
        # The two lists give one digest: the same parameters in the same order.
        self.assertRegex(DEPLOY, r'parameters=\("\$collect_parameter" "\$calc_parameter" "\$pitch_parameter" \$\{ops_parameter:\+"\$ops_parameter"\} ')


if __name__ == "__main__":
    unittest.main()
