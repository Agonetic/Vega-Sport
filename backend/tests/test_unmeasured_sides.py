"""A side the source did not follow is not graded (docs/calculs/09-audit-2026-11/FAILURE_MODES.md § 93, written before
these tests; the user, 23 Dec 2026: « Ne plus noter les joueurs sans données suffisantes »).

SplitTest reads made-up rows. UnmeasuredSidesTest builds a disposable base: the two leagues of test_grades_on_arrival
(award years 2025 and 2026, eight clubs) and, beside them, the matches of UEFA's qualifying rounds as the source sends
them: line-ups, minutes and goals, expected goals of 0, no action. BLANK leaves the touches blank (2026/2027), SCORERS
writes one touch per goal or assist (2021 to 2025), HALF follows one side only, ALONE is played by two clubs seen nowhere
else. The control is the same base ranked without those rows: every other grade must be the same.
"""

from copy import deepcopy
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import unittest
from urllib.parse import urlparse

from template_base import fresh
from test_grades_on_arrival import NOW, SQUAD, STATS, TEAMS, edition, match, pairs, player_row

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

try:
    import psycopg
except ImportError:
    psycopg = None

from vega import power

DSN = os.environ.get("VEGA_V2_GRADES_TEST_DSN")
REASON = "no_observed_actions"
BLANK, SCORERS, HALF, ALONE, LATE = 2200, 1200, 2201, 2202, 2203
LONERS = (21, 22)  # the two clubs of ALONE
SWITCH = 1530  # club 15's player with a slot in BLANK only


def row(match_id=1, team=1, player=1, minutes=90.0, **values):
    return {"match_id": match_id, "team_id": team, "player_id": player, "minutes_played": minutes, **values}


def side(match_id, team, touches, minutes=90.0, **values):
    return [row(match_id, team, team * 100 + n, minutes, touches=t, **values) for n, t in enumerate(touches)]


def players(rows):
    return sorted(r["player_id"] for r in rows)


class SplitTest(unittest.TestCase):
    def test_93a_a_side_without_an_action_is_set_aside(self):
        followed, not_followed = side(1, 1, [60.0] * 11), side(1, 2, [None] * 11, npxg=0.0, xa=0.0, np_goals=0.0, assists=0.0)
        kept, dropped = power.split_measured(followed + not_followed)
        self.assertEqual((players(kept), players(dropped)), (players(followed), players(not_followed)))

    def test_93b_a_touch_per_goal_does_not_make_a_side_measured(self):
        rows = side(1, 1, [2.0, 1.0] + [None] * 9, npxg=0.0) + side(1, 2, [1.0] + [None] * 10, npxg=0.0)
        rows[0].update(np_goals=2.0, shots_on_target=2.0)
        rows[1].update(assists=1.0, accurate_passes=1.0, accurate_passes_total=1.0, chances_created=1.0)
        kept, dropped = power.split_measured(rows)
        self.assertEqual((kept, len(dropped)), ([], 22))

    def test_93c_the_side_not_the_match_nor_the_team_elsewhere(self):
        rows = side(1, 1, [50.0] * 11) + side(1, 2, [None] * 11) + side(2, 2, [50.0] * 11)
        kept, dropped = power.split_measured(rows)
        self.assertEqual({(r["match_id"], r["team_id"]) for r in kept}, {(1, 1), (2, 2)})
        self.assertEqual({(r["match_id"], r["team_id"]) for r in dropped}, {(1, 2)})

    def test_93h_other_actions_stand_in_for_blank_touches(self):
        rows = side(1, 1, [None] * 11, accurate_passes_total=30.0, tackles=2.0, recoveries=4.0)
        kept, dropped = power.split_measured(rows)
        self.assertEqual((len(kept), dropped), (11, []))
        # A shot or a goal is no action: it comes from the match's events.
        rows = side(1, 1, [None] * 11, shots_on_target=30.0, np_goals=30.0, assists=30.0, big_chances_created=30.0)
        self.assertEqual(power.split_measured(rows)[0], [])

    def test_93i_a_known_zero_counts_a_blank_row_does_not(self):
        rows = side(1, 1, [60.0] * 10)
        rows += [row(1, 1, 901, 4.0, touches=0.0), row(1, 1, 902, 20.0, touches=None, npxg=0.0), row(1, 1, 903, 20.0, touches=None, tackles=0.0)]
        kept, dropped = power.split_measured(rows)
        self.assertEqual(players(dropped), [902])
        self.assertIn(901, players(kept))
        self.assertIn(903, players(kept))

    def test_93k_the_threshold_is_included_and_no_minutes_divide(self):
        least = power.MIN_SIDE_ACTIONS
        self.assertEqual(len(power.split_measured(side(1, 1, [least] * 11))[0]), 11)
        self.assertEqual(len(power.split_measured(side(1, 1, [least - 0.01] * 11))[0]), 0)
        # Per 90 minutes played, not per player: eleven substitutes of 9 minutes with a tenth of the touches.
        self.assertEqual(len(power.split_measured(side(1, 1, [least / 10] * 11, minutes=9.0))[0]), 11)
        for minutes in (0.0, None):
            kept, dropped = power.split_measured(side(1, 1, [5.0], minutes=minutes))
            self.assertEqual((kept, len(dropped)), ([], 1))
        self.assertEqual(power.split_measured([]), ([], []))

    def test_93m_the_rows_and_their_order_are_kept(self):
        rows = side(1, 1, [60.0, 40.0, None]) + side(1, 2, [None] * 3) + side(2, 1, [50.0] * 3)
        before = deepcopy(rows)
        kept, dropped = power.split_measured(rows)
        self.assertEqual(rows, before)
        self.assertEqual([r for r in rows if r in kept], kept)
        again, others = power.split_measured(rows[::-1])
        self.assertEqual((players(again), players(others)), (players(kept), players(dropped)))


