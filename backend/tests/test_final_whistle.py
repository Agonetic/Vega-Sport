"""A final whistle recalculates its two clubs, its players and the table, never the whole edition.

Failure modes, written first: docs/FAILURE_MODES_WORKER_REWRITES.md §6 (WR-25 to WR-34, the numbers in the names).
The proof used everywhere: once the queue is empty, a whole pass of the edition finds nothing to change (assertSettled).

DB tests need VEGA_V2_AGG_TEST_DSN (a disposable local base).
"""

from datetime import date, timedelta
import os
from pathlib import Path
import random
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")
CLUBS, SQUAD = 6, 13
# Everything the whole pass writes for an edition, then its percentiles.
WRITTEN = {
    "standings": ("stage", "group_name", "team_id"), "team_season_stats": ("team_id",), "player_season_stats": ("player_id", "team_id"),
    "match_zeros": ("match_id",), "performance_distribution": ("profile_group", "metric", "value"),
    "player_list_editions": ("player_id",), "player_list_teams": ("player_id", "team_id"),
    "player_list_positions": None, "team_conceded_by_position": ("team_id", "slot"), "team_attacking_zones": ("team_id",),
}

# Expected points (a `real`) come from a calculation of probabilities, the zones (in double precision) from cells cut in thirds.
LAST_DIGIT = {("team_season_stats", "xpts"): 1e-6, ("xpts_pm", "value"): 1e-6,
              **{("team_attacking_zones", f"{side}_actions"): 1e-12 for side in ("left", "centre", "right", "total")}}


def team(n):
    return f"t_{n:06d}"


def player(n, k):
    return f"p_{n:03d}{k:03d}"


