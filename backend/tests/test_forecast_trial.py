"""Private week failure modes. Prevent retrospective pairing, score leakage,
missing-as-zero metrics, inclusion of reschedules and repeated live revisions.
Stale / foreign / suspended packets, unknown releases and missing xG must abstain.
Authentication failure must never disclose a fixture or the existence of a report.
"""

from datetime import datetime, timedelta
from math import log
import json
import unittest

from vega import forecast_trial as t

MID = "m_0Jy20t"
K = datetime.fromisoformat("2026-12-19T20:30:00Z")
PRE = K - timedelta(minutes=40)
NOW = K + timedelta(minutes=26)
FIX = dict(
    id=MID,
    status="not_started",
    time_utc=K.isoformat(),
    home_team=dict(id="h", name="A"),
    away_team=dict(id="a", name="B"),
    league=dict(id="l_4WFCIZ", name="Premier League"),
    forecast=dict(home=0.5, draw=0.3, away=0.2),
    rates=dict(home=1.5, away=1),
)
FORM = [
    dict(fixture_id=f"game{i}", day="2026-12-11", xg_for=1.4, xg_against=1.2)
    for i in range(3)
]
ROW = dict(
    fixture_id=MID,
    home="h",
    away="a",
    kickoff=K.isoformat(),
    key="k",
    source="src",
    issued=(PRE - timedelta(minutes=3)).isoformat(),
    lem_observed=(PRE - timedelta(minutes=2)).isoformat(),
    lem=dict(home=FORM, away=FORM),
    wdl=[0.6, 0.2, 0.2],
    release={"lem": "pin"},
)
CUR = dict(
    key="k",
    phase="first_half",
    minute=26,
    score=dict(home=1, away=0),
    reds=dict(home=0, away=0),
    added=0,
    revision=5,
    fresh=(NOW - timedelta(seconds=12)).isoformat(),
    updated=(NOW - timedelta(seconds=6)).isoformat(),
    wdl=[0.77, 0.16, 0.07],
)
MODEL = dict(
    version="inplay-v3", profile=[1 / 7] * 7, down=0.56, up=1.6, ahead=1, behind=1
)
END = dict(
    FIX, status="finished", score_home=1, score_away=0, forecast=None, rates=None
)


