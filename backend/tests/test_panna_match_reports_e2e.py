"""The match reports of a second source, end to end on PostgreSQL 18 (backend/vega/panna/FAILURE_MODES.md section 24).

Written before the implementation. The provider's answers have the shape read on 24 December 2026
(/competition/BULP/fixtures?season=2024, /game/4646290); only the network is replaced.

  VEGA_V2_PANNADATA_E2E_DSN=postgresql://postgres:postgres@127.0.0.1:55641/vega_v2_pannadata_e2e \\
    PYTHONPATH=backend:backend/tests python3 -m unittest -v test_panna_match_reports_e2e
"""

import json
import unittest
from datetime import date, timedelta
from unittest import mock

from test_panna_halves_e2e import A, CARD, GOAL, H, MISS, TODAY, OptaFilesCase, raw_file  # noqa: F401
from vega import match_reports as mr
from vega import transfermarkt as tm

HOME, AWAY = "371", "208"
TYPES = {"goal": ("GOAL", 202), "own": ("GOAL", 206), "card": ("CARD", 301), "sub": ("SUBSTITUTE", 400), "in": ("SHOOTOUT", 601), "out": ("SHOOTOUT", 602)}


def listed(key, day, score=(1, 0), home=HOME, away=AWAY, ending="none", minutes=90, winner=None):
    return {"gameId": key, "id": key, "baseDetails": {"seasonId": 2026, "competitionId": "FR1", "date": {"dateTimeUTC": f"{day}T18:00:00+00:00"}},
            "extendedDetails": {"duration": minutes}, "homeClub": {"clubId": home}, "awayClub": {"clubId": away},
            "score": {"home": score[0], "away": score[1], "additionType": ending, "knockoutWinnerClubId": winner}, "isFinished": True}


def report(key, actions, score=(1, 0), minutes=90, ending="none", home=HOME, away=AWAY):
    """actions: (kind, home side?, minute, added time)."""
    return {"id": key, "homeClub": {"clubId": home}, "awayClub": {"clubId": away}, "extendedDetails": {"duration": minutes},
            "score": {"home": score[0], "away": score[1], "additionType": ending},
            "actions": [{"actionId": 77790, "minute": 90, "addedTime": 0, "type": "PLACEHOLDER"}, *(
                {"type": TYPES[kind][0], "actionId": TYPES[kind][1], "actionReasonId": 0, "clubId": home if side else away,
                 "minute": minute, "addedTime": added, "activePlayerId": "9"} for kind, side, minute, added in actions)]}


class Provider:
    """The provider's API: the answers by path, and what was asked."""

    def __init__(self, lists=None, games=None):
        self.lists, self.games, self.asked = lists or {}, games or {}, []

    def __call__(self, path, params=()):
        params, parts = dict(params), path.strip("/").split("/")
        data = None
        if parts[0] == "competition":
            self.asked.append(f"{parts[1]}:{params['season']}")
            if (key := self.asked[-1]) in self.lists:
                data = {"fixtures": [{"gameDay": 1, "games": self.lists[key]}]}
        elif parts[0] == "club" and parts[-1] == "fixtures":
            self.asked.append(f"{parts[1]}:{params['season']}")
            if (key := self.asked[-1]) in self.lists:
                data = {"games": self.lists[key]}
        elif parts[0] == "game":
            self.asked.append(parts[1])
            data = self.games.get(parts[1])
        return (404, {}, b"") if data is None else (200, {}, json.dumps({"success": True, "data": data}).encode())


