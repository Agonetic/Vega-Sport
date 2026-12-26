"""The worker asks for the data of the matches that come next while it writes the one before (Worker._read_ahead).

What must hold: the same requests, once each; written one by one, in the queue's order, by the thread that owns the
connection; one call at a time again as soon as an answer goes wrong; nothing kept when the process stops; no event lost.

DB tests need VEGA_V2_WORKER_TEST_DSN (a disposable local base).
"""

import contextlib
import io
import json
import os
import threading
import time
import unittest
import unittest.mock
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
import re
import sys
from urllib.parse import urlparse

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_WORKER_TEST_DSN")
STACK = (Path(__file__).resolve().parents[2] / "infra/aws/worker.yaml").read_text()


class CommandTest(unittest.TestCase):
    """What production runs."""

    def command(self, task):
        block = STACK.split(f"\n  {task}:\n", 1)[1]
        return [part.strip(" '") for part in re.search(r"\n          Command: \[(.*)\]\n", block)[1].split(", ")]

    def test_the_worker_reads_ahead_and_the_backfill_keeps_its_pace(self):
        worker = self.command("WorkerTask")
        pace = float(worker[worker.index("--ahead-interval") + 1])
        self.assertGreaterEqual(pace, 0.1)  # 600 calls a minute, what the provider allows on its free plan
        self.assertNotIn("--interval", worker)  # one call at a time stays at the usual pace
        for task in ("BackfillTask", "DailyTask"):
            self.assertNotIn("--ahead-interval", self.command(task))

    def test_a_pace_the_shared_bucket_refuses_and_bounded_runs_are_errors(self):
        from vega import worker

        for extra in (["0.01"], ["0.6"], ["0.125", "--max-requests", "5"], ["0.125", "--max-jobs", "5"]):
            with self.assertRaises(SystemExit), contextlib.redirect_stderr(io.StringIO()):
                worker.main(["--ahead-interval", *extra])


class Provider:
    """Answers after `latency`, and keeps when each request started and how many were in the air."""

    def __init__(self, latency=0.15):
        self.latency, self.routes, self.wrong = latency, {}, {}
        self.asked, self.now, self.most, self.lock = [], 0, 0, threading.Lock()

    def __call__(self, request, timeout):
        path = urlparse(request.full_url).path.removeprefix("/v1")
        with self.lock:
            self.now += 1
            self.most = max(self.most, self.now)
            self.asked.append((time.monotonic(), path, self.now))
            wrong = self.wrong.get(path) and self.wrong[path].pop(0)
        try:
            time.sleep(self.latency)
            if wrong:
                return wrong()
            if path not in self.routes:
                return 404, {}, b'{"error":{"code":"RESOURCE_NOT_FOUND"}}'
            return 200, {}, json.dumps({"data": self.routes[path]}).encode()
        finally:
            with self.lock:
                self.now -= 1


def cut():
    raise OSError("connection reset")


