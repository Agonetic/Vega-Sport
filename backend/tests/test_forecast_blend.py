"""Private 50/50 blend of the public forecast and MatchNet before kickoff.

Failure modes written before the code. A pair captured at or after kickoff, or more
than an hour before it, must never be scored. A rescheduled, postponed, abandoned or
shoot-out match must not count. A settled match that has left the fetched calendar must
keep its score. A missing public forecast or MatchNet row must not create a pair. All
three forecasts must be scored on the same matches. Two forecasts that share no
possible result have no blend. Matches outside the test dates must be ignored.
"""

from datetime import timedelta
from math import log
import unittest

from test_forecast_trial import FIX, K, MID, ROW
from vega import forecast_blend as b

SHIFT = timedelta(days=14)
KICK = K + SHIFT
PRE = KICK - timedelta(minutes=20)
MATCH = dict(FIX, time_utc=KICK.isoformat())
PREVIEW = dict(
    ROW, kickoff=KICK.isoformat(), issued=(PRE - timedelta(minutes=3)).isoformat()
)
END = dict(MATCH, status="finished", score_home=1, score_away=0, forecast=None, rates=None)


class Blend(unittest.TestCase):
    def play(self, state, now, match=MATCH, preview=PREVIEW):
        b.observe(state, now, [match] if match else [], {MID: preview} if preview else {})

    def results(self, state):
        return {r["model"]: r for r in b.report(state)}

    def test_even_geometric_blend(self):
        p = b.blend([0.5, 0.3, 0.2], [0.6, 0.2, 0.2])
        for got, want in zip(p, (0.55178, 0.24676, 0.20146)):
            self.assertAlmostEqual(got, want, places=4)
        self.assertAlmostEqual(sum(p), 1)
        self.assertEqual(b.blend([0.5, 0.3, 0.2], [0.5, 0.3, 0.2]), [0.5, 0.3, 0.2])
        self.assertIsNone(b.blend([1, 0, 0], [0, 1, 0]))

    def test_pair_then_settle_on_the_same_match(self):
        state = {}
        self.play(state, PRE)
        self.play(state, KICK + timedelta(hours=2), END)
        rows = self.results(state)
        self.assertEqual(set(rows), {"matchnet", "blend"})
        self.assertEqual({r["n"] for r in rows.values()}, {1})
        self.assertAlmostEqual(rows["blend"]["candidate"]["log"], -log(0.55178), places=4)
        self.assertAlmostEqual(rows["blend"]["current"]["log"], -log(0.5))
        self.assertAlmostEqual(rows["matchnet"]["candidate"]["log"], -log(0.6))
        # The match leaves the fetched dates. A later correction inside them still counts.
        self.play(state, KICK + timedelta(days=9), None)
        self.assertEqual(self.results(state)["blend"]["n"], 1)
        self.play(state, KICK + timedelta(days=2), dict(END, score_away=3))
        self.assertAlmostEqual(self.results(state)["matchnet"]["candidate"]["log"], -log(0.2))

    def test_late_or_early_pairs_are_never_scored(self):
        early = dict(PREVIEW, issued=(KICK - timedelta(hours=3)).isoformat())
        for now, preview in (
            (KICK, PREVIEW),
            (KICK + timedelta(minutes=5), PREVIEW),
            (KICK - timedelta(minutes=61), early),
            (PRE, None),
            (PRE, dict(PREVIEW, home="other")),
            (PRE, dict(PREVIEW, issued=KICK.isoformat())),
        ):
            with self.subTest(now=now, preview=bool(preview)):
                state = {}
                self.play(state, now, preview=preview)
                self.play(state, KICK + timedelta(hours=2), END)
                self.assertEqual({r["n"] for r in b.report(state)}, {0})
        state = {}
        self.play(state, PRE, dict(MATCH, forecast=None))
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual({r["n"] for r in b.report(state)}, {0})

    def test_matches_that_do_not_count(self):
        moved = (KICK + timedelta(hours=1)).isoformat()
        for name, last in {
            "abandoned": dict(END, status="abandoned"),
            "postponed": dict(MATCH, status="postponed"),
            "moved": dict(END, time_utc=moved),
            "shoot-out": dict(END, score_penalty_home=4, score_penalty_away=3),
            "extra time": dict(END, has_playoff=True),
            "no score": dict(END, score_home=None),
        }.items():
            with self.subTest(name):
                state = {}
                self.play(state, PRE)
                self.play(state, KICK + timedelta(hours=2), last)
                self.assertEqual({r["n"] for r in b.report(state)}, {0})
        # An excluded match stays out, even if the feed later calls it finished.
        state = {}
        self.play(state, PRE)
        self.play(state, PRE + timedelta(minutes=5), dict(MATCH, status="postponed"))
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual({r["n"] for r in b.report(state)}, {0})

    def test_dates(self):
        for start in (b.START - timedelta(seconds=1), b.STOP):
            state = {}
            self.play(state, start - timedelta(minutes=20), dict(MATCH, time_utc=start.isoformat()))
            self.assertEqual(state, {})
        self.assertEqual({r["n"] for r in b.report({})}, {0})