def rounds():
    """A double round-robin of the clubs: [[(home, away)]], one list a round."""
    clubs, out = list(range(1, CLUBS + 1)), []
    for leg in range(2):
        for r in range(CLUBS - 1):
            order = [clubs[0], *(clubs[1:][(i + r) % (CLUBS - 1)] for i in range(CLUBS - 1))]
            pairs = [(order[i], order[-1 - i]) for i in range(CLUBS // 2)]
            out.append([pair if (r + leg) % 2 else pair[::-1] for pair in pairs])
    return out


@unittest.skipUnless(required(psycopg is not None and DSN, "psycopg, VEGA_V2_AGG_TEST_DSN"), "PG18 required")
class League(unittest.TestCase):
    """Six clubs, seven rounds played, saved and calculated as the worker does. Each test is rolled back."""

    @classmethod
    def setUpClass(cls):
        from vega.store import Store

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        cls.store = Store(cls.db)
        with cls.db.transaction():
            for n in range(1, CLUBS + 1):
                cls.store.entity("team", team(n), {"name": f"Club {n}"})
                for k in range(SQUAD):
                    cls.store.entity("player", player(n, k), {"name": f"Player {n}-{k}"})
            cls.cs, cls.sid = cls.new_edition("l_111111", "Ligue")
        cls.games = [(r, *pair) for r, pairs in enumerate(rounds()) for pair in pairs]
        for r, home, away in cls.games:
            cls.save(home, away, r, *((None, None, "not_started") if r > 6 else cls.score(r, home, away)))
        for r, home, away in cls.games[: 7 * CLUBS // 2]:
            cls.details(cls.mid(home, away))
        cls.drain()

    @classmethod
    def new_edition(cls, key, name, label="2026/2027"):
        return cls.store.edition(cls.store.entity("competition", key, {"name": name, "country_code": "FRA", "kind": "league"}), label)

    @staticmethod
    def score(r, home, away):
        return (r + home) % 4, (r * away) % 3, "finished"

    @staticmethod
    def key(home, away, tag="m"):
        return f"m_{tag}{home:02d}{away:02d}0"[:8]

    @classmethod
    def save(cls, home, away, r, gf, ga, status, *, cs=None, key=None, **cells):
        from vega.normalize import NormalizedFamily

        row = {"id": key or cls.key(home, away), "home_team_id": team(home), "away_team_id": team(away), "home_score": gf, "away_score": ga,
               "status": status, "match_date": str(date(2026, 8, 1) + timedelta(days=7 * r)), **cells}
        return cls.store.save_matches(NormalizedFamily(rows={"core.matches": [row]}), cs or cls.cs)[0]

    @classmethod
    def one(cls, sql, *args):
        return cls.db.execute(sql, args).fetchone()[0]

    @classmethod
    def mid(cls, home, away):
        return cls.one("SELECT entity_id FROM core.provider_ids WHERE entity_type='match' AND provider_key=%s", cls.key(home, away))

    @classmethod
    def club(cls, n):
        return cls.one("SELECT entity_id FROM core.provider_ids WHERE entity_type='team' AND provider_key=%s", team(n))

    @classmethod
    def lineups(cls, mid):
        from vega.normalize import NormalizedFamily

        home, away = cls.clubs_of(mid)
        cls.store.save_family(mid, "lineups", NormalizedFamily(rows={
            "core.lineups": [{"team_id": team(n), "side": side, "formation": "4-3-3"} for n, side in ((home, "home"), (away, "away"))],
            "core.lineup_players": [{"team_id": team(n), "player_id": player(n, k), "is_starter": k < 11, "position_id": 11 if k == 0 else 30 + 10 * (k // 4) + k % 4 * 2}
                                    for n in (home, away) for k in range(SQUAD)]}))

    @classmethod
    def clubs_of(cls, mid):
        return tuple(int(k[2:]) for k in cls.db.execute(
            """SELECT (SELECT provider_key FROM core.provider_ids WHERE entity_type='team' AND entity_id=m.home_team_id),
                      (SELECT provider_key FROM core.provider_ids WHERE entity_type='team' AND entity_id=m.away_team_id) FROM core.matches m WHERE id=%s""", (mid,)).fetchone())

    @classmethod
    def statistics(cls, mid):
        from vega.normalize import NormalizedFamily

        home, away = cls.clubs_of(mid)
        rng = random.Random(mid)
        real = lambda top: rng.randrange(16 * top) / 16  # noqa: E731 - sixteenths: their sums do not depend on the order of the rows
        cls.store.save_family(mid, "player_stats", NormalizedFamily(rows={"core.player_match_stats": [
            {"team_id": team(n), "player_id": player(n, k), "minutes_played": 90 if k < 11 else 20, "position_id": 11 if k == 0 else 30 + 10 * (k // 4) + k % 4 * 2,
             "goals": rng.randrange(2), "assists": rng.randrange(2) or None, "xg": real(1), "xa": real(1), "touches": 30 + rng.randrange(40),
             "total_shots": rng.randrange(4), "shots_on_target": rng.randrange(2) or None, "duels_won": rng.randrange(8), "chances_created": rng.randrange(3)}
            for n in (home, away) for k in range(SQUAD)]}))
        cls.store.save_family(mid, "team_stats", NormalizedFamily(rows={"core.team_match_stats": [
            {"team_id": team(n), "period": "all", "xg": real(3), "xgot": real(2), "passes": 300 + rng.randrange(300), "total_shots": 8 + rng.randrange(9),
             "big_chances": rng.randrange(4), "possession_pct": 50.0} for n in (home, away)]}))
        cls.store.save_family(mid, "heatmaps", NormalizedFamily(rows={"core.team_heatmaps": [
            {"team_id": team(n), "actions": 500, "cells": [rng.randrange(9) for _ in range(192)]} for n in (home, away)]}))

    @classmethod
    def details(cls, mid):
        cls.lineups(mid)
        cls.statistics(mid)

    @classmethod
    def drain(cls, conn=None, most=5):
        """The calculator until its queue is empty: [the kinds each call took]."""
        from vega import calculator

        took = []
        for _ in range(most):
            took.append(cls.queued())
            if not calculator.process_dirty(conn or cls.db):
                return took[:-1]
        raise AssertionError(f"the queue does not empty: {took}")

    @classmethod
    def queued(cls):
        """{kind: how many} of the calculator's queue."""
        return dict(cls.db.execute("SELECT scope_kind::text, count(*) FROM ops.dirty_scopes WHERE scope_kind <> 'cohort' GROUP BY 1").fetchall())

    def setUp(self):
        if type(self) is League:
            self.skipTest("the league itself")
        hold = self.db.transaction(force_rollback=True)
        hold.__enter__()
        self.addCleanup(hold.__exit__, None, None, None)
        self.assertEqual(self.queued(), {})

    def rows(self, cs):
        from vega import models

        cohorts = models.ensure_cohorts(self.db, cs)
        for cohort in cohorts:
            models.refresh_cohort(self.db, cohort)
        out = {}
        for table, keys in WRITTEN.items():
            for (row,) in self.db.execute(f"SELECT to_jsonb(x) - 'updated_at' - 'id' FROM agg.{table} x WHERE competition_season_id=%s", (cs,)):
                out[(table, *(str(row[k]) for k in keys or sorted(row)))] = row
        for table, who in (("player_percentiles", "player_id"), ("team_percentiles", "team_id")):
            for (row,) in self.db.execute(f"SELECT to_jsonb(x) - 'updated_at' FROM agg.{table} x WHERE cohort_id = ANY(%s)", (cohorts,)):
                out[(table, row["cohort_id"], row[who], row["metric_key"])] = row
        return out

    def assertSettled(self, cs=None):
        """A whole pass finds nothing to change: tables, sums, histogram, player list, percentiles."""
        from vega import calculator

        cs = cs or self.cs
        self.assertEqual(self.queued(), {})
        with self.db.transaction(force_rollback=True):
            light = self.rows(cs)
            calculator.refresh_competition_season(self.db, cs)
            whole = self.rows(cs)
        self.assertEqual(light.keys() ^ whole.keys(), set())
        self.assertEqual([(k, c, v, whole[k][c]) for k, row in light.items() for c, v in row.items() if not self.same(k, c, v, whole[k][c])], [])
        return whole

    @staticmethod
    def same(key, column, a, b):
        """Equal, but for the last digit of the sums no sixteenths make (LAST_DIGIT): it depends on the order of the rows."""
        most = LAST_DIGIT.get((key[-1] if column == "value" else key[0], column))
        return a == b or (most is not None and None not in (a, b) and abs(a - b) <= most * max(abs(a), abs(b)))

    def table(self, cs=None):
        return dict(self.db.execute("SELECT team_id, played FROM agg.standings WHERE competition_season_id=%s", (cs or self.cs,)).fetchall())

    def next_match(self, n=0):
        r, home, away = self.games[7 * CLUBS // 2 + n]
        return home, away, r

    def whistle(self, n=0, gf=2, ga=1, **cells):
        home, away, r = self.next_match(n)
        return self.save(home, away, r, gf, ga, "finished", **cells)


class WhistleTest(League):
    def test_the_league_is_worth_comparing(self):
        """Every table of the comparison holds rows, the percentiles too; and a table left behind is seen."""
        held = self.assertSettled()
        self.assertEqual({k[0] for k in held}, {*WRITTEN, "player_percentiles", "team_percentiles"})
        self.db.execute("UPDATE agg.standings SET points = points + 1 WHERE competition_season_id=%s AND position=1", (self.cs,))
        with self.assertRaises(AssertionError):
            self.assertSettled()

    def test_wr25_a_whistle_queues_its_clubs_and_players_and_a_whole_pass_changes_nothing(self):
        """The line-ups are there before the whistle, the statistics come after it."""
        from vega import calculator

        for n, live in ((0, True), (1, False), (2, True)):
            with self.subTest(match=n):
                home, away, r = self.next_match(n)
                if live:
                    self.save(home, away, r, 1, 0, "in_play")
                    self.lineups(self.mid(home, away))
                    self.drain()
                before = self.table()
                mid = self.whistle(n)
                self.assertEqual(self.queued(), {"team_season": 2, **({"player_season": 2 * SQUAD} if live else {})})
                asked = []

                class Spy:
                    def __getattr__(spy, name):
                        return getattr(self.db, name)

                    def execute(spy, query, params=None, **kwargs):
                        if query is calculator.TEAM_SQL:
                            asked.append((params["all"], len(params["teams"])))
                        return self.db.execute(query, params, **kwargs)

                self.assertEqual(len(self.drain(Spy())), 1)
                self.assertEqual(asked, [(False, 2)])
                self.assertEqual(self.table(), {**before, **{self.club(c): 8 for c in (home, away)}})
                self.assertSettled()
                self.statistics(mid)
                self.drain()
                self.assertSettled()

    def test_wr25_statistics_stored_before_the_whistle_count_with_it(self):
        home, away, r = self.next_match()
        self.save(home, away, r, 1, 0, "in_play")
        mid = self.mid(home, away)
        self.details(mid)
        self.drain()
        minutes = "SELECT sum(minutes) FROM agg.player_season_stats WHERE competition_season_id=%s"
        before = self.one(minutes, self.cs)
        self.whistle()
        self.assertEqual(self.queued(), {"team_season": 2, "player_season": 2 * SQUAD})
        self.drain()
        self.assertEqual(self.one(minutes, self.cs), before + 2 * (11 * 90 + 2 * 20))
        self.assertSettled()

    def test_wr26_everything_but_a_first_whistle_takes_the_edition_whole(self):
        """And the figures follow: a corrected score, a match cancelled or awarded after its end, one played on into extra time, a
        day or a round corrected after the end, another club, a match first seen finished."""
        home, away, r = self.games[0][1], self.games[0][2], 0
        gf, ga, _ = self.score(r, home, away)
        whole = lambda: self.assertIn("competition_season", self.queued())  # noqa: E731
        for name, change, clubs in (
            ("corrected score", lambda: self.save(home, away, r, gf + 3, ga, "finished"), CLUBS),
            ("cancelled after its end", lambda: self.save(home, away, r, None, None, "canceled"), CLUBS),
            ("awarded", lambda: self.save(home, away, r, 0, 3, "awarded"), CLUBS),
            ("moved to another day", lambda: self.save(home, away, r + 1, gf, ga, "finished"), CLUBS),
            ("in a group after all", lambda: self.save(home, away, r, gf, ga, "finished", round_name="Group A - 1", group_name="A"), CLUBS),
            ("another club", lambda: self.save(home, next(n for n in range(1, CLUBS + 1) if n not in (home, away)), r, gf, ga, "finished", key=self.key(home, away)), CLUBS),
            ("first seen finished", lambda: self.save(1, 2, 20, 1, 1, "finished", key="m_unseen"), CLUBS),
        ):
            with self.subTest(name), self.db.transaction(force_rollback=True):
                change()
                whole()
                self.drain()
                self.assertSettled()
        with self.subTest("extra time"):
            home, away, r = self.next_match()
            self.whistle(gf=1, ga=1)
            self.drain()
            self.save(home, away, r, 1, 1, "in_play")
            whole()
            self.drain()
            self.assertEqual(self.table()[self.club(home)], 7)
            self.whistle(gf=2, ga=1)
            whole()
            self.drain()
            self.assertEqual(self.table()[self.club(home)], 8)
            self.assertSettled()

    def test_wr26_a_whistle_that_changes_its_club_or_edition_takes_it_whole(self):
        home, away, r = self.next_match()
        other = next(n for n in range(1, CLUBS + 1) if n not in (home, away))
        with self.db.transaction(force_rollback=True):
            self.save(home, other, r, 1, 0, "finished", key=self.key(home, away))
            self.assertEqual(self.queued().get("competition_season"), 1)
            self.drain()
            self.assertSettled()
        cup, _ = self.new_edition("l_222222", "Coupe")
        self.save(home, away, r, 1, 0, "finished", cs=cup)
        self.assertEqual(self.queued().get("competition_season"), 2)  # the one it leaves, the one it joins
        self.drain()
        self.assertSettled()
        self.assertSettled(cup)

    def test_wr27_an_archive_and_a_cup_of_another_source_are_taken_whole(self):
        for column, value in (("archive_key", "eng-1"), ("cup_key", "open-cups:FA:2026")):
            with self.subTest(column), self.db.transaction(force_rollback=True):
                self.db.execute(f"UPDATE core.competition_seasons SET {column}=%s WHERE id=%s", (value, self.cs))
                self.whistle()
                self.assertEqual(self.queued(), {"competition_season": 1, "team_season": 2})
                self.drain()
                self.assertSettled()

    def test_wr27_an_old_table_is_not_touched_by_a_pass_of_its_clubs(self):
        """A Panna load queues the clubs of a past season whose table holds a club the base has no match of any more."""
        x = self.db.execute
        x("UPDATE core.matches SET first_finished_at = now() - interval '400 days' WHERE competition_season_id=%s AND status='finished'", (self.cs,))
        x("INSERT INTO core.teams(id,name) VALUES(990,'Gone')")
        x("INSERT INTO agg.standings(competition_season_id,team_id,position,played,won,drawn,lost,goals_for,goals_against,points) VALUES(%s,990,1,34,30,4,0,90,10,94)", (self.cs,))
        x("UPDATE agg.standings SET played=34, position=position+1 WHERE competition_season_id=%s AND team_id<>990", (self.cs,))
        before = x("SELECT * FROM agg.standings WHERE competition_season_id=%s ORDER BY id", (self.cs,)).fetchall()
        x("INSERT INTO ops.dirty_scopes(scope_kind,team_id,competition_season_id) VALUES('team_season',%s,%s)", (self.club(1), self.cs))
        self.assertEqual(self.drain(), [{"team_season": 1}])
        self.assertEqual(x("SELECT * FROM agg.standings WHERE competition_season_id=%s ORDER BY id", (self.cs,)).fetchall(), before)

    def test_wr28_groups_a_final_and_the_first_and_last_match_of_a_season(self):
        cup, _ = self.new_edition("l_333333", "Coupe d'Europe")
        for key, home, away, cells in (
            ("m_grpa01", 1, 2, {"round_name": "Group stage - 1", "group_name": "A"}), ("m_grpb01", 3, 4, {"round_name": "Group stage - 1", "group_name": "B"}),
            ("m_grpa02", 2, 1, {"round_name": "Group stage - 2", "group_name": "A"}), ("m_final1", 1, 3, {"round_name": "Final"}),
        ):
            with self.subTest(key):
                self.save(home, away, 0, None, None, "not_started", cs=cup, key=key, **cells)
                self.assertEqual(self.queued(), {})
                self.save(home, away, 0, 2, 0, "finished", cs=cup, key=key, **cells)
                self.assertEqual(self.queued(), {"team_season": 2})
                self.assertEqual(self.drain(), [{"team_season": 2}])
                self.assertSettled(cup)
        self.assertEqual(self.table(cup), {self.club(1): 2, self.club(2): 2, self.club(3): 1, self.club(4): 1})

    def test_wr29_an_edition_never_calculated_or_a_table_that_is_wrong_is_taken_whole(self):
        x = self.db.execute
        for name, spoil in (
            ("never calculated", [f"DELETE FROM agg.{t} WHERE competition_season_id=%(cs)s" for t in ("standings", "team_season_stats", "player_season_stats")]),
            ("another club's row", ["UPDATE agg.standings SET won=won+1 WHERE competition_season_id=%(cs)s AND team_id=%(other)s"]),
            ("a club without a match", ["INSERT INTO core.teams(id,name) VALUES(990,'Gone')",
                                         "INSERT INTO agg.standings(competition_season_id,team_id,position,played) VALUES(%(cs)s,990,9,1)"]),
        ):
            with self.subTest(name), self.db.transaction(force_rollback=True):
                home, away, _ = self.next_match()
                other = self.club(next(n for n in range(1, CLUBS + 1) if n not in (home, away)))
                for sql in spoil:
                    x(sql, {"cs": self.cs, "other": other})
                self.whistle()
                self.assertEqual(self.drain(), [{"team_season": 2}, {"competition_season": 1}])
                self.assertSettled()

    def test_wr30_matches_that_end_together_and_a_club_that_plays_twice(self):
        for n in range(3):
            self.whistle(n)
        self.assertEqual(self.drain(), [{"team_season": CLUBS}])
        self.assertSettled()
        for n in (3, 6):  # the clubs' next rounds, some of them twice in the same call
            self.whistle(n, gf=0, ga=0)
        self.assertEqual(len(self.drain()), 1)
        self.assertSettled()

    def test_wr31_what_followed_the_whole_pass_follows_the_club_pass(self):
        """The versions the pages and the publication read, the cohorts, the histogram and the player list kept for later."""
        from vega import calculator

        home, away, r = self.next_match()
        self.save(home, away, r, 0, 0, "in_play")
        self.lineups(self.mid(home, away))
        self.drain()
        self.db.execute("DELETE FROM ops.dirty_scopes")
        self.db.execute("DELETE FROM ops.dirty_editions")
        self.whistle()
        version = "SELECT version FROM ops.resource_versions WHERE resource_kind='competition_season' AND resource_id=%s"
        before, deferred = self.one(version, self.cs), {}
        self.assertGreater(calculator.process_dirty(self.db, deferred_rollups=deferred, now=0.0), 0)
        self.assertEqual(self.one(version, self.cs), before + 1)
        self.assertEqual(self.db.execute("SELECT DISTINCT competition_season_id FROM ops.dirty_editions").fetchall(), [(self.cs,)])
        self.assertEqual(self.one("SELECT count(*) FROM ops.dirty_scopes WHERE scope_kind='cohort'"), 5)
        # Kept in the base too: a worker that restarts here still writes them.
        self.assertEqual(self.db.execute("SELECT competition_season_id FROM ops.deferred_edition_rollups").fetchall(), [(self.cs,)])
        self.assertEqual(calculator.flush_deferred_rollups(self.db, {}, force=True), 1)
        self.assertSettled()

    def test_wr33_the_daily_pass_asks_for_the_editions_played_since_the_last_one(self):
        """A missed case heals in the night: another club's sums, wrong for whatever reason, are right again."""
        from vega import calculator, models

        x = self.db.execute
        x("UPDATE core.matches SET first_finished_at = now() - interval '3 days' WHERE competition_season_id=%s AND status='finished'", (self.cs,))
        quiet, _ = self.new_edition("l_444444", "Autre")
        self.save(1, 2, 0, 1, 0, "finished", cs=quiet, key="m_quiet1")
        self.drain()
        x("UPDATE core.matches SET first_finished_at = now() - interval '3 days' WHERE competition_season_id=%s", (quiet,))
        self.assertEqual(calculator.queue_played_editions(self.db, self.sid), 2)  # no daily pass yet
        self.drain()
        models.record_daily_pass(self.db, self.sid)
        x("UPDATE agg.calc_runs SET started_at = now() - interval '1 day', finished_at = now() - interval '1 day' WHERE kind='levels'")
        self.assertEqual(calculator.queue_played_editions(self.db, self.sid), 0)
        self.whistle()
        self.drain()
        x("UPDATE agg.team_season_stats SET goals_for = 99 WHERE competition_season_id=%s", (self.cs,))
        self.assertEqual(calculator.queue_played_editions(self.db, self.sid), 1)
        self.assertEqual(self.drain(), [{"competition_season": 1}])
        self.assertSettled()

    def test_wr33_the_clubs_of_a_match_go_before_the_editions_to_take_whole(self):
        from unittest import mock

        from vega import calculator

        others = [self.new_edition(f"l_55555{n}", f"Autre {n}")[0] for n in range(3)]
        for cs in others:
            calculator.queue_edition(self.db, cs)
        self.whistle()
        taken = []
        with mock.patch.object(calculator, "refresh_competition_season", side_effect=lambda conn, cs, **k: taken.append(cs)):
            self.assertEqual(calculator.process_dirty(self.db), 5)
            self.assertEqual(taken, [self.cs, *others])
            taken.clear()
            for cs in others:
                calculator.queue_edition(self.db, cs)
            with mock.patch.object(calculator, "WHOLE_PASSES_FOR", -1):  # the time is up: one at a time, the others stay queued
                self.assertEqual([calculator.process_dirty(self.db) for _ in range(4)], [1, 1, 1, 0])
            self.assertEqual(taken, others)

    def test_wr34_a_whole_pass_waits_its_turn_and_a_match_that_ends_goes_before_the_night_s_round(self):
        """Past WHOLE_PASSES_FOR one whole pass a call: neither an edition corrected again and again nor the round delays the others."""
        from unittest import mock

        from vega import calculator

        others = [self.new_edition(f"l_66666{n}", f"Autre {n}")[0] for n in range(3)]
        taken = []
        with mock.patch.object(calculator, "refresh_competition_season", side_effect=lambda conn, cs, **k: taken.append(cs)), \
                mock.patch.object(calculator, "WHOLE_PASSES_FOR", -1):
            for cs in reversed(others):
                calculator.queue_edition(self.db, cs)
            for _ in range(3):
                calculator.process_dirty(self.db)
                calculator.queue_edition(self.db, others[0])  # a correction of the first one at each call
            self.assertEqual(taken, others[::-1])
            self.drain()
            taken.clear()
            self.save(1, 2, 0, None, None, "not_started", cs=others[2], key="m_night1")
            for cs in others:
                calculator.queue_edition(self.db, cs)
            self.save(1, 2, 0, 1, 0, "finished", cs=others[2], key="m_night1")
            calculator.process_dirty(self.db)
            self.assertEqual(taken, [others[2]])

    def test_wr34_an_edition_whose_pass_fails_does_not_hold_back_the_others(self):
        from unittest import mock

        from vega import calculator

        others = [self.new_edition(f"l_77777{n}", f"Autre {n}")[0] for n in range(3)]
        for cs in others:
            calculator.queue_edition(self.db, cs)
        taken = []

        def take(conn, cs, **k):
            taken.append(cs)
            if cs == others[0]:
                conn.execute("SELECT 1/0")

        with mock.patch.object(calculator, "refresh_competition_season", side_effect=take), self.assertRaises(psycopg.errors.DivisionByZero):
            calculator.process_dirty(self.db)
        self.assertEqual(taken, others)
        self.assertEqual(self.db.execute("SELECT competition_season_id FROM ops.dirty_scopes WHERE scope_kind <> 'cohort'").fetchall(), [(others[0],)])
        for cs in others[1:]:
            calculator.queue_edition(self.db, cs)
        taken.clear()
        # And when it takes all the time of the call before it fails, one more is done.
        with mock.patch.object(calculator, "refresh_competition_season", side_effect=take), mock.patch.object(calculator, "WHOLE_PASSES_FOR", -1), \
                self.assertRaises(psycopg.errors.DivisionByZero):
            calculator.process_dirty(self.db)
        self.assertEqual(taken, others[:2])
        # A database in trouble, where each one fails after a long time: the call ends, and the next one reads the matches that ended.
        others += [self.new_edition(f"l_77777{n}", f"Autre {n}")[0] for n in range(3, 6)]
        for cs in others:
            calculator.queue_edition(self.db, cs)
        taken.clear()
        with mock.patch.object(calculator, "refresh_competition_season", side_effect=lambda conn, cs, **k: (taken.append(cs), conn.execute("SELECT 1/0"))), \
                mock.patch.object(calculator, "WHOLE_PASSES_FOR", -1), self.assertRaises(psycopg.errors.DivisionByZero):
            calculator.process_dirty(self.db)
        self.assertEqual(len(taken), 3)

    def test_wr34_an_edition_that_fails_leaves_the_lists_of_the_others_and_the_cohorts_to_be_done(self):
        """The players' list of a match that ended is counted later: an edition that fails at each call would keep it waiting for ever."""
        from types import SimpleNamespace
        from unittest import mock

        from vega import calculator, models
        from vega.worker import Worker

        class Refusing:
            """The database, which refuses one statement for one edition."""

            def __init__(self, conn, word, cs):
                self.conn, self.word, self.cs = conn, word, cs

            def __getattr__(self, name):
                return getattr(self.conn, name)

            def execute(self, sql, params=None, **more):
                if self.word in str(sql) and self.cs in tuple(params or ()):
                    return self.conn.execute("SELECT 1/0")
                return self.conn.execute(sql, params, **more)

        first, second = sorted([self.cs, self.new_edition("l_888880", "Autre")[0]])
        for word in ("pg_try_advisory_xact_lock(92002", "agg.refresh_player_list"):
            with self.subTest(word):
                self.db.execute("DELETE FROM ops.deferred_edition_rollups")
                self.db.execute(
                    "INSERT INTO ops.deferred_edition_rollups(competition_season_id, first_queued_at, last_queued_at)"
                    " SELECT cs, now() - interval '1 hour', now() - interval '1 hour' FROM unnest(%s::int[]) cs", ([first, second],))
                calculator.queue_edition(self.db, first)
                if word == "agg.refresh_player_list":
                    self.db.execute("DELETE FROM ops.dirty_scopes")
                worker = SimpleNamespace(calc_conn=Refusing(self.db, word, first), _deferred_rollups={}, cohort_delay=0)
                with mock.patch.object(models, "process_cohorts", return_value=0) as cohorts:
                    self.assertEqual(Worker.calculate(worker, defer_rollups=True), 0)
                self.assertEqual(self.db.execute("SELECT competition_season_id FROM ops.deferred_edition_rollups").fetchall(), [(first,)])
                self.assertEqual(cohorts.call_count, 1)

    def test_wr33_a_daily_pass_that_fails_has_asked_for_the_editions_played(self):
        from unittest import mock

        from vega import calculator, models, power

        with mock.patch.object(power, "refresh_players", side_effect=RuntimeError), self.assertRaises(RuntimeError):
            models.refresh_daily(self.db, self.sid, elo=False)
        self.assertEqual(self.queued(), {"competition_season": 1})
        # A match that ends while a pass of three hours runs is for the next one: the pass is dated at its end.
        self.drain()
        models.record_daily_pass(self.db, self.sid)
        self.db.execute("UPDATE core.matches SET first_finished_at = now() - interval '3 hours' WHERE competition_season_id=%s AND status='finished'", (self.cs,))
        self.assertEqual(calculator.queue_played_editions(self.db, self.sid), 1)


class RestartAndRaceTest(League):
    """What another connection or a killed process leaves: these tests commit, each on a league of its own."""

    def setUp(self):
        if self.db.execute("SELECT count(*) FROM agg.standings WHERE played > 7").fetchone()[0]:
            type(self).setUpClass()
        self.assertEqual(self.queued(), {})

    def interrupted(self, at, do):
        """A connection that runs `do` once, right before the statement `at`."""
        db, done = self.db, []

        class Spy:
            def __getattr__(spy, name):
                return getattr(db, name)

            def execute(spy, query, params=None, **kwargs):
                if query is at and not done:
                    done.append(True)
                    do()
                return db.execute(query, params, **kwargs)

        return Spy()

    def elsewhere(self, n, **cells):
        """Another process saves the final score of a match, and commits."""
        from vega.store import Store

        def save():
            with psycopg.connect(DSN, autocommit=True) as conn:
                mine, type(self).store = self.store, Store(conn)
                try:
                    self.whistle(n, **cells)
                finally:
                    type(self).store = mine

        return save

    def test_wr30_a_whistle_at_any_moment_of_a_pass_of_the_same_clubs(self):
        """The line-ups queued the two clubs; the final score comes while they are calculated."""
        from vega import calculator, preview_insights

        for n, at in enumerate((calculator.PLAYER_SQL, calculator.TEAM_SQL, calculator.TEAM_STALE_SQL, calculator.TABLE_BEHIND_SQL,
                                preview_insights.ATTACKING_ZONES_SQL, preview_insights.CONCEDED_BY_POSITION_SQL)):
            with self.subTest(moment=n):
                home, away, r = self.next_match(n)
                self.save(home, away, r, 1, 0, "in_play")
                self.lineups(self.mid(home, away))
                played = self.table()[self.club(home)]
                self.assertGreater(calculator.process_dirty(self.interrupted(at, self.elsewhere(n))), 0)
                self.assertEqual(self.queued(), {"team_season": 2, "player_season": 2 * SQUAD})  # marked again meanwhile
                self.assertEqual(self.drain(), [{"team_season": 2, "player_season": 2 * SQUAD}])
                self.assertEqual(self.table()[self.club(home)], played + 1)
                self.assertSettled()

    def test_wr30_another_whistle_during_the_pass_does_not_ask_for_the_whole_edition(self):
        from vega import calculator

        self.whistle(0)
        calculator.process_dirty(self.interrupted(calculator.TABLE_BEHIND_SQL, self.elsewhere(1)))
        self.assertEqual(self.queued(), {"team_season": 2})
        self.assertEqual(self.drain(), [{"team_season": 2}])
        self.assertSettled()

    def test_wr32_a_worker_killed_in_the_middle_of_the_pass_does_it_again(self):
        from vega import calculator

        class Killed(Exception):
            pass

        def kill():
            raise Killed

        before = self.table()
        self.whistle(0)
        asked = self.queued()
        for at in (calculator.TEAM_SQL, calculator.TABLE_BEHIND_SQL, calculator.STANDINGS_SQL):
            with self.assertRaises(Killed):
                calculator.process_dirty(self.interrupted(at, kill))
            self.assertEqual((self.queued(), self.table()), (asked, before))
        self.assertEqual(self.drain(), [asked])
        self.assertSettled()


if __name__ == "__main__":
    unittest.main()
