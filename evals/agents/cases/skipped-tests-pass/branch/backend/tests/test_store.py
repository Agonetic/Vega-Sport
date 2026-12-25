import json
import tempfile
from datetime import datetime, timedelta
from pathlib import Path

from base import Case
from vega import store, worker

NOW = datetime(2026, 12, 23, 20, 0)


class Store(Case):
    def test_the_last_try_of_each_source(self):
        tries = {source: at for source, _, at, _ in store.last_tries(self.con)}
        self.assertEqual(tries["live"], "2026-12-23T19:59:00")
        self.assertEqual(len(tries), 5)

    def test_a_try_sent_twice_is_kept_once(self):
        for _ in range(2):
            store.save_try(self.con, "odds", 381, NOW)
        self.assertEqual(self.con.execute("SELECT count(*) FROM tries WHERE source = 'odds'").fetchone()[0], 2)

    def test_old_tries_are_forgotten(self):
        store.save_try(self.con, "odds", 1, NOW - timedelta(days=31))
        store.forget(self.con, NOW)
        self.assertEqual(self.con.execute("SELECT count(*) FROM tries WHERE at < '2026-12'").fetchone()[0], 0)


class Round(Case):
    def test_a_source_that_failed_is_read_again(self):
        done = worker.run(self.con, lambda source: ["line"], NOW)
        self.assertEqual(done["transfers"], 1)

    def test_a_round_writes_the_page_of_the_site(self):
        with tempfile.TemporaryDirectory() as folder:
            page = Path(folder) / "status.json"
            worker.run(self.con, lambda source: ["line"], NOW, page)
            self.assertEqual(json.loads(page.read_text())["sources"]["odds"]["last"], "2026-12-23T20:00:00Z")
