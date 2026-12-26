import unittest
from datetime import datetime, timedelta

from vega import feeds, worker

NOW = datetime(2026, 12, 23, 20, 0)


class Worker(unittest.TestCase):
    def test_first_round_reads_everything(self):
        self.assertEqual(worker.turn({}, set(), NOW), list(feeds.EVERY))

    def test_a_failed_source_waits_two_hours(self):
        last = {source: NOW for source in feeds.EVERY}
        self.assertNotIn("transfers", worker.turn(last, {"transfers"}, NOW + timedelta(minutes=90)))
        self.assertIn("transfers", worker.turn(last, {"transfers"}, NOW + timedelta(hours=2)))

    def test_a_silent_source_does_not_stop_the_round(self):
        def read(source):
            if source == "odds":
                raise OSError("timed out")
            return ["line"]

        self.assertEqual(worker.read_all(["live", "odds", "injuries"], read, NOW), {"live": 1, "odds": None, "injuries": 1})

    def test_an_evening_of_rounds(self):
        last, reads = {}, {}
        for minutes in range(0, 240, 5):
            now = NOW + timedelta(minutes=minutes)
            for source in worker.read_all(worker.turn(last, set(), now), lambda source: ["line"], now):
                last[source] = now
                reads[source] = reads.get(source, 0) + 1
        self.assertEqual(reads, {"live": 48, "lineups": 16, "odds": 4, "injuries": 2, "transfers": 1})
