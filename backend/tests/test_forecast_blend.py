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

The goals come from a second public read, the match's own forecast. A failed, foreign or
malformed answer must cost only the goals, never the pair, and must leave its cause in the
log. A failed one keeps the last good read. A grid that does not give the published chances
must be refused. Three goals are over 2.5 and two are not, whoever scores them. Only matches
in their last hour may be read.

The public list keeps the chances from before the confirmed line-ups. A line-up row must be
compared with the public forecast that knows the elevens, never with that list. Without it the
match leaves the line-up rows and stays in the others. A malformed one must not cost the goals
of the plain forecast. The site never withdraws it, so an older copy without it must not erase
it. When MatchNet's own line-up forecast is withdrawn, the match leaves the line-up rows. A
ledger written before this change must still be readable.
"""

import contextlib
from datetime import timedelta
import io
import json
from math import log, sqrt
import unittest
from unittest.mock import patch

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


def grid(size, cells):
    rows = [[0.0] * size for _ in range(size)]
    for (home, away), p in cells.items():
        rows[home][away] = p
    return rows


# Chances of three goals or more: 0.3 for the public forecast, 0.4 once it knows the elevens, 0.6 for MatchNet.
PLAIN = dict(home=0.5, draw=0.3, away=0.2, grid=grid(6, {(1, 0): 0.35, (2, 1): 0.15, (0, 0): 0.2, (2, 2): 0.1, (0, 1): 0.15, (1, 2): 0.05}))
ELEVENS = dict(home=0.6, draw=0.25, away=0.15, grid=grid(6, {(1, 0): 0.3, (3, 1): 0.3, (1, 1): 0.25, (0, 1): 0.05, (0, 5): 0.1}))
PUBLIC = dict(match=MID, forecast=PLAIN, lineups=dict(forecast=ELEVENS), model={})
FULL = dict(
    PREVIEW,
    issued=(PRE - timedelta(minutes=30)).isoformat(),
    grid=grid(17, {(2, 0): 0.25, (2, 1): 0.35, (1, 1): 0.05, (2, 2): 0.15, (0, 2): 0.1, (1, 2): 0.1}),
    lineup=dict(wdl=[0.7, 0.2, 0.1], over=0.5, issued=(PRE - timedelta(minutes=30)).isoformat()),
)
RESULT = ("matchnet", "blend")
GOALS = ("matchnet_over", "blend_over")
LINEUP = ("lineup", "lineup_blend", "lineup_fit")
LINEUP_GOALS = ("lineup_over", "lineup_blend_over")


class Blend(unittest.TestCase):
    def play(self, state, now, match=MATCH, preview=PREVIEW, public=None):
        games = [match] if match else []
        answer = TimeoutError() if public is None else [public]
        with patch.object(b, "fetch", side_effect=answer), contextlib.redirect_stdout(io.StringIO()):
            found = b.details(games, now)
        b.observe(state, now, games, {MID: preview} if preview else {}, found)

    def counts(self, state):
        rows = self.results(state)
        return [{rows[k]["n"] for k in names} for names in (RESULT, GOALS, LINEUP, LINEUP_GOALS)]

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
        self.assertEqual(set(rows), {*RESULT, *GOALS, *LINEUP, *LINEUP_GOALS})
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

    def test_goals_on_the_same_match(self):
        for (home, away), side in (((2, 1), 0), ((0, 3), 0), ((4, 0), 0), ((1, 1), 1), ((1, 0), 1), ((0, 0), 1)):
            with self.subTest(home=home, away=away):
                state = {}
                self.play(state, PRE, preview=FULL, public=PUBLIC)
                self.play(state, KICK + timedelta(hours=2), dict(END, score_home=home, score_away=away))
                rows = self.results(state)
                self.assertEqual({r["n"] for r in rows.values()}, {1})
                even, elevens = sqrt(0.3 * 0.6), sqrt(0.4 * 0.5)
                for name, public, over in (
                    ("matchnet_over", 0.3, 0.6),
                    ("blend_over", 0.3, even / (even + sqrt(0.7 * 0.4))),
                    ("lineup_over", 0.4, 0.5),
                    ("lineup_blend_over", 0.4, elevens / (elevens + sqrt(0.6 * 0.5))),
                ):
                    row, chance = rows[name], abs(side - over)
                    self.assertAlmostEqual(row["candidate"]["log"], -log(chance), msg=name)
                    self.assertAlmostEqual(row["candidate"]["brier"], 2 * (1 - chance) ** 2, msg=name)
                    self.assertAlmostEqual(row["current"]["log"], -log(abs(side - public)), msg=name)
        self.assertEqual([rows[k]["reference"] for k in GOALS + LINEUP_GOALS], ["current_over"] * 2 + ["current_lineup_over"] * 2)

    def test_an_unusable_public_read_costs_only_the_goals(self):
        def with_grid(cells):
            return dict(PUBLIC, forecast=dict(PLAIN, grid=cells), lineups=None)

        for name, public in {
            "failed": None,
            "empty": {},
            "another match": dict(PUBLIC, match="m_other1"),
            "no grid": with_grid(None),
            "short grid": with_grid(PLAIN["grid"][:5]),
            "short row": with_grid(PLAIN["grid"][:5] + [[0.0]]),
            "text": with_grid(PLAIN["grid"][:5] + [["0"] * 6]),
            "transposed": with_grid([list(row) for row in zip(*PLAIN["grid"])]),
            "negative": with_grid(grid(6, {(1, 0): 1.2, (2, 1): -0.7, (0, 0): 0.3, (0, 1): 0.2})),
            "mass lost": with_grid([[p if (i, j) != (0, 1) else 0.1 for j, p in enumerate(row)] for i, row in enumerate(PLAIN["grid"])]),
            "no chances": dict(PUBLIC, forecast=dict(PLAIN, draw=None), lineups=None),
        }.items():
            with self.subTest(name):
                state = {}
                self.play(state, PRE, preview=FULL, public=public)
                self.play(state, KICK + timedelta(hours=2), END)
                self.assertEqual(self.counts(state), [{1}, {0}, {0}, {0}])
        # Each half of the answer stands alone.
        state = {}
        self.play(state, PRE, preview=FULL, public=dict(PUBLIC, lineups=dict(forecast=dict(ELEVENS, grid=None))))
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual(self.counts(state), [{1}, {1}, {0}, {0}])
        # The goals also need MatchNet's own grid, and a line-up forecast that gives them.
        state = {}
        self.play(state, PRE, preview=dict(FULL, grid=None, lineup=dict(FULL["lineup"], over=None)), public=PUBLIC)
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual(self.counts(state), [{1}, {0}, {1}, {0}])

    def test_a_failed_read_keeps_the_last_good_one(self):
        state = {}
        first = PRE - timedelta(minutes=15)
        self.play(state, first, preview=FULL, public=PUBLIC)
        self.play(state, PRE, preview=FULL, public=None)
        pre = state[MID]["pre"]
        self.assertEqual((pre["at"], pre["public_at"]), (PRE.isoformat(), first.isoformat()))
        self.assertEqual([round(v, 9) for v in pre["matchnet_rates"]], [1.65, 1.1])
        self.assertEqual(json.loads(json.dumps(state, allow_nan=False)), state)
        # An older copy from the cache, then MatchNet's line-up forecast withdrawn.
        later = PRE + timedelta(minutes=5)
        self.play(state, later, preview=FULL, public=dict(PUBLIC, lineups=None))
        self.assertEqual(state[MID]["pre"]["public_at"], later.isoformat())
        withdrawn = json.loads(json.dumps(state))
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual(self.counts(state), [{1}] * 4)
        self.play(withdrawn, later, preview={k: v for k, v in FULL.items() if k != "lineup"}, public=PUBLIC)
        self.play(withdrawn, KICK + timedelta(hours=2), END)
        self.assertEqual(self.counts(withdrawn), [{1}, {1}, {0}, {0}])

    def test_a_ledger_from_before_the_goals(self):
        old = dict(at=PRE.isoformat(), current=[0.5, 0.3, 0.2], matchnet=[0.6, 0.2, 0.2], blend=[0.55, 0.25, 0.2])
        old.update(lineup=[0.7, 0.2, 0.1], lineup_blend=[0.6, 0.25, 0.15], lineup_fit=[0.6, 0.25, 0.15])
        state = {MID: dict(identity=["h", "a", KICK.isoformat()], league="Premier League", pre=old, score=None, excluded=False, absent=False)}
        self.play(state, KICK + timedelta(hours=2), END)
        self.assertEqual(self.counts(state), [{1}, {0}, {0}, {0}])

    def test_only_the_last_hour_is_read(self):
        soon = {"m_due": 20, "m_edge": 60, "m_down": 30, "m_early": 61, "m_started": 0, "m_past": -5}
        games = [dict(id=k, status="not_started", time_utc=(PRE + timedelta(minutes=v)).isoformat()) for k, v in soon.items()]
        games += [dict(games[0], id="m_off", status="postponed"), dict(games[0], id="m_undated", time_utc=None)]

        def answer(mid):
            if mid == "m_down":
                raise TimeoutError("timed out")
            return dict(PUBLIC, match=mid)

        output = io.StringIO()
        with patch.object(b, "fetch", side_effect=answer) as read, contextlib.redirect_stdout(output):
            found = b.details(games, PRE)
        self.assertEqual({k for k, v in found.items() if v}, {"m_due", "m_edge"})
        self.assertEqual({c.args[0] for c in read.call_args_list}, {"m_due", "m_edge", "m_down"})
        self.assertEqual(output.getvalue(), "Public forecast unavailable m_down TimeoutError timed out\n")
        with patch.object(b, "urlopen") as opened:
            opened.return_value.__enter__.return_value = io.StringIO(json.dumps(PUBLIC))
            self.assertEqual(b.fetch(MID), PUBLIC)
        self.assertEqual(opened.call_args.args[0], b.API.removesuffix("fixtures") + "forecasts/match?match=" + MID)

    def test_line_up_forecast_beside_the_original_pair(self):
        issued = (PRE - timedelta(minutes=1)).isoformat()
        ready = dict(PREVIEW, lineup=dict(wdl=[0.7, 0.2, 0.1], issued=issued))
        state = {}
        self.play(state, PRE, preview=ready, public=PUBLIC)
        self.play(state, KICK + timedelta(hours=2), END)
        rows = self.results(state)
        self.assertEqual({rows[k]["n"] for k in RESULT + LINEUP}, {1})
        self.assertAlmostEqual(rows["matchnet"]["candidate"]["log"], -log(0.6))
        self.assertAlmostEqual(rows["matchnet"]["current"]["log"], -log(0.5))
        self.assertAlmostEqual(rows["lineup"]["candidate"]["log"], -log(0.7))
        # Against the public forecast that knows the elevens (0.6), not the list's (0.5).
        for name in LINEUP:
            self.assertAlmostEqual(rows[name]["current"]["log"], -log(0.6))
            self.assertEqual(rows[name]["reference"], "current_lineup")
        self.assertAlmostEqual(rows["lineup_blend"]["candidate"]["log"], -log(b.blend([0.6, 0.25, 0.15], [0.7, 0.2, 0.1])[0]))
        # Fitted weights, worked by hand on log odds against the draw. They keep the input they were fitted on.
        c, m = (log(5 / 3), log(2 / 3)), (log(3.5), log(0.5))
        home = 0.654999 * c[0] + 0.351873 * c[1] + 0.585698 * m[0] - 0.15697 * m[1] - 0.199036
        away = 0.392184 * c[0] + 0.690235 * c[1] - 0.107966 * m[0] + 0.570801 * m[1] - 0.235433
        want = 2.718281828459045**home / (1 + 2.718281828459045**home + 2.718281828459045**away)
        self.assertAlmostEqual(rows["lineup_fit"]["candidate"]["log"], -log(want))
        for bad in (
            dict(wdl=[0.7, 0.2, 0.1], issued=(PRE + timedelta(minutes=1)).isoformat()),
            dict(wdl=[0.7, 0.7, 0.1], issued=issued),
            # No fitted forecast from a chance of zero. The three rows must keep the same matches.
            dict(wdl=[0.8, 0.2, 0.0], issued=issued),
            None,
        ):
            state = {}
            self.play(state, PRE, preview=dict(PREVIEW, lineup=bad), public=PUBLIC)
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
