"""Confirmed line-ups for the private MatchNet forecast, from the public API to the worker's row.

Failure modes written before the code. An unconfirmed, short, duplicated or foreign eleven
must never reach the model. A starter without exactly one Opta identity must withhold the
line-up forecast, never guess a namesake. Accents, initials and short names must still match.
A shirt number separates namesakes but never links two different names. With the same shirt, a
spelling variant of the surname is the same player. Without it, never. Exactly one goalkeeper
starts per side. Nothing may be issued at or after kickoff. A changed eleven or a new history
needs a new forecast, an unchanged one must not call the model again. The original forecast,
its grid and its key must never change. An older scorer's answer must be refused.
"""

import copy
from datetime import timedelta
import unittest

from test_sport_stream import F, MID, NOW, R, STATE
from vega import sport_lineup as lineup

HOME, AWAY = F["home_team"]["id"], F["away_team"]["id"]
NAMES = "Keeper Núñez Ødegaard Son Silva Costa Kane Rice Saka Trossard Gyökeres".split()
ROLES = ["Goalkeeper"] + ["Defender"] * 4 + ["Midfielder"] * 3 + ["Striker"] * 3
GRID = [[0.0] * 17 for _ in range(17)]
GRID[0][1], GRID[1][1], GRID[2][0] = 0.2, 0.2, 0.6


def key(side, i):
    return f"{side}{i:02d}" + "0" * 20


def side(prefix, team):
    return dict(
        confirmed=True,
        starters=[
            dict(name=f"P. {n}", player_id=f"p_{prefix}{i}", position_id=11 if i == 0 else 64, shirt_number=str(i + 1), pitch_x=0.5)
            for i, n in enumerate(NAMES)
        ],
    )


PAYLOAD = dict(match_id=MID, home_team=dict(id=HOME), away_team=dict(id=AWAY), home=side("h", HOME), away=side("a", AWAY))
ROSTER = {
    t: {key(t, i): [f"Paul {n}", i + 1, ROLES[i]] for i, n in enumerate(NAMES)} for t in "ha"
}
READY = dict(STATE, roster=ROSTER)
KICK = NOW + timedelta(hours=1)
ROW = dict(fixture_id=MID, opta_id=R["match_id"], home=HOME, away=AWAY, kickoff=KICK.isoformat(), key="k", grid=GRID, wdl=[0.6, 0.2, 0.2], day=F["date"])