def unfollowed(x, cid, season, mid, home, away, kickoff, *, touch_per_goal=False, measured_side=None):
    """A match of a qualifying round as the source sends it (93.1); `measured_side`: the one side it followed."""
    x("""INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
         VALUES(%s,%s,%s,'pitchapi','finished',%s,%s,2,1,%s,%s)""", (mid, cid, season, home, away, kickoff.date(), kickoff))
    x("INSERT INTO core.match_coverage(season_id,match_id,player_stats) VALUES(%s,%s,'ok')", (season, mid))
    for team in (home, away):
        for slot, (group, position) in enumerate(SQUAD):
            pid = team * 100 + slot
            x("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id) VALUES(%s,%s,%s,%s,true,%s)",
              (season, mid, team, pid, position))
            if team == measured_side:
                x(STATS, player_row(season, mid, team, pid, position, 90, group == "G"))
                continue
            goals, assists = int(slot == 10), int(slot == 9)
            x("""INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,position_id,minutes_played,goals,assists,xg,npxg,xa,touches)
                 VALUES(%s,%s,%s,%s,%s,90,%s,%s,0,0,0,%s)""",
              (season, mid, team, pid, position, goals, assists, 1 if touch_per_goal and goals + assists else None))


@unittest.skipUnless(DSN and psycopg, "requires disposable local grades DB and psycopg")
class UnmeasuredSidesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_grades_test":
            raise RuntimeError("dedicated local grades DB required")
        from vega import arrival_grades
        from vega.store import Store, connect_local

        cls.step = arrival_grades
        db = cls.db = fresh(DSN)
        with db.transaction():
            for label in ("2025/2026", "2026/2027"):
                Store(db).season(label)
        x = db.execute
        for t in (*TEAMS, *LONERS):
            x("INSERT INTO core.teams(id,name) VALUES(%s,%s)", (t, f"Club {t}"))
            for slot in range(len(SQUAD)):
                x("INSERT INTO core.players(id,name) VALUES(%s,%s)", (t * 100 + slot, f"P{t * 100 + slot}"))
        x("INSERT INTO core.players(id,name) VALUES(%s,'Switch')", (SWITCH,))
        edition(x, 1, 2025, "2025/2026", "l_YEAR25")
        edition(x, 2, 2026, "2026/2027", "l_YEAR26")
        start25, start26 = datetime(2025, 8, 9, 18, tzinfo=timezone.utc), datetime(2026, 8, 1, 18, tzinfo=timezone.utc)
        for n, (h, a) in enumerate(pairs()):
            match(x, 1, 2025, 1000 + n, h, a, start25 + timedelta(days=4 * n))
            match(x, 2, 2026, 2000 + n, h, a, start26 + timedelta(days=2 * n))
        unfollowed(x, 1, 2025, SCORERS, 11, 12, start25 + timedelta(days=1), touch_per_goal=True)
        unfollowed(x, 2, 2026, BLANK, 13, 14, start26 + timedelta(days=1))
        unfollowed(x, 2, 2026, HALF, 15, 16, start26 + timedelta(days=3), measured_side=15)
        unfollowed(x, 2, 2026, ALONE, *LONERS, start26 + timedelta(days=5))
        unfollowed(x, 2, 2026, LATE, 17, 18, NOW - timedelta(days=1), touch_per_goal=True)
        # 93j: a winger's slot in BLANK, then a match of the league off the bench with the midfield line's code only.
        x("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id) VALUES(2026,%s,13,%s,false,62)", (BLANK, SWITCH))
        x("INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,position_id,minutes_played,xg,npxg) VALUES(2026,%s,13,%s,62,30,0,0)", (BLANK, SWITCH))
        cls.bench = next(2000 + n for n, (h, _) in enumerate(pairs()) if h == 13)
        x("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter,position_id) VALUES(2026,%s,13,%s,false,2)", (cls.bench, SWITCH))
        x(STATS, player_row(2026, cls.bench, 13, SWITCH, None, 25, False))
        # 93l: a row without any role in an unmeasured side, and a third club's.
        x("INSERT INTO core.players(id,name) VALUES(9001,'No role'),(9002,'Third club')")
        x("INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played,npxg) VALUES(2026,%s,14,9001,30,0),(2026,%s,11,9002,30,0)", (BLANK, BLANK))
        calc = cls.calc = connect_local(DSN)
        calc.execute("SET ROLE vega_calc")
        cls.read = connect_local(DSN)
        cls.read.execute("SET ROLE vega_read")
        power.refresh_elo(calc)
        # 93d, the control: the same base and the same Elo without the rows of the sides not followed (the switch's stays:
        # his role reads it, 93j).
        x("""CREATE TEMP TABLE held AS SELECT s.* FROM core.player_match_stats s
             WHERE (s.touches IS NULL OR s.match_id = ANY(%s)) AND s.player_id <> %s""", ([SCORERS, LATE], SWITCH))
        x("DELETE FROM core.player_match_stats s USING held h WHERE (s.season_id, s.match_id, s.player_id) = (h.season_id, h.match_id, h.player_id)")
        for season in (2025, 2026):
            power.refresh_players(calc, season)
        cls.control = cls.snapshot()
        cls.held = x("INSERT INTO core.player_match_stats SELECT * FROM held").rowcount
        # 93f: a grade an earlier run wrote for a player of BLANK.
        run = db.execute("""INSERT INTO agg.power_runs(kind,season_id,method_version,status,started_at,finished_at,players)
                            VALUES('players',2026,'score-vega-v11','published','2026-11-20','2026-11-20',1) RETURNING id""").fetchone()[0]
        db.execute("""INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,ref_season,run_id,changed_at)
                      VALUES(2026,%s,1310,2026,13,'centre_forward',90,1.8,1.8,2025,%s,'2026-11-20')""", (BLANK, run))
        for season in (2025, 2026):
            power.refresh_players(calc, season)
        cls.after = cls.snapshot()
        cls.year_run = cls.one("SELECT id, started_at FROM agg.power_runs WHERE kind='players' AND season_id=2026 AND status='published' ORDER BY started_at DESC LIMIT 1")

    @classmethod
    def one(cls, sql, *args):
        return cls.db.execute(sql, args).fetchone()

    @classmethod
    def many(cls, sql, *args):
        return cls.db.execute(sql, args).fetchall()

    @classmethod
    def snapshot(cls):
        return {
            "grades": dict(((s, m, p), (z, role, minutes)) for s, m, p, z, role, minutes in
                           cls.many("SELECT season_id, match_id, player_id, z, role, minutes FROM agg.player_match_grades")),
            "level": dict(((s, p), v) for s, p, v in cls.many("SELECT season_id, player_id, level FROM agg.player_level")),
            "refs": dict(((s, role, name), v) for s, role, name, v in
                         cls.many("SELECT award_season, role, indicator, spread FROM agg.player_contribution_refs")),
        }

    def graded(self, mid):
        return {p: v for (_, m, p), v in self.after["grades"].items() if m == mid}

    def reasons(self, mid):
        return dict(self.many("SELECT player_id, reason FROM agg.player_grade_exclusions WHERE match_id=%s", mid))

    def test_93a_no_player_of_an_unmeasured_side_is_graded(self):
        squad = {t * 100 + slot for t in (13, 14) for slot in range(11)}
        self.assertEqual(self.graded(BLANK), {})
        self.assertEqual(self.one("SELECT count(*) FROM agg.player_power_matches WHERE match_id=%s", BLANK), (0,))
        self.assertEqual({p for p, reason in self.reasons(BLANK).items() if reason == REASON}, squad | {SWITCH, 9001})
        status = {s for (s,) in self.read.execute("SELECT grade_status FROM api.player_grade_status WHERE season_id=2026 AND match_id=%s AND player_id < 9000", (BLANK,)).fetchall()}
        self.assertEqual(status, {REASON})

    def test_93b_nor_a_scorer_with_a_touch_per_goal(self):
        self.assertEqual(self.graded(SCORERS), {})
        self.assertEqual(len(self.reasons(SCORERS)), 22)
        self.assertEqual(self.one("SELECT touches, goals FROM core.player_match_stats WHERE match_id=%s AND player_id=1110", SCORERS), (1, 1))

    def test_93c_the_followed_side_is_graded(self):
        self.assertEqual(set(self.graded(HALF)), {1500 + slot for slot in range(11)})
        self.assertEqual(set(self.reasons(HALF)), {1600 + slot for slot in range(11)})

    def test_93d_every_other_grade_is_as_if_those_rows_did_not_exist(self):
        self.assertEqual(self.held, 22 * 4 + 11 + 2)  # SCORERS, BLANK, ALONE and LATE, HALF's other side, 9001 and 9002
        self.assertGreater(len(self.after["grades"]), 2400)
        for what in ("grades", "refs", "level"):
            after, control = self.after[what], self.control[what]
            self.assertEqual(set(after), set(control), what)
            for key, value in after.items():
                if what == "grades":
                    self.assertEqual(value[1:], control[key][1:], key)
                    value, other = value[0], control[key][0]
                else:
                    other = control[key]
                self.assertAlmostEqual(value, other, delta=1e-6, msg=(what, key))

    def test_93e_a_match_that_arrives_follows_the_rule(self):
        with self.db.transaction():
            self.db.execute("DELETE FROM agg.match_grade_arrivals")
            self.db.execute("UPDATE core.player_match_stats SET updated_at = clock_timestamp() WHERE season_id=2026 AND match_id=%s", (LATE,))
            self.db.execute("""INSERT INTO agg.player_match_grades(season_id,match_id,player_id,award_season,team_id,role,minutes,z,first_z,ref_season,run_id)
                               VALUES(2026,%s,1710,2026,17,'centre_forward',90,2.1,2.1,2025,%s)""", (LATE, self.year_run[0]))
        done = self.step.refresh(self.calc, NOW)
        self.assertEqual((done["matches"], done["players"]), (1, 0))
        self.assertEqual(self.one("SELECT count(*) FROM agg.player_match_grades WHERE match_id=%s", LATE), (0,))
        self.assertEqual(self.one("SELECT players FROM agg.match_grade_arrivals WHERE match_id=%s", LATE), (0,))

    def test_93f_a_grade_of_an_earlier_run_is_removed_with_its_sums(self):
        self.assertNotIn((2026, BLANK, 1310), self.after["grades"])
        count, minutes = self.one("SELECT grade_count, grade_minutes FROM agg.player_grade_editions WHERE season_id=2026 AND competition_season_id=2 AND player_id=1310")
        own = [v for (s, _, p), v in self.after["grades"].items() if s == 2026 and p == 1310]
        self.assertEqual((count, minutes), (len(own), sum(v[2] for v in own)))

    def test_93g_a_club_seen_only_there_has_no_ranked_player(self):
        loners = [t * 100 + slot for t in LONERS for slot in range(11)]
        for table in ("agg.player_power", "agg.player_level", "agg.player_grade_editions"):
            self.assertEqual(self.one(f"SELECT count(*) FROM {table} WHERE player_id = ANY(%s)", loners), (0,), table)
        self.assertEqual(self.one("SELECT count(*) FROM agg.team_elo WHERE match_id=%s", ALONE), (2,))  # the Elo reads the score

    def test_93j_the_slot_of_an_unmeasured_match_gives_the_role(self):
        self.assertEqual(self.after["grades"][(2026, self.bench, SWITCH)][1], "winger")

    def test_93l_the_first_reason_that_applies(self):
        reasons = self.reasons(BLANK)
        self.assertEqual((reasons[9002], reasons[9001]), ("team_not_in_match", REASON))


if __name__ == "__main__":
    unittest.main()
