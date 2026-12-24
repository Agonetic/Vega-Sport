"""The score of an Opta match that went to extra time, end to end on PostgreSQL 18 (backend/vega/panna/FAILURE_MODES.md
section 23). Written before the implementation. `opta_fixtures.parquet` gives the score after 90 minutes.

  VEGA_V2_PANNADATA_E2E_DSN=postgresql://postgres:postgres@127.0.0.1:55517/vega_v2_pannadata_e2e \\
    PYTHONPATH=backend:backend/tests python3 -m unittest -v test_panna_extra_time_e2e
"""

import contextlib
from datetime import timedelta
import io
import json

from test_panna_halves_e2e import A, CARD, DSN, GOAL, H, MISS, TODAY, OptaFilesCase, figures_file


def goal(match, minute, team, player):
    return (match, "goal", minute, 0, team, player, None)


def card(match, minute, team=H, player="h4"):
    return (match, "yellow_card", minute, 0, team, player, None)


def shot(match, event, minute, team, player, kind=GOAL, how="OpenPlay", own=False):
    return (match, event, minute, 0, team, player, kind, how, own)


class CupFilesCase(OptaFilesCase):
    """The nightly files of a cup."""

    def setUp(self):
        super().setUp()
        one = lambda *a: self.db.execute(*a).fetchone()[0]  # noqa: E731
        cup = one("INSERT INTO core.competitions(name, country_code, kind) VALUES ('Test Cup', 'FRA', 'cup') RETURNING id")
        self.league, self.ed = self.ed, one("INSERT INTO core.competition_seasons(competition_id, season_id, is_current) VALUES (%s, 2026, true) RETURNING id", (cup,))
        self.key("competition", "Coupe_de_France", cup)

    def file_row(self, key, score, days=10, ht=(None, None)):
        return (key, TODAY - timedelta(days=days), H, A, score, ht, "Coupe_de_France")

    def scores(self, mid):
        """(final, after 90 minutes, after extra time)."""
        row = self.db.execute("SELECT home_score, away_score, home_score_90, away_score_90, home_score_et, away_score_et FROM core.matches WHERE id = %s", (mid,)).fetchone()
        return row[:2], row[2:4], row[4:]

    def as_filed(self, *score):
        return score, (None, None), (None, None)

    def game_states(self):
        from vega.calculator import refresh_game_states

        self.db.execute("UPDATE core.match_coverage SET events = 'ok', shots = 'ok'")
        refresh_game_states(self.db, self.ed, 2026)
        sides = {v: k for k, v in self.team.items()}
        return {sides[t]: tuple(rest) for t, *rest in self.db.execute(
            "SELECT team_id, matches, minutes_leading, minutes_level, minutes_trailing FROM agg.team_game_states WHERE competition_season_id = %s", (self.ed,))}