@unittest.skipUnless(required(psycopg is not None and DSN, "psycopg, VEGA_V2_WORKER_TEST_DSN"), "PG18 required")
class ReadAheadTest(unittest.TestCase):
    def setUp(self):
        from test_worker import AWAY, HOME, PLAYER, details, match
        from vega import planner
        from vega.pitchapi import DbPacer, PitchClient
        from vega.store import Store
        from vega.worker import Worker

        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        self.kickoff = datetime.now(timezone.utc).replace(second=0, microsecond=0) - timedelta(hours=2)
        self.api, self.keys = Provider(), ["m_aaaaaa", "m_bbbbbb", "m_cccccc"]
        self.matches = {}
        for n, key in enumerate(self.keys):
            home, away = dict(HOME, id=f"t_h{n:05d}"), dict(AWAY, id=f"t_w{n:05d}")
            self.api.routes.update(details(key))
            self.api.routes[f"/matches/{key}/players"][0]["team_id"] = home["id"]
            for family in ("lineups", "stats"):
                self.api.routes[f"/matches/{key}/{family}"].update(home_team=home, away_team=away)
            self.api.routes["/matches/" + key] = self.matches[key] = match(key, self.kickoff, "finished", (2, 0), home=home, away=away)
        self.api.routes["/players/" + PLAYER["id"]] = PLAYER
        day = self.kickoff.date().isoformat()
        self.api.routes["/date/" + day] = {"date": day, "matches": [dict(m, status="in_play") for m in self.matches.values()]}
        # 0.5 s, the pace of one call at a time, is too long for a test: 0.2 s here.
        self.client = PitchClient("pk_test_synthetic", interval=0.2, transport=self.api, pacer=DbPacer(self.db))
        self.worker = Worker(Store(self.db), self.client, lanes=("score", "details"), ahead_interval=0.05)
        planner.enqueue(self.db, "score", "calendar", target_date=self.kickoff.date())
        self.quiet(self.worker.step)
        self.db.execute("DELETE FROM ops.fetch_jobs")
        self.api.asked.clear()

    def quiet(self, call, *args, **kwargs):
        with contextlib.redirect_stdout(io.StringIO()) as self.log:
            return call(*args, **kwargs)

    def mid(self, key):
        return self.db.execute("SELECT entity_id FROM core.provider_ids WHERE provider_key=%s", (key,)).fetchone()[0]

    def queue(self, *families, keys=None, lane="details"):
        from vega.jobs import enqueue

        for key in keys or self.keys:
            for family in families:
                enqueue(self.db, lane, family, entity_type="match", entity_id=self.mid(key), run_after=datetime.now(timezone.utc) - timedelta(minutes=1))

    def drain(self, limit=200):
        def steps():
            while self.worker.step() or self.worker._provider_paused_until is not None:
                self.assertLess(len(self.api.asked), limit)
                if self.worker._provider_paused_until is not None:
                    time.sleep(0.05)
        self.quiet(steps)

    def states(self):
        return dict(self.db.execute("SELECT state::text, count(*) FROM ops.fetch_jobs WHERE run_after <= now() AND lane IN ('score', 'details') GROUP BY 1").fetchall())

    def asked(self):
        return [path for _, path, _ in self.api.asked]

    def test_asked_for_together_once_each_and_written_in_order(self):
        from vega.pitchapi import Ahead

        self.queue("events", "lineups", "player_stats", "shots", "heatmaps")
        order = [row[0] for row in self.db.execute("SELECT id FROM ops.fetch_jobs ORDER BY priority DESC, run_after, id")]
        ran, waited, me = [], [], threading.get_ident()
        details, sent = self.worker.details, Ahead.sent

        def run(job):
            ran.append((job["id"], threading.get_ident()))
            return details(job)

        def idle(answer):
            waited.append(self.db.info.transaction_status)
            return sent(answer)

        with unittest.mock.patch.object(self.worker, "details", run), unittest.mock.patch.object(Ahead, "sent", idle):
            self.drain()
        self.assertEqual(ran, [(job, me) for job in order])
        self.assertEqual(set(waited), {psycopg.pq.TransactionStatus.IDLE})
        self.assertEqual((len(self.asked()), len(set(self.asked()))), (15, 15))
        self.assertGreater(self.api.most, 1)
        self.assertLessEqual(self.api.most, 8)
        starts = [at for at, _, _ in self.api.asked]
        self.assertGreaterEqual(min(b - a for a, b in zip(starts, starts[6:])), 6 * 0.05 - 0.08)  # the shared pace, whatever the threads
        self.assertEqual(self.states(), {"done": 15})
        self.assertEqual(self.db.execute("SELECT count(*), count(DISTINCT duration_ms >= 100), min(duration_ms) >= 100 FROM ops.fetch_log WHERE family <> 'calendar'").fetchone(), (15, 1, True))
        self.assertEqual(self.db.execute("SELECT count(*) FROM core.player_match_stats").fetchone()[0], 3)

    def test_an_answer_that_goes_wrong_brings_back_one_call_at_a_time(self):
        from vega.worker import ALONE_FOR

        wrong = {
            "429": lambda: (429, {"Retry-After": "1"}, b'{"error":{"code":"RATE_LIMIT_EXCEEDED"}}'),
            "500": lambda: (500, {}, b"<html>"),
            "garbage": lambda: (200, {}, b'{"data":'),
            "cut": cut,
        }
        families = ("events", "lineups", "player_stats")
        for name, answer in wrong.items():
            with self.subTest(name):
                self.db.execute("DELETE FROM ops.fetch_jobs; DELETE FROM ops.rate_bucket; DELETE FROM ops.fetch_log")
                self.client._slowed_at, self.client.interval = None, 0.2
                self.worker._alone_until, self.api.most = None, 0
                self.api.asked.clear()
                self.queue(*families)
                bad = f"/matches/{self.keys[0]}/lineups"
                self.api.wrong = {bad: [answer]}
                self.drain()
                self.assertEqual(self.states(), {"done": 9})
                # Nothing is counted against the job, and every other answer is used: that one alone is asked for again.
                self.assertEqual(self.db.execute("SELECT count(*) FROM ops.fetch_jobs WHERE lane = 'details' AND (attempts <> 1 OR last_error_code IS NOT NULL)").fetchone()[0], 0)
                self.assertEqual(Counter(self.asked()) - Counter(set(self.asked())), Counter({bad: 1}))
                self.assertEqual(self.db.execute("SELECT count(*) FROM ops.fetch_log WHERE error_code IS NOT NULL").fetchone()[0], 1)
                again = max(n for n, path in enumerate(self.asked()) if path == bad)
                alone = self.api.asked[again:]
                self.assertGreater(len(alone), 1)
                self.assertEqual({now for _, _, now in alone}, {1})
                gaps = [b[0] - a[0] for a, b in zip(alone, alone[1:])]
                self.assertGreaterEqual(min(gaps), 0.9 if name == "429" else 0.18)  # the usual pace, or the one after a 429
                if name == "429":
                    self.assertGreaterEqual(alone[0][0] - self.api.asked[1][0], 1)  # Retry-After, for every call
                left = (self.worker._alone_until - datetime.now(timezone.utc)).total_seconds()
                self.assertGreater(left, (500 if name == "429" else ALONE_FOR) - 30)

    def test_a_slow_provider_is_asked_one_thing_at_a_time_then_together_again(self):
        from vega import worker as worker_mod

        self.queue("events", "lineups", "player_stats", "shots")
        with unittest.mock.patch.object(worker_mod, "AHEAD_SLOW", 0.1), unittest.mock.patch.object(worker_mod, "ALONE_FOR", 600):
            self.drain()
        self.assertEqual({now for _, _, now in self.api.asked[8:]}, {1})
        self.assertEqual((self.states(), len(self.asked()), len(set(self.asked()))), ({"done": 12}, 12, 12))
        self.worker._alone_until, self.api.most = datetime.now(timezone.utc), 0
        self.queue("momentum", "team_stats")
        self.drain()
        self.assertGreater(self.api.most, 1)

    def test_a_job_the_provider_never_answers_fails_as_it_did(self):
        self.queue("events", "lineups", keys=self.keys[:1])
        self.api.wrong = {f"/matches/{self.keys[0]}/events": [cut] * 9}
        self.client._jitter = lambda base: 0
        self.drain()
        self.assertEqual(self.db.execute("SELECT family::text, state::text, attempts, last_error_code FROM ops.fetch_jobs WHERE lane = 'details' ORDER BY id").fetchall(),
                         [("events", "pending", 1, "TRANSPORT_ERROR"), ("lineups", "done", 1, None)])
        self.assertEqual(self.asked().count(f"/matches/{self.keys[0]}/events"), 1 + 4)  # ahead, then the client's four attempts

    def test_what_is_held_goes_back_to_the_queue_when_the_process_stops(self):
        self.queue("events", "lineups", "player_stats", "shots")
        self.quiet(self.worker.step)
        self.assertGreater(self.states()["leased"], 1)
        stopping = []

        def written(job, run=self.worker.details):
            stopping.append(True)
            return run(job)

        with unittest.mock.patch.object(self.worker, "details", written):
            self.quiet(self.worker.run, stop=lambda: bool(stopping), plan_every=3600)
        self.assertEqual(self.states(), {"done": 2, "pending": 10})
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.fetch_jobs WHERE lane = 'details' AND state = 'pending' AND (attempts <> 0 OR lease_token IS NOT NULL)").fetchone()[0], 0)

    def leases(self):
        """Seconds left to each lease, by its job."""
        return dict(self.db.execute("SELECT id, extract(epoch FROM lease_until - clock_timestamp())::float FROM ops.fetch_jobs WHERE state = 'leased'").fetchall())

    def test_a_process_killed_leaves_its_jobs_a_minute_and_the_one_being_written_as_before(self):
        self.queue("events", "lineups", "player_stats", "shots")
        written = []

        def run(job, real=self.worker.details):
            written.append(self.leases().pop(job["id"]))
            return real(job)

        with unittest.mock.patch.object(self.worker, "details", run):
            self.quiet(self.worker.step)
            left = self.leases()
            self.assertGreater(len(left), 1)
            self.assertLessEqual(max(left.values()), 60)
            self.drain()
        self.assertGreater(min(written), 290)  # LEASE_SECONDS from its turn, however long it was held
        # Nothing else than the lease holds them: another process takes them a minute later.
        from vega.jobs import claim

        self.queue("momentum", "team_stats", "heatmaps")
        self.assertTrue(self.worker._read_ahead())
        later, taken = datetime.now(timezone.utc) + timedelta(seconds=61), 0
        while claim(self.db, "details", now=later):
            taken += 1
        self.assertEqual(taken, 9)

    def test_a_write_that_lasts_loses_none_of_the_jobs_after_it(self):
        # 61 s in one write (the calculator holding the match): the leases of those held have run out, nobody took them.
        self.queue("events", "lineups", "player_stats", "shots")
        self.quiet(self.worker.step)
        held = [job["id"] for job, _ in self.worker._held]
        self.assertGreater(len(held), 1)
        self.db.execute("UPDATE ops.fetch_jobs SET lease_until = now() - interval '1 second' WHERE id = ANY(%s)", (held,))
        for job, _ in self.worker._held:
            job["lease_until"] = datetime.now(timezone.utc) - timedelta(seconds=1)
        self.drain()
        self.assertEqual((self.states(), len(self.asked()), len(set(self.asked()))), ({"done": 12}, 12, 12))
        self.assertEqual(self.db.execute("SELECT max(attempts) FROM ops.fetch_jobs WHERE lane = 'details'").fetchone()[0], 1)

    def test_a_job_another_worker_took_meanwhile_is_left_to_it(self):
        from vega.jobs import ack, claim

        self.queue("events", "lineups", "player_stats", "shots")
        self.quiet(self.worker.step)
        held = [job["id"] for job, _ in self.worker._held]
        self.db.execute("UPDATE ops.fetch_jobs SET lease_until = now() - interval '1 second' WHERE id = ANY(%s)", (held,))
        taken = []
        while len(taken) < len(held):
            taken.append(claim(self.db, "details", now=datetime.now(timezone.utc)))
        self.assertLessEqual(set(held) - {job["id"] for job in taken}, set())
        ran = []
        with unittest.mock.patch.object(self.worker, "details", lambda job, real=self.worker.details: (ran.append(job["id"]), real(job))):
            self.drain()
        self.assertFalse(set(ran) & set(held))
        for job in taken:
            ack(self.db, job["id"], job["lease_token"])
        self.assertEqual(self.states(), {"done": 12})

    def test_nothing_is_asked_while_a_429_says_to_wait_not_even_the_calendar_held(self):
        from vega.jobs import enqueue

        self.queue("summary", keys=self.keys[:1], lane="score")
        day = "/date/" + self.kickoff.date().isoformat()
        enqueue(self.db, "score", "calendar", target_date=self.kickoff.date(), run_after=datetime.now(timezone.utc) - timedelta(seconds=30))
        first = "/matches/" + self.keys[0]
        self.api.wrong = {first: [lambda: (429, {"Retry-After": "1"}, b'{"error":{"code":"RATE_LIMIT_EXCEEDED"}}')]}
        while len(self.asked()) < 3:
            self.quiet(self.worker.step)
            time.sleep(0.05)
        self.assertEqual(self.asked(), [first, first, day])
        self.assertGreaterEqual(self.api.asked[1][0] - self.api.asked[0][0], 1)

    def test_nothing_is_held_when_the_planner_runs_or_an_event_is_read(self):
        # An event about a match whose job is claimed would be lost: enqueue_or_accelerate only moves a pending one.
        from vega import worker as worker_mod

        self.queue("events", "lineups", "player_stats", "shots")
        held, test = [], self

        class Events:
            def list_pending(self, limit=50):
                held.append(test.states().get("leased", 0))
                return []

        def plan(conn, now, *, slow):
            held.append(test.states().get("leased", 0))

        self.worker.webhook_queue, most = Events(), []
        step = self.worker.step

        def counted():
            worked = step()
            most.append(self.states().get("leased", 0))
            return worked

        with unittest.mock.patch.object(worker_mod.planner, "plan", plan), unittest.mock.patch.object(self.worker, "step", counted):
            self.quiet(self.worker.run, stop=lambda: self.states() == {"done": 12}, plan_every=0.1, webhook_every=0.02, idle_sleep=0.05)
        self.assertGreater(max(most), 1)
        self.assertGreater(len(held), 2)  # the first round's plan and events, then at least one while jobs were held
        self.assertEqual(set(held), {0})
        self.assertEqual(self.worker.done, 12)

    def test_a_result_is_read_ahead_and_a_calendar_runs_alone(self):
        from vega.jobs import enqueue

        self.queue("summary", lane="score")
        enqueue(self.db, "score", "calendar", target_date=self.kickoff.date(), run_after=datetime.now(timezone.utc) - timedelta(seconds=30))
        with unittest.mock.patch.object(self.worker, "calendar", side_effect=lambda job, run=self.worker.calendar: (self.assertFalse(self.worker._held), run(job))):
            self.drain()
        first = self.asked()[:4]
        self.assertEqual(first, [*("/matches/" + key for key in self.keys), "/date/" + self.kickoff.date().isoformat()])
        self.assertEqual(self.api.asked[3][2], 1)
        # The three results gave their matches' details, all read.
        self.assertEqual(self.db.execute("SELECT count(*) FROM core.matches WHERE status = 'finished'").fetchone()[0], 3)
        self.assertEqual((len(self.asked()), self.states()), (4 + 3 * 12, {"done": 4 + 3 * 12}))

    def test_a_match_whose_key_changed_meanwhile_is_asked_for_again(self):
        self.queue("events", "momentum", keys=self.keys[:1])
        self.assertTrue(self.worker._read_ahead())
        self.db.execute("UPDATE core.provider_ids SET provider_key = 'm_zzzzzz' WHERE provider_key = %s", (self.keys[0],))
        for suffix in ("/events", "/momentum"):
            self.api.routes["/matches/m_zzzzzz" + suffix] = self.api.routes[f"/matches/{self.keys[0]}{suffix}"]
        self.drain()
        self.assertEqual(self.asked()[2:], ["/matches/m_zzzzzz/events", "/matches/m_zzzzzz/momentum"])
        self.assertEqual(self.states(), {"done": 2})

    def test_two_workers_share_the_queue_and_the_pace(self):
        from vega.pitchapi import DbPacer, PitchClient
        from vega.store import Store, connect_local
        from vega.worker import Worker

        self.queue("events", "lineups", "player_stats", "shots", "momentum", "team_stats")
        other = connect_local(DSN)
        self.addCleanup(other.close)
        second = Worker(Store(other), PitchClient("pk_test_synthetic", interval=0.2, transport=self.api, pacer=DbPacer(other)),
                        lanes=("score", "details"), ahead_interval=0.05)
        thread = threading.Thread(target=lambda: [None for _ in iter(second.step, False)])
        with contextlib.redirect_stdout(io.StringIO()):
            thread.start()
            while self.worker.step():
                pass
            thread.join(30)
        self.assertEqual((self.states(), len(self.asked()), len(set(self.asked()))), ({"done": 18}, 18, 18))
        self.assertGreater(second.results[("shots", "ok")] + second.results[("events", "ok")], 0)
        starts = sorted(at for at, _, _ in self.api.asked)
        self.assertGreaterEqual((starts[-1] - starts[0]) / 17, 0.045)


if __name__ == "__main__":
    unittest.main()