class PureTest(unittest.TestCase):
    def test_two_candidate_halves_say_nothing(self):
        """PN-170, PN-171, PN-174."""
        from vega.panna.halves import Facts, Row

        facts = Facts(1, 2, at_90=(1, 0), final=(1, 0))
        goal = mr.Action("goal", True, 10, 0)
        ask = lambda minute, *actions, team=1, kind="yellow_card": mr.halves(  # noqa: E731
            [Row(kind, minute, None, team, 7)], [goal, *(mr.Action("substitution" if kind == "substitution" else "card", *a) for a in actions)], facts)[0]
        self.assertEqual(ask(47, (True, 45, 2)), "first_half")
        self.assertEqual(ask(47, (True, 45, 3)), "first_half")  # Opta 47:20, the report's 48th minute
        self.assertEqual(ask(47, (True, 48, 0)), "second_half")
        self.assertEqual(ask(93, (True, 90, 4)), "second_half")
        self.assertEqual(ask(93, (True, 93, 0)), "extra_time")
        self.assertIsNone(ask(47, (True, 45, 2), (True, 48, 0)))
        self.assertIsNone(ask(47, (False, 45, 2)))  # the other side's
        self.assertIsNone(ask(47, (True, 45, 5)))
        self.assertIsNone(ask(47, (True, 45, 2), kind="goal"))
        self.assertIsNone(ask(None, (True, 45, 2)))
        # A change made at the break is printed 46, at times 45, as one made in the 45th minute.
        self.assertIsNone(ask(45, (True, 45, 0), kind="substitution"))
        self.assertEqual(ask(45, (True, 46, 0), kind="substitution"), "second_half")
        self.assertEqual(ask(45, (True, 45, 1), kind="substitution"), "first_half")
        self.assertEqual(ask(45, (True, 45, 0)), "first_half")
        # A change at 90:00 is made before extra time, when there is one; the report prints 90 for both.
        self.assertEqual(ask(90, (True, 90, 0), kind="substitution"), "second_half")
        self.assertIsNone(ask(90, (True, 90, 0), (False, 105, 0), kind="substitution"))
        self.assertEqual(ask(90, (True, 90, 1), (False, 105, 0), kind="substitution"), "second_half")
        # Goals that are not our score: another match, an award, a thin report.
        self.assertEqual(mr.halves([Row("yellow_card", 47, None, 1, 7)], [mr.Action("card", True, 45, 2)], facts), [None])

    def test_an_own_goal_is_listed_with_the_side_it_counts_for(self):
        """PN-174: our row has the scorer's side."""
        from vega.panna.halves import Facts, Row

        facts, own = Facts(1, 2, at_90=(1, 0), final=(1, 0)), [mr.Action("goal", True, 45, 1, own=True)]
        self.assertEqual(mr.halves([Row("goal", 46, None, 2, 7)], own, facts), ["first_half"])
        self.assertEqual(mr.halves([Row("goal", 46, None, 1, 7)], own, facts), [None])

    def test_a_match_is_found_by_its_day_and_its_clubs(self):
        """PN-173."""
        day = date(2026, 9, 1)
        g = lambda key, d, home, away, hs=1, as_=0, minutes=90: mr.Game(key, day + timedelta(days=d), home, away, hs, as_, minutes, False, None)  # noqa: E731
        m = lambda mid, d, home, away, hs=1, as_=0: (mid, day + timedelta(days=d), home, away, hs, as_)  # noqa: E731
        both = {1: "371", 2: "208"}
        self.assertEqual(mr.pair([g("9", 0, "371", "208")], [m(5, 0, 1, 2)], both), {"9": 5})
        self.assertEqual(mr.pair([g("9", 1, "371", "208")], [m(5, 0, 1, 2)], both), {"9": 5})
        self.assertEqual(mr.pair([g("9", 2, "371", "208")], [m(5, 0, 1, 2)], both), {})
        self.assertEqual(mr.pair([g("9", 0, "208", "371")], [m(5, 0, 1, 2)], both), {})
        # One club known: the score must agree, unless the game went on after 90 minutes.
        self.assertEqual(mr.pair([g("9", 0, "371", "99")], [m(5, 0, 1, 2)], {1: "371"}), {"9": 5})
        self.assertEqual(mr.pair([g("9", 0, "371", "99", 2)], [m(5, 0, 1, 2)], {1: "371"}), {})
        self.assertEqual(mr.pair([g("9", 0, "371", "99", 2, minutes=120)], [m(5, 0, 1, 2, 1, 1)], {1: "371"}), {"9": 5})
        self.assertEqual(mr.pair([g("9", 0, "371", "99")], [m(5, 0, 1, 2)], both), {})  # the other one is known as 208
        self.assertEqual(mr.pair([g("9", 0, "371", "99")], [m(5, 0, 1, 2)], {}), {})
        self.assertEqual(mr.pair([g("9", 0, "371", "208"), g("8", 1, "371", "208")], [m(5, 0, 1, 2)], both), {"9": 5})
        # Clubs known by three results of the same day and score.
        games = [g(str(i), i * 7, "371", str(50 + i), i, 3) for i in range(1, 5)]
        ours = [m(i, i * 7, 1, 20 + i, i, 3) for i in range(1, 5)]
        self.assertEqual(mr.pair(games, ours, {}), {str(i): i for i in range(1, 5)})
        self.assertEqual(mr.pair(games[:2], ours[:2], {}), {})


