"""Private 50/50 blend of the public forecast and MatchNet before kickoff.

Failure modes written before the code. A pair captured at or after kickoff, or more
than an hour before it, must never be scored. A rescheduled, postponed, abandoned or
shoot-out match must not count. A settled match that has left the fetched calendar must
keep its score. A missing public forecast or MatchNet row must not create a pair. All
three forecasts must be scored on the same matches. Two forecasts that share no
possible result have no blend. Matches outside the test dates must be ignored.

The line-up forecast has its own sample: a match without one still counts for the original
pair, and one issued after the observation must not count at all. All line-up rows must
compare the same matches. The fitted weights stay frozen. The in-play comparison averages a
match's own checkpoints first, so a match seen often weighs no more than another, and it
drops matches that the ledger excludes or has not settled.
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
        self.assertEqual(set(rows), {"matchnet", "blend", "lineup", "lineup_blend", "lineup_fit"})
        self.assertEqual([rows[k]["n"] for k in ("matchnet", "blend", "lineup")], [1, 1, 0])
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

    def test_line_up_forecast_beside_the_original_pair(self):
        issued = (PRE - timedelta(minutes=1)).isoformat()
        ready = dict(PREVIEW, lineup=dict(wdl=[0.7, 0.2, 0.1], issued=issued))
        state = {}
        self.play(state, PRE, preview=ready)
        self.play(state, KICK + timedelta(hours=2), END)
        rows = self.results(state)
        self.assertEqual({r["n"] for r in rows.values()}, {1})
        self.assertAlmostEqual(rows["matchnet"]["candidate"]["log"], -log(0.6))
        self.assertAlmostEqual(rows["lineup"]["candidate"]["log"], -log(0.7))
        self.assertAlmostEqual(rows["lineup_blend"]["candidate"]["log"], -log(b.blend([0.5, 0.3, 0.2], [0.7, 0.2, 0.1])[0]))
        # Fitted weights, worked by hand on log odds against the draw.
        c, m = (log(5 / 3), log(2 / 3)), (log(3.5), log(0.5))
        home = 0.654999 * c[0] + 0.351873 * c[1] + 0.585698 * m[0] - 0.15697 * m[1] - 0.199036
        away = 0.392184 * c[0] + 0.690235 * c[1] - 0.107966 * m[0] + 0.570801 * m[1] - 0.235433
        want = 2.718281828459045**home / (1 + 2.718281828459045**home + 2.718281828459045**away)
        self.assertAlmostEqual(rows["lineup_fit"]["candidate"]["log"], -log(want))
        for bad in (
            dict(wdl=[0.7, 0.2, 0.1], issued=(PRE + timedelta(minutes=1)).isoformat()),
            dict(wdl=[0.7, 0.7, 0.1], issued=issued),
            None,
        ):
            state = {}
            self.play(state, PRE, preview=dict(PREVIEW, lineup=bad))
            self.play(state, KICK + timedelta(hours=2), END)
            self.assertEqual([self.results(state)[k]["n"] for k in ("matchnet", "lineup", "lineup_fit")], [1, 0, 0])
        self.assertIsNone(b.stack([1, 0, 0], [0.5, 0.3, 0.2]))

    def test_running_comparison_weighs_each_match_once(self):
        def match(score, **new):
            return dict(pre=None, score=score, excluded=False, absent=False, **new)

        seen = dict(current=[0.5, 0.3, 0.2], chances=[0.6, 0.2, 0.2])
        worse = dict(current=[0.5, 0.3, 0.2], chances=[0.4, 0.4, 0.2])
        state = {"a": match([1, 0]), "b": match([2, 0]), "c": match(None), "d": dict(match([1, 0]), excluded=True)}
        play = {"a": {"1": seen, "2": seen, "3": seen}, "b": {"4": worse}, "c": {"1": seen}, "d": {"1": seen}, "gone": {"1": seen}}
        out = b.running_report(state, play)
        self.assertEqual((out["n"], out["checkpoints"]), (2, 4))
        self.assertAlmostEqual(out["delta"], ((log(0.5) - log(0.6)) + (log(0.5) - log(0.4))) / 2)
        self.assertIsNone(out["interval"])
        empty = b.running_report({}, play)
        self.assertEqual((empty["n"], empty["delta"]), (0, None))
        many = {str(i): match([1, 0]) for i in range(6)}
        low, high = b.running_report(many, {k: {"1": seen} for k in many})["interval"]
        self.assertAlmostEqual(low, log(0.5) - log(0.6))
        self.assertAlmostEqual(high, low)

    def test_dates(self):
        for start in (b.START - timedelta(seconds=1), b.STOP):
            state = {}
            self.play(state, start - timedelta(minutes=20), dict(MATCH, time_utc=start.isoformat()))
            self.assertEqual(state, {})
        self.assertEqual({r["n"] for r in b.report({})}, {0})