class ExtraTimeTest(CupFilesCase):
    # 1-1 after 90 minutes, 2-1 after extra time.
    EVENTS = [goal("om", 20, H, "h1"), goal("om", 80, A, "a1"), goal("om", 105, H, "h2"), card("om", 118)]
    WON = ((2, 1), (1, 1), (2, 1))
    # The scorers' figures, in rows the import leaves out of the statistics: they prove that no goal is an own goal.
    FIGURES = [("om", H, "h1", 1.0, None, False), ("om", H, "h2", 1.0, None, False), ("om", A, "a1", 1.0, None, False)]

    def test_a_match_won_in_extra_time_gets_its_score_and_its_game_states(self):
        """PN-150, PN-151, PN-155, through the nightly sync, fixtures first."""
        mid = self.match("om", score=(1, 1))
        self.db.execute("DELETE FROM ops.dirty_scopes")
        before = self.state(mid)[2]
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=self.EVENTS, figures=self.FIGURES)
        self.assertEqual(self.scores(mid), self.WON)
        self.assertEqual(self.game_states(), {H: (1, 75, 45, 0), A: (1, 0, 45, 75)})
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(mid)], [(20, "first_half"), (80, "second_half"), (105, "extra_time"), (118, "extra_time")])
        self.assertGreater(self.state(mid)[2], before)
        self.assertEqual({t for t, in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}, set(self.team.values()))

    def test_the_next_nights_change_nothing(self):
        """PN-153: the fixture file says 1-1 every night."""
        mid = self.match("om", score=(1, 1))
        files = {"fixtures": [self.file_row("om", (1, 1))], "events": self.EVENTS, "shots": [shot("om", 1, 20, H, "h1"), shot("om", 2, 80, A, "a1"), shot("om", 3, 105, H, "h2")]}
        self.sync(**files)
        self.assertEqual(self.scores(mid), self.WON)
        first, states = self.events(mid), self.game_states()
        self.sync(fixtures=files["fixtures"])
        revision = self.state(mid)[2]
        self.sync(fixtures=files["fixtures"])
        self.assertEqual((self.scores(mid), self.state(mid)[2]), (self.WON, revision))
        self.sync(**files)
        self.sync(events=files["events"])
        self.assertEqual((self.scores(mid), self.events(mid), self.game_states()), (self.WON, first, states))

    def test_a_correction_of_the_source_is_followed(self):
        """PN-153: the file's score changes; then the goal of extra time disappears."""
        mid = self.match("om", score=(1, 1))
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=self.EVENTS, figures=self.FIGURES)
        self.assertEqual(self.scores(mid), self.WON)
        # The away goal was not at 80 but at 95: 1-0 after 90 minutes, and the match cannot have gone on. Back to the file.
        self.sync(fixtures=[self.file_row("om", (1, 0))], events=[*self.EVENTS[:1], card("om", 88)])
        self.assertEqual(self.scores(mid), self.as_filed(1, 0))
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=self.EVENTS, figures=self.FIGURES)
        self.assertEqual(self.scores(mid), self.WON)
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=[*self.EVENTS[:2], card("om", 118)])
        self.assertEqual(self.scores(mid), self.as_filed(1, 1))

    def test_a_corrected_score_equal_to_the_deduced_one_is_still_a_change(self):
        """PN-153, PN-155: 2-1 after 90 minutes after all. The final score does not move, the match is read again."""
        mid = self.match("om", score=(1, 1))
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=self.EVENTS, figures=self.FIGURES)
        before = self.state(mid)[2]
        self.sync(fixtures=[self.file_row("om", (2, 1))])
        self.assertEqual(self.scores(mid), self.as_filed(2, 1))
        self.assertGreater(self.state(mid)[2], before)

    def test_a_match_awarded_afterwards_keeps_the_decision_alone(self):
        """PN-153, PN-154: won 2-1 in extra time, then given 0-3. The scores of the pitch must not stay beside it."""
        mid = self.match("om", score=(1, 1))
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=self.EVENTS, figures=self.FIGURES)
        self.assertEqual(self.scores(mid), self.WON)
        self.sync(fixtures=[(*self.file_row("om", (0, 3)), "Awarded")], events=self.EVENTS)
        self.assertEqual(self.scores(mid), self.as_filed(0, 3))

    def test_own_goals_are_turned_over_on_both_sides_of_the_90th_minute(self):
        """PN-151, PN-155: a1's own goal at 30 makes the 1-1; a2's at 100 wins it for the home side."""
        mid = self.match("om", score=(1, 1))
        rows = [goal("om", 30, A, "a1"), goal("om", 60, A, "a3"), goal("om", 100, A, "a2"), card("om", 117)]
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=rows)
        self.assertEqual(self.scores(mid), self.as_filed(1, 1))
        self.sync(shots=[shot("om", 1, 30, A, "a1", own=True), shot("om", 2, 60, A, "a3"), shot("om", 3, 100, A, "a2", own=True)])
        self.assertEqual(self.scores(mid), self.WON)
        self.assertEqual(self.db.execute("SELECT array_agg((team_id = %s)::text || is_own_goal ORDER BY seq) FROM core.match_events WHERE match_id = %s AND event_type = 'goal'",
                                         (self.team[H], mid)).fetchone()[0], ["truetrue", "falsefalse", "truetrue"])

    def test_the_late_events_are_placed_again_once_extra_time_is_known(self):
        """PN-155: a second leg, 1-0 after 90 minutes. The events stop at 99; the last shot, at 118, tells extra time."""
        mid = self.match("om", score=(1, 0))
        rows = [goal("om", 20, H, "h1"), card("om", 93), goal("om", 99, A, "a1")]
        self.sync(events=rows)
        self.assertEqual((self.scores(mid), self.events(mid)[1]), (self.as_filed(1, 0), ("yellow_card", 93, "second_half", "h4")))
        shots = [shot("om", 1, 20, H, "h1"), shot("om", 2, 99, A, "a1"), shot("om", 3, 118, H, "h2", MISS)]
        self.sync(shots=shots)
        told = [("goal", 20, "first_half", "h1"), ("yellow_card", 93, None, "h4"), ("goal", 99, "extra_time", "a1")]
        self.assertEqual((self.scores(mid), self.events(mid)), (((1, 1), (1, 0), (1, 1)), told))
        self.sync(events=rows, shots=shots)
        self.assertEqual(self.events(mid), told)

    def test_what_proves_nothing_changes_nothing(self):
        """PN-151, PN-154."""
        end = lambda key, minute=118: card(key, minute)  # noqa: E731
        cases = {
            "stoppage": ((1, 0), [goal("stoppage", 20, H, "h1"), goal("stoppage", 94, A, "a1"), end("stoppage", 96)], {}),
            "perhaps": ((1, 1), [goal("perhaps", 20, H, "h1"), goal("perhaps", 30, A, "a1"), goal("perhaps", 95, A, "a1"), end("perhaps", 99)], {}),
            "early": ((1, 0), [goal("early", 20, H, "h1"), goal("early", 60, A, "a1"), goal("early", 104, H, "h2"), end("early")], {}),
            "twice": ((1, 1), [goal("twice", 20, H, "h1"), goal("twice", 80, A, "a1"), goal("twice", 105, H, "h2"), goal("twice", 105, H, "h2"), end("twice")], {}),
            "sides": ((1, 1), [goal("sides", 20, H, "h1"), goal("sides", 30, H, "h2"), goal("sides", 104, A, "a1"), end("sides")], {}),
            "awarded": ((1, 1), [goal("awarded", 20, H, "h1"), goal("awarded", 80, A, "a1"), goal("awarded", 105, H, "h2"), end("awarded")], {"status": "awarded"}),
        }
        mids = {key: self.match(key, score=score, days=10 + i, **more) for i, (key, (score, _e, more)) in enumerate(cases.items())}
        self.sync(events=[row for _score, rows, _more in cases.values() for row in rows],
                  figures=[(key, side, who, float(sum(r[1] == "goal" and r[5] == who for r in rows)), None, False)
                           for key, (_s, rows, _m) in cases.items() for side, who in ((H, "h1"), (H, "h2"), (A, "a1"))])
        for key, mid in mids.items():
            self.assertEqual(self.scores(mid), self.as_filed(*cases[key][0]), key)

    def test_a_goal_that_only_the_player_figures_know_refuses_the_score(self):
        """PN-151: the players of a side have more goals than the events. Fewer say nothing: figures are often missing."""
        mid, fewer = self.match("om", score=(1, 1)), self.match("fewer", score=(1, 1), days=11)
        events = [*self.EVENTS, *[("fewer", *row[1:]) for row in self.EVENTS]]
        self.sync(events=events, figures=[*self.FIGURES, *[("fewer", *row[1:]) for row in self.FIGURES]])
        self.assertEqual((self.scores(mid), self.scores(fewer)), (self.WON, self.WON))
        self.sync(figures=[("om", H, "h1", 2.0, None), ("om", H, "h2", 1.0, None), ("om", A, "a1", 1.0, None), ("fewer", H, "h2", 1.0, None)])
        self.assertEqual((self.scores(mid), self.scores(fewer)), (self.as_filed(1, 1), self.WON))
        self.sync(events=events)
        self.assertEqual((self.scores(mid), self.scores(fewer)), (self.as_filed(1, 1), self.WON))

    def test_a_goal_of_extra_time_without_proof_of_its_side_keeps_the_file_score(self):
        """PN-157: nothing says whether h2 scored for his side at 105. His figures then do, or say the contrary."""
        mid, own = self.match("om", score=(1, 1)), self.match("own", score=(1, 1), days=11)
        events = [*self.EVENTS, *[("own", *row[1:]) for row in self.EVENTS]]
        self.sync(events=events)
        self.assertEqual((self.scores(mid), self.scores(own)), (self.as_filed(1, 1), self.as_filed(1, 1)))
        figures = [*self.FIGURES, ("own", H, "h1", 1.0, None, False), ("own", H, "h2", None, 1.0, False)]
        self.sync(figures=figures)
        lost = ((1, 2), (1, 1), (1, 2))
        self.assertEqual((self.scores(mid), self.scores(own)), (self.WON, lost))
        # Neither row is among the statistics of the match, and the next nights know it all the same.
        self.assertEqual(self.db.execute("SELECT count(*) FROM core.player_match_stats").fetchone()[0], 0)
        revisions = self.state(mid, own)[2]
        self.sync(events=events)
        self.sync(figures=figures)
        self.assertEqual((self.scores(mid), self.scores(own), self.state(mid, own)[2]), (self.WON, lost, revisions))

    def test_a_player_who_scored_on_both_sides(self):
        """PN-157: h2 has a goal and an own goal, both in extra time: only a shot tells them apart (Sheffield Wednesday, 18 May 2023)."""
        mid = self.match("om", score=(1, 1))
        events = [goal("om", 20, H, "h1"), goal("om", 80, A, "a1"), goal("om", 97, H, "h2"), goal("om", 111, H, "h2"), card("om", 118)]
        self.sync(events=events, figures=[("om", H, "h2", 1.0, 1.0, False)])
        self.assertEqual(self.scores(mid), self.as_filed(1, 1))
        self.sync(shots=[shot("om", 1, 111, H, "h2", own=True)])
        self.assertEqual(self.scores(mid), ((2, 2), (1, 1), (2, 2)))

    def test_the_repair_corrects_a_score_deduced_without_proof(self):
        """PN-157, PN-158: what production holds since 24 December 2026, once the figures of old matches are loaded."""
        from vega.panna.__main__ import main

        mid = self.match("om", score=(1, 1), days=400)
        self.sync(events=self.EVENTS)
        self.db.execute("""UPDATE core.matches SET home_score = 2, away_score = 1, home_score_90 = 1, away_score_90 = 1, home_score_et = 2, away_score_et = 1""")
        path = figures_file(self.dir / "opta_player_stats.parquet", [("om", H, "h1", 1.0, None, False), ("om", H, "h2", None, 1.0, False)])

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(main(["--database-url", DSN, *argv]), 0)
            return json.loads(out.getvalue())

        load = ("--mode", "load-opta-goal-figures", "--opta-player-stats", str(path))
        plan = run(*load, "--dry-run")
        self.assertEqual((plan["written"], plan["removed"], self.db.execute("SELECT count(*) FROM ops.opta_goal_figures").fetchone()[0]), (2, 0, 0), plan)
        self.assertEqual({**run(*load), "dry_run": True}, plan)
        self.assertEqual(self.scores(mid), self.WON)  # loading alone settles no old match
        self.assertEqual(run("--mode", "repair-opta-extra-time")["matches"], 1)
        self.assertEqual(self.scores(mid), ((1, 2), (1, 1), (1, 2)))
        self.assertEqual((run(*load)["written"], run("--mode", "repair-opta-extra-time")["matches"]), (0, 0))

    def test_the_figures_follow_the_file(self):
        """PN-158: a corrected figure, one that vanished, another match left alone; a second night writes nothing."""
        self.match("om", score=(1, 1)), self.match("other", score=(1, 0), days=400)
        held = lambda: self.db.execute("SELECT array_agg(match_id || ':' || player_id || ':' || goals || ':' || own_goals || ':' || xmin ORDER BY 1) FROM ops.opta_goal_figures").fetchone()[0]  # noqa: E731
        plain = lambda: {(self.names[p], g, o) for p, g, o in self.db.execute("SELECT player_id, goals, own_goals FROM ops.opta_goal_figures")}  # noqa: E731
        old = ("other", H, "h3", 1.0, None, False)
        self.sync(figures=[*self.FIGURES, old])
        first = held()
        self.assertEqual(plain(), {("h1", 1, 0), ("h2", 1, 0), ("a1", 1, 0), ("h3", 1, 0)})
        self.sync(figures=[*self.FIGURES, old])
        self.assertEqual(held(), first)
        self.sync(figures=[("om", H, "h1", 1.0, None, False), ("om", H, "h2", None, 1.0, False), ("om", A, "a1", None, None, False)])
        self.assertEqual(plain(), {("h1", 1, 0), ("h2", 0, 1), ("h3", 1, 0)})

    def test_the_nightly_import_leaves_old_matches_to_the_repair(self):
        """PN-158: their figures are kept, their scores wait."""
        old, recent = self.match("om", score=(1, 1), days=400), self.match("new", score=(1, 1))
        self.sync(events=[*self.EVENTS, *[("new", *row[1:]) for row in self.EVENTS]], figures=[("om", H, "h1", 1.0, None, False)])
        self.sync(figures=[*self.FIGURES, *[("new", *row[1:]) for row in self.FIGURES]])
        self.assertEqual((self.scores(old), self.scores(recent)), (self.as_filed(1, 1), self.WON))
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.opta_goal_figures WHERE match_id = %s", (old,)).fetchone()[0], 3)

    def test_the_score_of_another_source_is_not_judged(self):
        """PN-154: a cup's own source gave 2-1 after extra time; Opta's goals prove nothing here."""
        mid = self.match("om", score=(2, 1), home_score_90=1, away_score_90=1, home_score_et=2, away_score_et=1, source="openligadb")
        self.sync(events=self.EVENTS)
        self.assertEqual(self.scores(mid), self.WON)

    def test_the_first_source_keeps_its_score(self):
        """PN-154: it says 1-1 and is not contradicted; and where it gave the final score, nothing is left to deduce."""
        ours, told = self.match("om", score=(1, 1)), self.match("told", score=(2, 1), days=11, home_score_90=1, away_score_90=1)
        for mid, key in ((ours, "p1"), (told, "p2")):
            self.key("match", key, mid, provider="pitchapi")
        self.db.execute("INSERT INTO ops.family_provenance(match_id, family, provider) VALUES (%s, 'summary', 'pitchapi')", (ours,))
        self.sync(events=[*self.EVENTS, *[("told", *row[1:]) for row in self.EVENTS]], figures=self.FIGURES)
        self.assertEqual(self.scores(ours), self.as_filed(1, 1))
        self.assertEqual(self.scores(told), ((2, 1), (1, 1), (None, None)))

    def test_a_shoot_out_kick_filed_as_a_goal_is_no_goal(self):
        """PN-152, PN-194: 1-1, the goals of extra time level it at 2-2 or there are none; the kicks come after."""
        kicks = lambda key, first: [shot(key, first + i, 120 + i // 4, side, who, kind, "Penalty") for i, (side, who, kind) in enumerate((  # noqa: E731
            (H, "h1", GOAL), (A, "a1", GOAL), (H, "h2", GOAL), (A, "a2", MISS), (H, "h3", GOAL), (A, "a3", MISS)))]
        final, real = self.match("om", score=(1, 1)), self.match("real", score=(1, 1), days=11)
        base = lambda key: [goal(key, 20, H, "h1"), goal(key, 80, A, "a1"), card(key, 115)]  # noqa: E731
        self.sync(events=[*base("om"), goal("om", 120, H, "h1"), goal("om", 120, A, "a1"), goal("om", 120, H, "h2"),
                          *base("real"), goal("real", 100, H, "h2"), goal("real", 119, A, "a3")],
                  shots=[shot("om", 1, 20, H, "h1"), shot("om", 2, 80, A, "a1"), *kicks("om", 10),
                         shot("real", 31, 20, H, "h1"), shot("real", 32, 80, A, "a1"), shot("real", 33, 100, H, "h2"), shot("real", 34, 119, A, "a3"), *kicks("real", 40)])
        self.assertEqual(self.scores(final), ((1, 1), (1, 1), (1, 1)))
        self.assertEqual(self.scores(real), ((2, 2), (1, 1), (2, 2)))

    def test_the_raw_file_says_which_goals_are_in_extra_time(self):
        """PN-151: 95 is second-half stoppage time and 94 extra time (Genemuiden-Willem II, 30 October 2024)."""
        mid = self.match("om", score=(1, 1))
        rows = [goal("om", 20, H, "h1"), goal("om", 95, A, "a1"), goal("om", 94, A, "a2"), card("om", 116)]
        raw = [("om", 1, GOAL, 1, 20, 0, H, "h1"), ("om", 2, GOAL, 2, 95, 0, A, "a1"), ("om", 3, GOAL, 3, 94, 0, A, "a2"), ("om", 4, CARD, 4, 116, 0, H, "h4")]
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=rows, raw=raw, figures=[("om", A, "a1", 1.0, None, False), ("om", A, "a2", 1.0, None, False)])
        self.sync(fixtures=[self.file_row("om", (1, 1))], events=rows)
        self.assertEqual(self.scores(mid), ((1, 2), (1, 1), (1, 2)))
        self.assertEqual([(m, p) for _t, m, p, _w in self.events(mid)], [(20, "first_half"), (95, "second_half"), (94, "extra_time"), (116, "extra_time")])

    def test_the_repair_counts_then_corrects_then_writes_nothing(self):
        """PN-156, by the documented command."""
        from vega.panna.__main__ import main

        mids = {k: self.match(k, score=s, days=d) for k, s, d in (("om", (1, 1), 400), ("clean", (1, 0), 401), ("sides", (1, 1), 402))}
        self.sync(events=[*self.EVENTS, goal("clean", 20, H, "h1"), goal("sides", 20, H, "h1"), goal("sides", 30, H, "h2"), goal("sides", 104, A, "a1"), card("sides", 118)], figures=self.FIGURES)
        self.db.execute("""UPDATE core.matches SET home_score = coalesce(home_score_90, home_score), away_score = coalesce(away_score_90, away_score),
                             home_score_90 = NULL, away_score_90 = NULL, home_score_et = NULL, away_score_et = NULL""")
        self.db.execute("DELETE FROM ops.dirty_scopes")
        everything = list(mids.values())

        def run(*argv):
            out = io.StringIO()
            with contextlib.redirect_stdout(out):
                self.assertEqual(main(["--mode", "repair-opta-extra-time", "--database-url", DSN, *argv]), 0)
            return json.loads(out.getvalue())

        before = self.state(*everything)
        plan = run("--dry-run")
        self.assertEqual((self.state(*everything), self.scores(mids["om"])), (before, self.as_filed(1, 1)))
        self.assertEqual({k: plan[k] for k in ("matches_read", "matches", "goals", "unproven")}, {"matches_read": 3, "matches": 1, "goals": 1, "unproven": 1}, plan)
        self.assertEqual({**run(), "dry_run": True}, plan)
        self.assertEqual([self.scores(m) for m in everything], [self.WON, self.as_filed(1, 0), self.as_filed(1, 1)])
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.dirty_scopes WHERE scope_kind = 'team_season'").fetchone()[0], 2)
        after = self.state(*everything)
        self.assertEqual((run()["matches"], self.state(*everything)), (0, after))
        self.assertEqual(self.game_states()[H][0], 2)
