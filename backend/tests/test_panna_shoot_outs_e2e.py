"""The shoot-out, and extra time without a goal, end to end on PostgreSQL 18 (backend/vega/panna/FAILURE_MODES.md
section 25). Written before the implementation.

  VEGA_V2_PANNADATA_E2E_DSN=postgresql://postgres:postgres@127.0.0.1:55517/vega_v2_pannadata_e2e \\
    PYTHONPATH=backend:backend/tests python3 -m unittest -v test_panna_shoot_outs_e2e
"""

import contextlib
from datetime import timedelta
import io
import json

from test_panna_extra_time_e2e import CupFilesCase, card, goal, shot
from test_panna_halves_e2e import A, CARD, DSN, GOAL, H, MISS, TODAY


def kicks(match, order, minute=120, first=50, per_minute=1):
    """The kicks of a shoot-out: "H+" scored by the home side, "A-" missed by the away side."""
    return [shot(match, first + i, minute + i // per_minute, {"H": H, "A": A}[k[0]], f"{k[0].lower()}{1 + i // 2 % 3}", GOAL if k[1] == "+" else MISS, "Penalty")
            for i, k in enumerate(order.split())]


class ShootOutTest(CupFilesCase):
    GOALS = [goal("om", 20, H, "h1"), goal("om", 80, A, "a1")]
    SHOTS = [shot("om", 1, 20, H, "h1"), shot("om", 2, 80, A, "a1")]
    LEVEL = ((1, 1), (1, 1), (1, 1))  # extra time was played, without a goal
    AT_ONCE = ((1, 1), (1, 1), (None, None))  # the kicks followed the 90 minutes
    OTHER = [goal("other", 20, H, "h1")]  # a file for a night that says nothing of the match

    def shoot_out(self, mid):
        return self.db.execute("SELECT home_penalty_score, away_penalty_score FROM core.matches WHERE id = %s", (mid,)).fetchone()

    def first_source(self, key, score, order, minute=120, goals=(), **extra):
        """A match of the first source, its shots with their own periods; the archive of its events is `goals`: (minute, side, period)."""
        mid = self.match(key, score=score, source="pitchapi", **extra)
        self.key("match", key + "-p", mid, provider="pitchapi")
        self.db.execute("""INSERT INTO ops.family_provenance(match_id, family, provider)
                           SELECT %s, f::ops.fetch_family, 'pitchapi' FROM unnest(ARRAY['summary', 'events', 'shots']) f""", (mid,))
        for i, k in enumerate(order.split()):
            self.db.execute("""INSERT INTO core.shots(season_id, match_id, team_id, shot_no, period, minute, outcome, situation)
                               VALUES (2026, %s, %s, %s, 'penalties', %s, %s, 'penalty')""",
                            (mid, self.team[H if k[0] == "H" else A], 30 + i, minute and minute + i, "goal" if k[1] == "+" else "miss"))
        for i, (at, side, period) in enumerate(goals):
            self.db.execute("INSERT INTO core.match_events(season_id, match_id, team_id, seq, event_type, minute, period) VALUES (2026, %s, %s, %s, 'goal', %s, %s)",
                            (mid, self.team[side], i + 1, at, period))
        return mid

    def command(self, mode, *argv):
        from vega.panna.__main__ import main

        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(main(["--mode", mode, "--database-url", DSN, *argv]), 0)
        return json.loads(out.getvalue())

    def test_a_goalless_extra_time_and_its_shoot_out(self):
        """PN-190, PN-193, PN-194, PN-196: 1-1 after 120 minutes, 3-0 on kicks; a second night writes nothing."""
        mid = self.match("om", score=(1, 1))
        files = dict(fixtures=[self.file_row("om", (1, 1))], events=self.GOALS, shots=[*self.SHOTS, *kicks("om", "H+ A- H+ A- H+ A-")])
        self.sync(**files)
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((3, 0), self.LEVEL))
        self.assertEqual(self.game_states(), {H: (1, 60, 60, 0), A: (1, 0, 60, 60)})
        before = self.state(mid)[2]
        self.sync(fixtures=files["fixtures"], events=files["events"])  # a reload of shots gives its match a new version by itself
        self.assertEqual((self.shoot_out(mid), self.scores(mid), self.state(mid)[2]), ((3, 0), self.LEVEL, before))
        self.sync(**files)
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((3, 0), self.LEVEL))

    def test_a_shoot_out_right_after_the_90_minutes(self):
        """PN-193, PN-195: no extra time, so a card at 92 is in the second half; round by round after five."""
        mid = self.match("om", score=(1, 1))
        order = "A+ H+ A+ H+ A- H- A+ H+ A+ H+ A+ H+ A- H+"
        files = dict(events=[*self.GOALS, card("om", 92)], shots=[*self.SHOTS, *kicks("om", order, minute=96, per_minute=2)])
        self.sync(**files)
        self.sync(**files)
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((6, 5), self.AT_ONCE))
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(mid)][-1], (92, "second_half"))
        self.assertEqual(self.game_states(), {H: (1, 60, 33, 0), A: (1, 0, 33, 60)})

    def test_kicks_that_prove_no_end_leave_the_score_empty(self):
        """PN-191. Extra time stays proven: the kicks start at 120."""
        lists = {"scored": "H+ A+ H+ A+ H+ A+ H+", "long": "H+ A- H+ A- H+ A- H+", "twice": "H+ H+ A- H+ A- A- H+", "short": "H+ A+ H+ A+ H- A+ H+ A+"}
        mids = {k: self.match(k, score=(1, 1), days=10 + i) for i, k in enumerate(lists)}
        self.sync(events=[row for k in lists for row in (goal(k, 20, H, "h1"), goal(k, 80, A, "a1"))],
                  shots=[row for i, (k, order) in enumerate(lists.items())
                         for row in (shot(k, 100 * i + 1, 20, H, "h1"), shot(k, 100 * i + 2, 80, A, "a1"), *kicks(k, order, first=100 * i + 50))])
        self.assertEqual({k: (self.shoot_out(m), self.scores(m)) for k, m in mids.items()}, dict.fromkeys(lists, ((None, None), self.LEVEL)))

    def test_corrected_kicks_are_followed_and_a_decision_stands_alone(self):
        """PN-192, PN-196."""
        mid = self.match("om", score=(1, 1))
        night = lambda order, **more: self.sync(events=self.GOALS, shots=[*self.SHOTS, *(kicks("om", order) if order else [])], **more)  # noqa: E731
        night("H+ A- H+ A- H+ A-")
        night("H+ A- H+ A- H- A+ H+ A-")
        self.assertEqual(self.shoot_out(mid), (3, 1))
        night("")
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((None, None), self.as_filed(1, 1)))
        night("H+ A- H+ A- H+ A-")
        self.sync(fixtures=[self.file_row("om", (1, 0))], events=[goal("om", 20, H, "h1")])
        self.assertEqual((self.scores(mid)[0], self.scores(mid)[2]), ((1, 0), (None, None)))
        night("H+ A- H+ A- H+ A-", fixtures=[self.file_row("om", (1, 1))])
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((3, 0), self.LEVEL))
        self.sync(fixtures=[(*self.file_row("om", (3, 0)), "Awarded")])
        self.assertEqual((self.shoot_out(mid), self.scores(mid)), ((None, None), self.as_filed(3, 0)))

    def test_late_play_proves_a_goalless_extra_time_in_a_cup_only(self):
        """PN-194: a row from 112 in a cup, level, with every goal; or a raw row in extra time."""
        cases = {"om": (118, (1, 1), 2), "soon": (108, (1, 1), 2), "won": (118, (2, 1), 3), "short": (118, (1, 1), 1), "raw": (100, (1, 1), 2)}
        mids = {k: self.match(k, score=score, days=10 + i) for i, (k, (_m, score, _n)) in enumerate(cases.items())}
        events = [row for k, (minute, _s, n) in cases.items() for row in ([goal(k, 20, H, "h1"), goal(k, 80, A, "a1"), goal(k, 85, H, "h2")][:n] + [card(k, minute)])]
        self.ed, cup = self.league, self.ed
        mids["league"] = self.match("league", score=(1, 1), days=20)
        self.ed = cup
        self.sync(events=[*events, goal("league", 20, H, "h1"), goal("league", 80, A, "a1"), card("league", 118)],
                  raw=[("raw", 1, GOAL, 1, 20, 0, H, "h1"), ("raw", 2, GOAL, 2, 80, 0, A, "a1"), ("raw", 3, CARD, 3, 100, 0, H, "h4")])
        self.sync(events=[row for row in events if row[0] == "raw"])
        self.assertEqual({k: self.scores(m) for k, m in mids.items()},
                         {"om": self.LEVEL, "raw": self.LEVEL, "soon": self.as_filed(1, 1), "won": self.as_filed(2, 1), "short": self.as_filed(1, 1), "league": self.as_filed(1, 1)})

    def test_a_match_of_the_first_source(self):
        """PN-190, PN-192, PN-195: its score counts extra time; a given shoot-out stays; one without a minute says nothing of extra time."""
        won, at_once, given, unknown, no_goals = (
            self.first_source("won", (2, 2), "H+ A- H+ A- H+ A-", goals=[(20, H, "first_half"), (80, A, "second_half"), (100, H, "extra_time"), (118, A, "extra_time")]),
            self.first_source("at_once", (1, 1), "H- A+ H- A+ H- A+", minute=95, days=11),
            self.first_source("given", (1, 1), "H+ A- H+ A- H+ A-", days=12, home_penalty_score=5, away_penalty_score=4),
            self.first_source("unknown", (1, 1), "H+ A- H+ A- H+ A-", minute=None, days=13),
            self.first_source("no_goals", (1, 1), "H+ A- H+ A- H+ A-", days=14))
        old = self.first_source("old", (1, 1), "H+ A- H+ A- H+ A-", days=400)
        self.sync()  # a night without a new file
        self.assertEqual([self.shoot_out(m) for m in (won, at_once, given, unknown, no_goals, old)], [(3, 0), (0, 3), (5, 4), (3, 0), (3, 0), (None, None)])
        self.assertEqual([self.scores(m) for m in (won, at_once, unknown, no_goals)],
                         [((2, 2), (1, 1), (2, 2)), self.AT_ONCE, self.as_filed(1, 1), self.as_filed(1, 1)])
        before = self.state(won, at_once, given, unknown, no_goals)[2]
        self.sync(events=self.OTHER)
        self.assertEqual(self.state(won, at_once, given, unknown, no_goals)[2], before)
        self.assertEqual({k: self.command("repair-shoot-outs", "--dry-run")[k] for k in ("matches", "unproven")}, {"matches": 1, "unproven": 0})
        self.assertEqual((self.command("repair-shoot-outs")["matches"], self.shoot_out(old)), (1, (3, 0)))
        self.assertEqual(self.command("repair-shoot-outs")["matches"], 0)

    def test_an_empty_score_of_the_first_source_erases_nothing(self):
        """PN-192: a match read again after its shoot-out was deduced."""
        from vega.normalize import NormalizedFamily
        from vega.store import Store

        mid = self.first_source("won", (1, 1), "H+ A- H+ A- H+ A-")
        self.sync(events=self.OTHER)
        self.assertEqual(self.shoot_out(mid), (3, 0))
        for side in (H, A):
            self.key("team", side + "-p", self.team[side], provider="pitchapi")
        batch = NormalizedFamily(rows={"core.matches": [{
            "id": "won-p", "status": "finished", "home_team_id": H + "-p", "away_team_id": A + "-p", "match_date": TODAY - timedelta(days=10),
            "home_score": 1, "away_score": 1, "home_penalty_score": None, "away_penalty_score": None}]})
        Store(self.db).save_matches(batch, self.ed)
        self.assertEqual(self.shoot_out(mid), (3, 0))

    def test_a_goal_left_under_another_player_does_not_hide_the_score(self):
        """PN-197: h4 keeps a goal of the statistics that the file gives h2 (Vasas-Paks, 3 April 2024)."""
        mid = self.match("om", score=(1, 1))
        files = dict(events=[*self.GOALS, goal("om", 105, H, "h2"), card("om", 118)],
                     figures=[("om", H, "h1", 1.0, None, False), ("om", H, "h2", 1.0, None, False), ("om", A, "a1", 1.0, None, False)])
        self.db.execute("INSERT INTO core.player_match_stats(season_id, match_id, player_id, team_id, goals) VALUES (2026, %s, %s, %s, 1)", (mid, self.player["h4"], self.team[H]))
        self.sync(**files)
        self.assertEqual(self.scores(mid), ((2, 1), (1, 1), (2, 1)))

    def test_the_repair_of_the_matches_opta_alone_covers(self):
        """PN-198."""
        mid, late = self.match("om", score=(1, 1), days=400), self.match("late", score=(1, 1), days=401)
        self.sync(events=[*self.GOALS, goal("late", 20, H, "h1"), goal("late", 80, A, "a1"), card("late", 118)], shots=[*self.SHOTS, *kicks("om", "H+ A- H+ A- H+ A-")])
        self.db.execute("""UPDATE core.matches SET home_score_90 = NULL, away_score_90 = NULL, home_score_et = NULL, away_score_et = NULL,
                             home_penalty_score = NULL, away_penalty_score = NULL""")
        before = self.state(mid, late)
        dry = self.command("repair-opta-extra-time", "--dry-run")
        self.assertEqual((dry["matches"], dry["shoot_outs"], dry["goalless"], self.state(mid, late)), (2, 1, 2, before))
        self.assertEqual({k: v for k, v in self.command("repair-opta-extra-time").items() if k != "dry_run"}, {k: v for k, v in dry.items() if k != "dry_run"})
        self.assertEqual((self.shoot_out(mid), self.scores(mid), self.shoot_out(late), self.scores(late)), ((3, 0), self.LEVEL, (None, None), self.LEVEL))
        done = self.state(mid, late)
        self.assertEqual((self.command("repair-opta-extra-time")["matches"], self.state(mid, late)), (0, done))
