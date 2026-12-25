"""The homes everyone opens, kept ready (migration 270, docs/audits/2026-12-25/FAILURE_MODES_HOME_READ.md, sections B to D).

Every five minutes the calculator asks the read API for each of the scopes it keeps (GET /api/ops/home-snapshots/{n}, behind
the status page's key), one scope a pass: four homes, then the summary of the big clubs (FAILURE_MODES_EUROPE_SUMMARY.md). The
API answers that what is held stays, two light reads, or gives the home it has just read live, which is written here. The API
reads, this only writes: the worker's image holds none of the API's files (GH158-a), and a kept home is made by the code that
will serve it.

Off without V2_READ_API_ORIGIN and V2_OPS_KEY (worker.yaml). A failure leaves the rows as they are: the API serves one only
while it is current, and reads every other home live.
"""
from datetime import timedelta
import os
import time

from .sources import SourceError
from .sources.http import json_getter

# A round starts this long after the one before; within it, the next scope at one of the calculator's next passes.
ROUND_SECONDS = 300
NEXT_SECONDS = 5
# A scope the read API fails to read is asked again a round later, then after two, four, and every six (half an hour): each
# failure counts in the alarm on its 5xx (alerts.yaml).
MAX_ROUNDS_APART = 6
# The calculator waits for one answer at most this long (the read API's own limit is 8 s a statement).
TIMEOUT_SECONDS = 15
# An answer holds one home, 1 MiB at most (home.mjs), written as JSON in JSON.
MAX_BYTES = 3 * 1024 * 1024
MAX_SCOPES = 5
# Those of the API that has not answered yet: the homes.
HOMES = 4
# The rows of a release no longer deployed.
KEEP_FORMS = timedelta(days=2)


def settings():
    """The read API's origin and the key, None when either is missing. The key never leaves over plain HTTP."""
    origin, key = os.environ.get("V2_READ_API_ORIGIN", "").rstrip("/"), os.environ.get("V2_OPS_KEY", "")
    return (origin, key) if origin.startswith("https://") and key else None


def write(conn, answer):
    """One answer of the API: True when a home was written, False when the one held is still the current one.

    Never back in time, by the API's clock: two workers may cross (a Deploy), an answer may come late.
    """
    held = {name: answer.get(name) for name in ("key", "form", "version", "at", "body")}
    if held["body"] is None:
        conn.execute(
            """UPDATE agg.home_snapshots SET validated_at = %(at)s
               WHERE scope_key = %(key)s AND form = %(form)s AND version = %(version)s AND validated_at < %(at)s""",
            held,
        )
        return False
    return conn.execute(
        """INSERT INTO agg.home_snapshots AS h (scope_key, form, version, read_at, validated_at, body)
           VALUES (%(key)s, %(form)s, %(version)s, %(at)s, %(at)s, %(body)s)
           ON CONFLICT (scope_key, form) DO UPDATE
             SET version = EXCLUDED.version, read_at = EXCLUDED.read_at, validated_at = EXCLUDED.validated_at, body = EXCLUDED.body
             WHERE h.validated_at < EXCLUDED.validated_at AND (h.version, h.read_at) IS DISTINCT FROM (EXCLUDED.version, EXCLUDED.read_at)""",
        held,
    ).rowcount > 0


def keeper():
    """What the calculator holds: off, a keeper that nothing is ever due for."""
    known = settings()
    held = Keeper(json_getter(interval=0, retries=0, timeout=TIMEOUT_SECONDS), *(known or (None, None)))
    held.due = held.due if known else float("inf")
    return held


class Keeper:
    """Which scope is next, and when."""

    def __init__(self, get, origin, key, *, clock=time.monotonic):
        self.get, self.origin, self.key, self.clock = get, origin, key, clock
        self.index, self.due, self.started = 0, float("-inf"), None
        self.failures, self.rounds_off = [0] * MAX_SCOPES, [0] * MAX_SCOPES
        self.scopes = HOMES  # as many as the last answer said

    def step(self, conn):
        """The next scope when it is due: "written", "current", or None when nothing was. An error is raised once the
        next scope is planned, so that a scope that fails takes neither the others nor its own next turn."""
        now = self.clock()
        if now < self.due:
            return None
        index = self.index
        if index == 0:
            self.started = now
        self._plan(index + 1 < self.scopes)
        if self.rounds_off[index]:
            self.rounds_off[index] -= 1
            return None
        # No transaction is open while the API answers.
        try:
            answer = self.get(f"{self.origin}/api/ops/home-snapshots/{index}", headers={"X-Vega-Ops-Key": self.key}, max_bytes=MAX_BYTES)
        except SourceError as error:
            # Without the route (a Deploy under way), it reads nothing: the next round is soon enough.
            if error.code != "HTTP_404":
                self.failures[index] += 1
                self.rounds_off[index] = min(2 ** (self.failures[index] - 1), MAX_ROUNDS_APART) - 1
            raise
        self.failures[index] = 0
        self.scopes = min(int(answer["scopes"]), MAX_SCOPES)
        if index + 1 >= self.scopes:
            self._plan(False)
        done = "written" if write(conn, answer) else "current"
        if index == 0:
            conn.execute("DELETE FROM agg.home_snapshots WHERE form <> %s AND validated_at < now() - %s", (answer["form"], KEEP_FORMS))
        return done

    def _plan(self, more):
        self.index = self.index + 1 if more else 0
        self.due = self.clock() + NEXT_SECONDS if more else self.started + ROUND_SECONDS