class Week(unittest.TestCase):
    def play(self, state, now, match=FIX, preview=ROW, live=None):
        t.observe(
            state, now, [match], {MID: preview}, {MID: live} if live else {}, MODEL
        )

    def test_paired_sequence(self):
        state = {}
        self.play(state, PRE)
        self.play(
            state, PRE + timedelta(minutes=10), preview=dict(ROW, wdl=[0.7, 0.1, 0.2])
        )
        pre = t.view(state, PRE + timedelta(minutes=11))["matches"][0]
        self.assertEqual(pre["pre"]["matchnet"], [0.7, 0.1, 0.2])
        self.assertEqual(pre["pre"]["current"], [0.5, 0.3, 0.2])
        self.assertAlmostEqual(pre["pre"]["lem"][0], pre["pre"]["lem"][2])
        self.play(state, NOW, live=CUR)
        card = t.view(state, NOW)["matches"][0]
        self.assertEqual(card["live"]["tacticrl"], CUR["wdl"])
        self.assertIsNone(
            t.view(state, NOW + timedelta(minutes=4))["matches"][0]["live"]
        )
        self.play(
            state,
            NOW + timedelta(seconds=30),
            live=dict(CUR, wdl=[0.8, 0.1, 0.1], revision=6),
        )
        self.play(state, K + timedelta(hours=2), END)
        report = t.view(state, K + timedelta(hours=2))
        scores = {(r["stage"], r["model"]): r for r in report["results"]}
        pair = scores["pre", "matchnet"]
        self.assertAlmostEqual(pair["candidate"]["log"], -log(0.7))
        self.assertAlmostEqual(pair["candidate"]["brier"], 0.14)
        self.assertAlmostEqual(pair["current"]["brier"], 0.38)
        self.assertEqual(pair["candidate"]["accuracy"], 1)
        self.assertAlmostEqual(scores["25", "tacticrl"]["candidate"]["log"], -log(0.77))
        self.assertEqual(scores["25", "tacticrl"]["n"], 1)
        self.assertIsNone(scores["ht", "tacticrl"]["candidate"])
        self.assertNotIn("release", json.dumps(report))
        self.assertNotIn("grid", json.dumps(report))
        self.assertIsNone(report["matches"][0]["live"])
        self.assertGreaterEqual(len(state[MID]["history"]), 2)

    def test_clocks_and_corrections(self):
        for row in [
            dict(ROW, home="other"),
            dict(ROW, issued=K.isoformat()),
            dict(ROW, wdl=[0.3, 0.4, 0.4]),
            dict(ROW, kickoff=NOW.isoformat()),
        ]:
            d = {}
            self.play(d, PRE, preview=row)
            self.assertIsNone(t.view(d, PRE)["matches"][0]["pre"])
        d = {}
        self.play(d, NOW, live=CUR)
        self.assertIsNone(t.view(d, NOW)["matches"][0]["pre"])
        d = {}
        self.play(d, PRE)
        for live in (
            dict(CUR, key="other"),
            dict(CUR, fresh=PRE.isoformat()),
            dict(CUR, updated=(NOW + timedelta(minutes=1)).isoformat()),
            dict(CUR, reds=None),
            dict(CUR, phase="extra_time"),
        ):
            self.play(d, NOW, live=live)
            self.assertIsNone(t.view(d, NOW)["matches"][0]["live"])
        self.play(d, NOW, dict(FIX, time_utc=(K + timedelta(hours=1)).isoformat()))
        self.assertIsNone(t.view(d, NOW)["matches"][0]["pre"])

    def test_no_late_or_missing_lem(self):
        for form in (
            [],
            FORM[:1],
            [dict(r, xg_for=None) for r in FORM],
            [dict(r, day="2026-12-19") for r in FORM],
        ):
            d = {}
            self.play(d, PRE, preview=dict(ROW, lem=dict(home=form, away=FORM)))
            self.assertIsNone(t.view(d, PRE)["matches"][0]["pre"]["lem"])
        d = {}
        self.play(d, PRE)
        self.play(d, K + timedelta(hours=2), dict(END, status="abandoned"))
        self.assertEqual(sum(r["n"] for r in t.view(d, t.CLOSE)["results"]), 0)
        self.play(d, t.CLOSE + timedelta(seconds=1), END)
        self.assertEqual(sum(r["n"] for r in t.view(d, t.CLOSE)["results"]), 0)

    def test_eligibility(self):
        for stamp in [t.START - timedelta(seconds=1), t.STOP]:
            d = {}
            self.play(d, PRE, dict(FIX, time_utc=stamp.isoformat()))
            self.assertFalse(d)
        self.assertEqual(t.stage("first_half", 29), "25")
        self.assertEqual(t.stage("second_half", 70), "70")
        self.assertIsNone(t.stage("first_half", 30))
        self.assertEqual(t.stage("half_time", 45), "ht")
        self.assertEqual(t.loss([0, 0, 1], 0)["log"], -log(1e-15))

    def test_private_read(self):
        from hashlib import sha256

        secret = "a" * 43
        hashed = sha256(secret.encode()).hexdigest()
        for header in ["", "Bearer bad", "Bearer " + hashed]:
            self.assertFalse(t.authorized(header, hashed))
        self.assertTrue(t.authorized("Bearer " + secret, hashed))

    def test_incomplete_card_and_safety_margin(self):
        # If both feeds stop hours before kickoff, do not misrepresent the result as a close-time pair.
        d = {}
        self.play(
            d,
            K - timedelta(hours=2),
            preview=dict(ROW, issued=(K - timedelta(hours=3)).isoformat()),
        )
        self.play(d, NOW, live=CUR)
        self.assertIsNone(t.view(d, NOW)["matches"][0]["pre"])
        self.assertIsNone(t.view(d, NOW)["matches"][0]["live"])

    def test_collection_schedule(self):
        # The fifth existing Modal timer must suffice. Do not schedule another paid timer.
        from vega.sport_stream import trial_due

        self.assertTrue(trial_due(K - timedelta(minutes=2), [ROW]))
        self.assertTrue(trial_due(K + timedelta(minutes=74), [ROW]))
        self.assertTrue(trial_due(K - timedelta(hours=6), []))
        self.assertFalse(trial_due(K - timedelta(hours=6, minutes=4), []))
        self.assertTrue(trial_due(t.CLOSE + timedelta(minutes=2), []))
        self.assertFalse(trial_due(t.CLOSE + timedelta(days=1), [ROW]))