class Lineup(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.answer = dict(grid=GRID, method="rolling_xi", registered=False, completed=0)

    def invoke(self, model, req):
        self.assertEqual((model, req["mode"]), ("matchnet", "preview"))
        self.calls.append(req["input"])
        return dict(output=dict(self.answer, match_id=req["input"]["match_id"]))

    def forecast(self, payload=PAYLOAD, state=READY, row=ROW, clock=lambda: NOW):
        return lineup.forecast(dict(F, time_utc=KICK.isoformat()), row, state, payload, self.invoke, clock)

    def broken(self, edit):
        p = copy.deepcopy(PAYLOAD)
        edit(p)
        return p

    def test_delivery(self):
        before = copy.deepcopy(ROW)
        out = self.forecast()
        self.assertEqual([round(p, 9) for p in out["wdl"]], [0.6, 0.2, 0.2])
        self.assertEqual(out["over"], 0)
        self.assertEqual(ROW, before)
        sent = self.calls[0]
        self.assertEqual(sent["h_starters"], [[key("h", i), ROLES[i]] for i in range(11)])
        self.assertEqual(sent["a_starters"][0], [key("a", 0), "Goalkeeper"])
        self.assertEqual(sent["xi_published"], NOW.isoformat())
        self.assertNotIn("forecast", sent)
        # The same eleven and history never call the model twice. A swap or new history does.
        again = self.forecast(row=dict(ROW, lineup=out))
        self.assertEqual((again, len(self.calls)), (out, 1))
        # A forecast from a worker that did not keep the goals is asked again.
        old = {k: v for k, v in out.items() if k != "over"}
        self.assertEqual(self.forecast(row=dict(ROW, lineup=old)), out)
        self.assertEqual(len(self.calls), 2)
        self.forecast(row=dict(ROW, key="new history", lineup=out))
        roster = copy.deepcopy(ROSTER)
        roster["h"][key("h", 30)] = ["Late Change", 30, "Striker"]
        swap = self.broken(lambda p: p["home"]["starters"][10].update(name="L. Change", shirt_number="30"))
        self.forecast(swap, dict(READY, roster=roster), dict(ROW, lineup=out))
        self.assertEqual(len(self.calls), 4)

    def test_goals_of_the_line_up_grid(self):
        grid = [[0.0] * 17 for _ in range(17)]
        grid[2][1], grid[0][3], grid[2][0], grid[1][1] = 0.4, 0.1, 0.2, 0.3
        self.answer["grid"] = grid
        self.assertAlmostEqual(self.forecast()["over"], 0.5)

    def test_unusable_line_ups(self):
        def start(p, i=1, **new):
            p["home"]["starters"][i].update(new)

        for code, edit in {
            "unconfirmed": lambda p: p["away"].update(confirmed=False),
            "incomplete": lambda p: p["home"]["starters"].pop(),
            "foreign": lambda p: p.update(match_id="m_other"),
            "foreign ": lambda p: p.update(home_team=dict(id=AWAY), away_team=dict(id=HOME)),
            "unknown_player": lambda p: start(p, name="Total Stranger"),
            "unknown_player ": lambda p: start(p, name=None),
            "unknown_player  ": lambda p: start(p, 2, name="P. Núñez"),
            "goalkeeper": lambda p: start(p, 0, position_id=64),
            "goalkeeper ": lambda p: start(p, 3, position_id=11),
        }.items():
            with self.subTest(code), self.assertRaises(lineup.LineupGap) as caught:
                self.forecast(self.broken(edit))
            self.assertEqual(str(caught.exception), code.strip())
        for payload, state, code in ((None, READY, "unpublished"), (PAYLOAD, STATE, "no_roster")):
            with self.assertRaises(lineup.LineupGap) as caught:
                self.forecast(payload, state)
            self.assertEqual(str(caught.exception), code)
        self.assertFalse(self.calls)

    def test_identities(self):
        squad = {
            "a": ["Gabriel Magalhães", 6, "Defender"],
            "b": ["Gabriel Jesus", 9, "Striker"],
            "c": ["Martin Ødegaard", 8, "Midfielder"],
            "d": ["Heung-Min Son", 7, "Striker"],
            "e": ["Bernardo Silva", 20, "Midfielder"],
            "f": ["Thiago Silva", 3, "Defender"],
            "g": ["Vitinha", 17, "Midfielder"],
            "h": ["C. Laabidi", 15, "Midfielder"],
            "i": ["E. Ndicka", 5, "Defender"],
            "j": ["I. Ba", 55, "Defender"],
            "k": ["A. Njoya", 29, "Goalkeeper"],
            "l": ["J. Diaz", 4, "Defender"],
            "m": ["M. Diaz Costa", 40, "Defender"],
        }
        for name, shirt, want in (
            ("Gabriel", "6", "a"),
            ("Gabriel", "9", "b"),
            ("Gabriel", None, None),
            ("Gabriel", "44", None),
            ("M. Odegaard", "8", "c"),
            ("Son Heung-Min", None, "d"),
            ("Silva", "3", "f"),
            ("B. Silva", None, "e"),
            ("Bernardo Mota Silva", "20", "e"),
            ("Vitinha", "99", "g"),
            ("Someone Else", "17", None),
            ("", "17", None),
            ("Chiheb Labidi", "15", "h"),
            ("Chiheb Labidi", "16", None),
            ("Chiheb Labidi", None, None),
            ("Evan N'Dicka", "5", "i"),
            ("Evan N’Dicka", None, "i"),
            ("Ibrahima Ba", "55", "j"),
            ("Ibrahima Ba", "5", None),
            ("Njoya Kader", "29", "k"),
            ("Joel Diaz", "4", "l"),
            ("Joe Dias", "4", None),  # one letter of four is not a spelling variant
            ("J. Dial", "40", None),
            ("Victor", "17", None),
        ):
            with self.subTest(name=name, shirt=shirt):
                self.assertEqual(lineup.identify(name, shirt, squad), want)

    def test_a_first_start_takes_its_role_from_the_pitch(self):
        roster = copy.deepcopy(ROSTER)
        for i in (4, 7, 10):
            roster["h"][key("h", i)][2] = "Substitute"
        payload = copy.deepcopy(PAYLOAD)
        for i, x in ((4, 0.29), (7, 0.49), (10, 0.87)):
            payload["home"]["starters"][i]["pitch_x"] = x
        self.forecast(payload, dict(READY, roster=roster))
        sent = self.calls[0]["h_starters"]
        self.assertEqual([sent[i][1] for i in (4, 7, 10)], ["Defender", "Midfielder", "Striker"])

    def test_never_late_and_never_from_an_older_scorer(self):
        times = iter([NOW, KICK])
        self.assertIsNone(self.forecast(clock=lambda: next(times)))
        self.calls.clear()
        self.assertIsNone(self.forecast(clock=lambda: KICK))
        self.assertFalse(self.calls)
        for bad in (dict(method="rolling_no_xi"), dict(registered=True), dict(completed=4), dict(grid=[[1.0]])):
            self.answer = dict(grid=GRID, method="rolling_xi", registered=False, completed=0) | bad
            with self.subTest(bad), self.assertRaises(ValueError):
                self.forecast()


if __name__ == "__main__":
    unittest.main()