class MatchReportsTest(OptaFilesCase):
    DAY = str(TODAY - timedelta(days=10))

    def setUp(self):
        super().setUp()
        for team, club in ((H, HOME), (A, AWAY)):
            self.key("team", club, self.team[team], "transfermarkt")
        limit = mock.patch.object(tm, "REPORTS_PER_HOUR", 1000)
        limit.start()
        self.addCleanup(limit.stop)

    def read(self, provider, turns=20):
        """The reader's own loop: plan, then a unit at a time. Its other pages (players, clubs) are not found here."""
        self.db.execute("UPDATE ops.transfermarkt_state SET planned_at = NULL")
        reader = tm.Reader(self.db, provider, interval=0, jitter=0, sleep=lambda s: None, log=lambda *a, **k: None)
        said = []
        for _ in range(turns):
            said.append(reader.step())
            if said[-1] == "idle":
                break
        return said

    def halves(self, mid):
        return [(kind, minute, period) for kind, minute, period, _p in self.events(mid)]

    def seen(self):
        return self.db.execute("""SELECT array_agg(match_id || ':' || seq || ':' || xmin::text ORDER BY match_id, seq) FROM core.match_events""").fetchone()[0]

    EVENTS = [("om", "goal", 47, 30, H, "h1", None), ("om", "yellow_card", 47, 10, H, "h2", None), ("om", "yellow_card", 47, 40, A, "a1", None),
              ("om", "yellow_card", 52, 0, A, "a2", None), ("om", "substitution", 50, 0, H, "h3", "h4")]
    ACTIONS = [("goal", True, 48, 0), ("card", True, 45, 3), ("card", False, 48, 0), ("sub", True, 45, 5)]
    BEFORE = [("goal", 47, None), ("yellow_card", 47, None), ("yellow_card", 47, None), ("substitution", 50, None), ("yellow_card", 52, None)]
    AFTER = [("yellow_card", 47, "first_half"), ("substitution", 50, "first_half"), ("goal", 47, "second_half"),
             ("yellow_card", 47, "second_half"), ("yellow_card", 52, None)]

    def provider(self, **kw):
        return Provider({"FR1:2026": [listed("4646290", self.DAY)]}, {"4646290": report("4646290", self.ACTIONS, **kw)})

    def test_a_report_gives_the_halves_the_files_leave_out(self):
        """PN-170, PN-172, PN-176, PN-177, PN-178, from the reader's queue to the next night's sync."""
        mid = self.match("om", score=(1, 0))
        shots = [("om", 1, 47, 30, H, "h1", GOAL), ("om", 2, 49, 0, H, "h2", MISS)]
        self.sync(events=self.EVENTS, shots=shots)
        self.assertCountEqual(self.halves(mid), self.BEFORE)
        provider = self.provider()
        self.read(provider)
        self.assertEqual([k for k in provider.asked if k in ("FR1:2026", "4646290")], ["FR1:2026", "4646290"])
        self.assertCountEqual(self.halves(mid), self.BEFORE)  # the reader never writes the events
        self.db.execute("DELETE FROM ops.dirty_scopes")
        self.sync(events=[("other", "goal", 3, 0, H, "h1", None)])
        self.assertEqual(self.halves(mid), self.AFTER)
        self.assertEqual({t for t, in self.db.execute("SELECT team_id FROM ops.dirty_scopes WHERE scope_kind = 'team_season'")}, set(self.team.values()))
        period = lambda: dict(self.db.execute("SELECT provider_shot_key, period::text FROM core.shots WHERE match_id = %s", (mid,)).fetchall())  # noqa: E731
        self.assertEqual(period(), {"1": "second_half", "2": None})
        # The whole file comes again the next night, and no row says anything else.
        facts = lambda: self.db.execute("SELECT seq, event_type, minute, period, team_id, player_id, is_own_goal FROM core.match_events WHERE match_id = %s ORDER BY seq", (mid,)).fetchall()  # noqa: E731
        held = facts()
        self.sync(events=self.EVENTS, shots=shots)
        self.assertEqual((self.halves(mid), facts(), period()), (self.AFTER, held, {"1": "second_half", "2": None}))
        provider.asked.clear()
        self.read(provider)
        self.assertNotIn("4646290", provider.asked)

    def test_a_night_without_a_new_file_applies_the_reports(self):
        """PN-177: the step does not depend on the files of the night."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        self.read(self.provider())
        self.sync()
        self.assertEqual(self.halves(mid), self.AFTER)

    def test_the_raw_file_comes_first(self):
        """PN-172."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        self.read(self.provider())
        self.sync(raw=[("om", 1, CARD, 2, 47, 10, H, "h2"), ("om", 2, GOAL, 1, 47, 30, H, "h1")])
        found = {(k, m, p): half for k, m, half, p in self.events(mid)}
        self.assertEqual((found[("yellow_card", 47, "h2")], found[("goal", 47, "h1")]), ("second_half", "first_half"))
        self.assertEqual(found[("yellow_card", 47, "a1")], "second_half")  # not in the raw file: the report's

    def test_only_the_matches_in_need_are_asked_for(self):
        """PN-175."""
        self.match("om", score=(1, 0))
        self.match("known", score=(1, 0), days=17)
        self.match("fresh", score=(1, 0), days=1)
        self.sync(events=[*self.EVENTS, ("known", "goal", 10, 0, H, "h1", None), ("known", "yellow_card", 80, 0, H, "h1", None),
                          ("fresh", "goal", 10, 0, H, "h1", None), ("fresh", "yellow_card", 48, 0, H, "h1", None)])
        games = {"FR1:2026": [listed("1", self.DAY), listed("2", TODAY - timedelta(days=17)), listed("3", TODAY - timedelta(days=1))]}
        provider = Provider(games, {k: report(k, self.ACTIONS) for k in "123"})
        self.read(provider)
        self.assertEqual([k for k in provider.asked if k in "123"], ["1"])
        self.assertEqual(self.db.execute("SELECT count(*), count(match_id) FROM ops.provider_games").fetchone(), (3, 3))

    def test_a_match_missing_from_the_list_is_looked_for_at_its_club(self):
        """PN-181: a play-off under another code; the list of the competition first, one club's then, once."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        provider = Provider({"FR1:2026": [listed("1", TODAY - timedelta(days=40), (3, 3))], f"{HOME}:2026": [listed("4646290", self.DAY)]},
                            {"4646290": report("4646290", self.ACTIONS)})
        self.read(provider)
        self.assertNotIn(f"{HOME}:2026", provider.asked)
        self.read(provider)
        self.assertEqual([k for k in provider.asked if k in ("FR1:2026", f"{HOME}:2026", "4646290")], ["FR1:2026", f"{HOME}:2026", "4646290"])
        self.sync(events=[("other", "goal", 3, 0, H, "h1", None)])
        self.assertEqual(self.halves(mid), self.AFTER)

    def test_a_competition_without_a_code_goes_by_its_clubs_at_once(self):
        """PN-181: the Israeli cup, whose code we do not know."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        provider = Provider({f"{HOME}:2026": [listed("4646290", self.DAY)]}, {"4646290": report("4646290", self.ACTIONS)})
        with mock.patch.dict(mr.CODES, {"Ligue_1": ()}):
            self.read(provider)
        self.assertEqual([k for k in provider.asked if k in ("FR1:2026", f"{HOME}:2026", "4646290")], [f"{HOME}:2026", "4646290"])
        self.sync(events=[("other", "goal", 3, 0, H, "h1", None)])
        self.assertEqual(self.halves(mid), self.AFTER)

    def test_goals_that_do_not_give_the_score_ask_for_a_report(self):
        """PN-175: a match without game states."""
        self.match("om", score=(2, 0))
        self.sync(events=[("om", "goal", 10, 0, H, "h1", None)])
        provider = Provider({"FR1:2026": [listed("7", self.DAY, (2, 0))]}, {"7": report("7", [("goal", True, 10, 0), ("goal", True, 88, 0)], (2, 0))})
        self.read(provider)
        self.assertIn("7", provider.asked)

    def test_a_report_of_another_score_is_not_used(self):
        """PN-174: abandoned, awarded, or another match."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        self.read(Provider({"FR1:2026": [listed("4646290", self.DAY)]}, {"4646290": report("4646290", self.ACTIONS[1:], (0, 0))}))
        self.sync(events=[("other", "goal", 3, 0, H, "h1", None)])
        self.assertCountEqual(self.halves(mid), self.BEFORE)

    def test_a_report_names_an_own_goal(self):
        """PN-180: 2-1, a1 against his side at 40; no shot nor figure says so. The nightly reload keeps the credit."""
        mid = self.match("om", score=(2, 1))
        events = [("om", "goal", 20, 0, H, "h1", None), ("om", "goal", 40, 0, A, "a1", None), ("om", "goal", 70, 0, A, "a2", None)]
        sides = lambda: [(m, {v: k for k, v in self.team.items()}[t], own) for m, t, own in self.db.execute(  # noqa: E731
            "SELECT minute, team_id, coalesce(is_own_goal, false) FROM core.match_events WHERE match_id = %s ORDER BY seq", (mid,))]
        self.sync(events=events)
        self.assertEqual(sides(), [(20, H, False), (40, A, False), (70, A, False)])
        provider = Provider({"FR1:2026": [listed("7", self.DAY, (2, 1))]},
                            {"7": report("7", [("goal", True, 21, 0), ("own", True, 41, 0), ("goal", False, 71, 0)], (2, 1))})
        self.read(provider)
        self.sync(events=[("other", "goal", 3, 0, H, "h1", None)])
        self.assertEqual(sides(), [(20, H, False), (40, H, True), (70, A, False)])
        self.sync(events=events)
        self.assertEqual(sides(), [(20, H, False), (40, H, True), (70, A, False)])

    def test_the_order_of_the_shots_gives_their_half(self):
        """PN-182."""
        mid, other = self.match("om", score=(0, 0)), self.match("two", score=(0, 0), days=20)
        shot = lambda m, ev, minute, second, team=H: (m, ev, minute, second, team, "h1" if team == H else "a1", MISS)  # noqa: E731
        rows = [shot("om", 9, 30, 0), shot("om", 8, 46, 50), shot("om", 3, 48, 5, A), shot("om", 7, 45, 40), shot("om", 2, 49, 0), shot("om", 1, 70, 0),
                shot("two", 11, 48, 0), shot("two", 12, 46, 0), shot("two", 13, 47, 0), shot("two", 14, 46, 30)]
        found = lambda m: {k: p for k, p in self.db.execute("SELECT provider_shot_key, period::text FROM core.shots WHERE match_id = %s", (m,))}  # noqa: E731
        for _night in (1, 2):
            self.sync(shots=rows)
            self.assertEqual(found(mid), {"9": "first_half", "8": "first_half", "3": "first_half", "7": "second_half", "2": "second_half", "1": "second_half"})
            self.assertEqual(set(found(other).values()), {None})
        # An old match, which the nightly sync does not load again, gets its halves from the same file.
        self.db.execute("UPDATE core.matches SET match_date = match_date - 400")
        self.db.execute("UPDATE core.shots SET period = NULL WHERE match_id = %s AND minute BETWEEN 45 AND 57", (mid,))
        self.sync(shots=rows)
        self.assertEqual((found(mid)["3"], found(mid)["7"]), ("first_half", "second_half"))

    def test_the_reports_are_off_until_asked_for_and_limited_by_the_hour(self):
        """PN-184: nothing by default; at the limit the other pages go on, and an hour later the reports do."""
        self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        ours = lambda: [k for k in provider.asked if k in ("FR1:2026", "4646290")]  # noqa: E731
        queued = lambda: self.db.execute("SELECT count(*) FROM ops.transfermarkt_reads WHERE kind IN ('fixtures', 'report')").fetchone()[0]  # noqa: E731
        provider = self.provider()
        with mock.patch.object(tm, "REPORTS_PER_HOUR", 0):
            self.read(provider)
        self.assertEqual((ours(), queued()), ([], 0))
        with mock.patch.object(tm, "REPORTS_PER_HOUR", 1):
            self.read(provider)
            self.assertEqual((ours(), queued()), (["FR1:2026"], 2))
            self.db.execute("UPDATE ops.transfermarkt_reads SET read_at = NULL, next_due_at = now() WHERE kind = 'squad' AND provider_key = '371:2026'")
            self.read(provider)
            self.assertEqual(ours(), ["FR1:2026"])
            self.assertIsNotNone(self.db.execute("SELECT read_at FROM ops.transfermarkt_reads WHERE kind = 'squad' AND provider_key = '371:2026'").fetchone()[0])
            self.db.execute("UPDATE ops.transfermarkt_reads SET read_at = read_at - interval '61 minutes' WHERE kind = 'fixtures'")
            self.read(provider)
            self.assertEqual(ours(), ["FR1:2026", "4646290"])
        # Turned off again: what is queued waits.
        self.db.execute("UPDATE ops.transfermarkt_reads SET read_at = NULL, next_due_at = now() WHERE kind = 'report'")
        with mock.patch.object(tm, "REPORTS_PER_HOUR", 0):
            self.read(provider)
        self.assertEqual(ours(), ["FR1:2026", "4646290"])

    def test_silence_is_a_refusal(self):
        """PN-183: five requests without an answer pause the reader; one answer starts the count again."""
        self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)

        def silent(path, params=()):
            asked.append(path)
            if len(asked) == 5:
                return 200, {}, json.dumps({"success": True, "data": {"fixtures": []}}).encode()
            raise tm.Failed("TRANSPORT_ERROR")

        asked, reader = [], tm.Reader(self.db, silent, interval=0, jitter=0, sleep=lambda s: None, log=lambda *a, **k: None)
        said = [reader.read("fixtures", [("FR1:2026", 1)]) for _ in range(10)]
        self.assertEqual(said, ["failed"] * 4 + ["ok"] + ["failed"] * 4 + ["blocked"])
        self.assertIsNotNone(self.db.execute("SELECT paused_until FROM ops.transfermarkt_state").fetchone()[0])

    def test_the_command_says_first_what_it_will_do(self):
        """PN-177: the same counts, nothing written by the dry run nor by a second run."""
        mid = self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        self.read(self.provider())
        held = self.seen()
        plan = mr.settle_match_reports(self.db, dry_run=True)
        self.assertEqual((self.seen(), plan["matches"], plan["events"]), (held, 1, 4), plan)
        done = mr.settle_match_reports(self.db)
        self.assertEqual({**done, "dry_run": True}, plan)
        self.assertEqual(self.halves(mid), self.AFTER)
        self.assertEqual(mr.settle_match_reports(self.db)["reports"], 0)

    def test_an_answer_of_another_form_writes_nothing(self):
        """PN-179."""
        self.match("om", score=(1, 0))
        self.sync(events=self.EVENTS)
        broken = self.provider()
        broken.games["4646290"].pop("actions")
        self.read(broken)
        self.assertEqual(self.db.execute("SELECT count(*) FROM ops.match_reports").fetchone()[0], 0)
        self.assertEqual(self.db.execute("SELECT error_code FROM ops.transfermarkt_reads WHERE kind = 'report'").fetchone()[0], "SCHEMA_CHANGED")
        broken.lists["FR1:2026"][0].pop("homeClub")
        with self.assertRaises(ValueError):
            mr.parse_games({"fixtures": [{"games": broken.lists["FR1:2026"]}]})

    def test_a_shoot_out_keeps_its_kicks_apart(self):
        """PN-174: 1-1, then 4-3 on penalties; the provider's total counts the kicks."""
        kicks = [("in", True, 90, 30)] * 4 + [("in", False, 90, 30)] * 3 + [("out", False, 90, 30)] * 2
        read = mr.parse_report(report("5", [("goal", True, 12, 0), ("goal", False, 30, 0), *kicks], (5, 4), 120, "after_shootout"))
        self.assertEqual((read.score, read.minutes, read.shoot_out, sum(a.kind == "kick" for a in read.actions)), ((1, 1), 120, True, 9))


del OptaFilesCase
if __name__ == "__main__":
    unittest.main()
