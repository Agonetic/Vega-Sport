"""The cups open-matchday brings, on the reads that follow Opta's import and the source's new club names.

Failure modes, written first: docs/audits/2026-12-25/FAILURE_MODES_FROZEN_CUPS.md (the numbers in the names).

Needs VEGA_V2_SOURCES_TEST_DSN on a disposable local base.
"""

import contextlib
from datetime import date, datetime, timedelta, timezone
import io
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

try:
    import psycopg
except ImportError:
    psycopg = None

from template_base import fresh  # noqa: E402
from vega.sources import SourceError, open_matchday, open_matchday_history, same_match, snapshot  # noqa: E402
from vega.store import Store  # noqa: E402

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
SEASON, NOW = "2026/2027", datetime(2026, 12, 25, 1, tzinfo=timezone.utc)
CUP, LEAGUE = "SCO_CUP_scottish-cup", "NIR_1_premiership"
COMPUTED = ("agg.team_elo", "agg.dated_player_state", "ml_shadow.fixture_schedule_revisions")  # ours, on every match
# (day, home, away, score or None, round)
FIRST = [("2026-11-06", "Bristol Rovers", "Cambridge Utd", (1, 0), "1"), ("2026-11-07", "Accrington", "Wycombe", (0, 2), "1"),
         ("2026-11-07", "Barnet", "Tranmere", (3, 0), "1"), ("2026-11-07", "Boreham Wood", "Wigan", (0, 3), "1"),
         ("2026-11-08", "Oldham", "Sheffield Wed", (2, 1), "1"), ("2026-11-08", "Stafford", "Grimsby", (3, 3), "1")]
SECOND = [("2026-12-05", "Bristol Rovers", "Wycombe", None, "2"), ("2026-12-05", "Barnet", "Wigan", None, "2"), ("2026-12-06", "Oldham", "Grimsby", None, "2")]
PLAYED = [(*g[:3], s, "2") for g, s in zip(SECOND, ((2, 0), (0, 1), (1, 1)))]
NEW_NAMES = {"Cambridge Utd": "Cambridge United", "Accrington": "Accrington Stanley", "Wycombe": "Wycombe Wanderers", "Tranmere": "Tranmere Rovers",
             "Wigan": "Wigan Athletic", "Oldham": "Oldham Athletic", "Sheffield Wed": "Sheffield Wednesday", "Stafford": "Stafford Rangers", "Grimsby": "Grimsby Town"}
# Twelve rounds of six matches of a Welsh league, a week apart.
CLUBS = [f"{a} {b}" for a, b in zip(("Bala", "Barry", "Caernarfon", "Cefn", "Colwyn", "Flint", "Haverfordwest", "Llanelli", "Newtown", "Penybont", "Rhyl", "Trefelin"), ("Town",) * 12)]


def rounds(played):
    out, n = [], len(CLUBS)
    for r in range(played + 2):
        order = [CLUBS[0], *(CLUBS[1:][(i + r) % (n - 1)] for i in range(n - 1))]
        day = str(date(2026, 9, 5) + timedelta(days=7 * r))
        for i in range(n // 2):
            pair = (order[i], order[n - 1 - i]) if (i + r) % 2 else (order[n - 1 - i], order[i])
            out.append((day, *pair, ((i + r) % 4, i % 3) if r < played else None, str(r + 1)))
    return out


WALES = rounds(10)


def renamed(games):
    return [(g[0], NEW_NAMES.get(g[1], g[1]), NEW_NAMES.get(g[2], g[2]), *g[3:]) for g in games]


def files(games):
    row = lambda g: {"date": g[0], "home": g[1], "away": g[2], "ft_home": str(g[3][0]) if g[3] else "", "ft_away": str(g[3][1]) if g[3] else "", "gw": g[4]}  # noqa: E731
    return [row(g) for g in games if g[3]], [row(g) for g in games if not g[3]]


class Names(unittest.TestCase):
    """No base: when two names are alike."""

    def test_02_alike(self):
        for one, other in (("Cambridge Utd", "Cambridge United"), ("Accrington", "Accrington Stanley"), ("1. FC Kaiserslautern", "Kaiserslautern"), ("CD Fátima", "Fatima"),
                           ("SV Waldhof Mannheim 07", "SV Waldhof Mannheim"), ("Sao Joao Ver", "SC São João de Ver"), ("Turriff Utd", "Turriff United FC"), ("Juv. Evora", "Juventude SC Évora"),
                           ("Czechia", "Czech Republic"), ("Ireland", "Republic of Ireland"), ("Aston Villa", "Aston Villa FC"), ("RKVV Zwalu VFC", "RKVV Zwaluw VFC")):
            self.assertTrue(same_match.alike(one, other), (one, other))
        for one, other in (("Barnet", "Wigan"), ("FC United", "Leeds United"), ("Real Madrid", "Real Betis"), ("Sporting CP", "Sporting Gijón"), ("Exeter City", "Bradford City"),
                           ("Club Portugalete", "Club Brugge"), ("AC Milan", "AC Ajaccio"), ("1860", "1904"), ("Al Ain", "Al Hilal"), ("", "Barnet")):
            self.assertFalse(same_match.alike(one, other), (one, other))

    def test_02_numbers_count(self):
        self.assertTrue(same_match.holds("1. FC Kaiserslautern", "Kaiserslautern"))
        for other in ("Home 4", "Home 1"):
            self.assertFalse(same_match.holds("Home 3", other), other)


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB and psycopg")
class Base(unittest.TestCase):
    STATE = "SELECT id, revision, xmin::text FROM core.matches ORDER BY id"
    FOLDER = CUP

    def setUp(self):
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        with self.db.transaction():
            Store(self.db).season(SEASON)

    def one(self, sql, *args):
        found = self.db.execute(sql, args).fetchone()
        return found and found[0]

    def read(self, games, folder=None, declared=None):
        report, (results, fixtures) = [], files(games)
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_collect")  # the collector's own rights
            open_matchday.save(self.db, folder or self.FOLDER, "Cup", SEASON, results, fixtures, NOW, declared_results=len(results) if declared is None else declared, report=report)
        return report

    def seal(self):
        self.db.execute("BEGIN ISOLATION LEVEL REPEATABLE READ")
        self.db.execute("SELECT ops.freeze_identity()")
        self.db.execute("COMMIT")

    def edition(self):
        return self.one("SELECT id FROM core.competition_seasons WHERE cup_key = %s", f"open-matchday:{self.FOLDER}:{SEASON}")

    def club(self, name):
        return self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'team' AND provider = 'open_matchday' AND provider_key = %s", "name:" + name)

    def stored(self, day, home, away, *_):
        return self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'open_matchday' AND provider_key = %s", f"{self.FOLDER}:{SEASON}:{day}|{home}|{away}")

    def shown(self):
        """[(day, home, away, score, round)] the page shows."""
        return sorted((str(d), h, a, (hs, as_) if s == "finished" else None, r) for d, h, a, s, hs, as_, r in self.db.execute(
            "SELECT date, home, away, status, home_score, away_score, gw FROM api.cup_table_rows WHERE competition = %s", (self.FOLDER,)))

    def bind(self, match, key):
        self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('match', 'opta', %s, %s)", (key, match))

    def link(self, game, score=None, day=None):
        """Opta recognises the source's match, and writes on it."""
        found = self.stored(*game)
        self.bind(found, f"opta-{found}")
        self.db.execute("""UPDATE core.matches SET source = 'opta', match_date = coalesce(%s, match_date), revision = revision + 1,
                             status = CASE WHEN %s::int IS NULL THEN status ELSE 'finished' END, home_score = coalesce(%s, home_score), away_score = coalesce(%s, away_score) WHERE id = %s""",
                        (day, score and score[0], *(score or (None, None)), found))
        return found

    def beside(self, game, home, away, score=None):
        """Opta adds its own match: `home` and `away` are its clubs, a name of its own or the id of the club it knows."""
        clubs = [c if isinstance(c, int) else self.one("INSERT INTO core.teams(name) VALUES (%s) RETURNING id", c) for c in (home, away)]
        found = self.one("""INSERT INTO core.matches(season_id, competition_season_id, home_team_id, away_team_id, status, home_score, away_score, match_date, source)
                            VALUES (2026, %s, %s, %s, %s, %s, %s, %s, 'opta') RETURNING id""", self.edition(), *clubs, "finished" if score else "not_started", *(score or (None, None)), game[0])
        self.bind(found, f"opta-{found}")
        return found

    def under(self, game):
        """The source's match `game`, stored as its former reads did: its own clubs, its own key."""
        day, home, away, score, _ = game
        clubs = [self.club(c) or self.one("INSERT INTO core.teams(name) VALUES (%s) RETURNING id", c) for c in (home, away)]
        found = self.one("""INSERT INTO core.matches(season_id, competition_season_id, home_team_id, away_team_id, home_team_name, away_team_name, status, home_score, away_score, match_date, source)
                            VALUES (2026, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'open_matchday') RETURNING id""", self.edition(), *clubs, home, away, "finished" if score else "not_started", *(score or (None, None)), day)
        self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('match', 'open_matchday', %s, %s)", (f"{self.FOLDER}:{SEASON}:{day}|{home}|{away}", found))
        return found

    def row(self, found):
        return self.db.execute("SELECT match_date::text, status::text, home_score, away_score, source::text FROM core.matches WHERE id = %s", (found,)).fetchone()

    def again(self, games, codes=()):
        state = self.db.execute(self.STATE).fetchall()
        self.assertEqual([code for code, _ in self.read(games)], list(codes))
        self.assertEqual(self.db.execute(self.STATE).fetchall(), state)

    def night(self):
        """What a night of ours writes about every match, by the calculations themselves: its forecast, the strength of its clubs, its players' figures (none), its place in the calendar."""
        from vega import dated_players, forecast, ml_observations, power
        with contextlib.redirect_stdout(io.StringIO()):
            power.refresh_elo(self.db)
            forecast.refresh(self.db, 2026)
            dated_players.start_round()
            dated_players.drain(self.db)
            ml_observations.seed_initial_schedule_observations(self.db)
        return {table: {match for (match,) in self.db.execute(f"SELECT match_id FROM {table}")} for table in COMPUTED}

    def refused(self, code, games):
        state = self.db.execute(self.STATE).fetchall()
        with self.assertRaises(SourceError) as caught:
            self.read(games)
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(self.db.execute(self.STATE).fetchall(), state)


class Rows(Base):
    """A. The rows of the files."""

    def setUp(self):
        super().setUp()
        self.read([*FIRST, *SECOND])
        self.seal()

    def test_01_a_club_the_source_renamed_is_the_same_club(self):
        clubs, ids = self.one("SELECT count(*) FROM core.teams"), self.db.execute("SELECT id FROM core.matches ORDER BY 1").fetchall()
        third = [("2027-01-09", "Cambridge United", "Arsenal", None, "3"), ("2027-01-10", "Everton", "Wycombe Wanderers", None, "3")]
        games = [*renamed(FIRST), *renamed(PLAYED), *third]
        self.assertEqual(self.read(games), [])
        expected = sorted([*FIRST, *PLAYED, ("2027-01-09", "Cambridge Utd", "Arsenal", None, "3"), ("2027-01-10", "Everton", "Wycombe", None, "3")])
        self.assertEqual(self.shown(), expected)
        self.assertEqual([i for i in self.db.execute("SELECT id FROM core.matches ORDER BY 1").fetchall() if i in ids], ids)
        self.assertEqual(self.one("SELECT count(*) FROM core.teams"), clubs + 2)
        self.again(games)
        # The first round leaves the window; the new names are still told by the second.
        self.assertEqual(self.read(renamed([*PLAYED, *third])), [])
        self.assertEqual(self.shown(), expected)

    def test_02_two_clubs_of_one_word_keep_their_matches(self):
        others = [("2026-11-06", "Bristol City", "Cambridge City", (1, 0), "1"), ("2026-11-07", "Sheffield Utd", "Oldham Boro", (2, 1), "1")]
        games = [*FIRST, *SECOND, *others]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))
        self.again(games)

    def test_02_another_match_the_same_day(self):
        """The same names with another score, and a tie whose opponent changes for a club the cup did not have."""
        other = (FIRST[1][0], "Accrington Stanley", "Wycombe Wanderers", (4, 0), "1")
        twice = ("2026-11-07", "Barnet", "Leeds", (1, 1), "1")  # the files have Barnet play twice that day: both are written
        games = [*FIRST, other, twice, SECOND[0], (*SECOND[1][:2], "Leeds", None, "2"), SECOND[2]]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))

    def test_02_a_fixture_moves_and_another_takes_its_day(self):
        """In one league, "Warrington" and "Warrington Rylands"; and a day taken over by another club altogether."""
        later = [("2027-01-16", "Hyde", "Warrington", None, "9"), ("2027-01-16", "Chester", "Leek", None, "9"), ("2027-01-23", "Hyde", "Warrington Rylands", None, "10"), ("2027-01-23", "Telford", "Leek", None, "10")]
        self.read([*FIRST, *SECOND, *later])
        ids = {g[1:3]: self.stored(*g) for g in later}
        swapped = [(later[2][0], *later[0][1:]), (later[3][0], *later[1][1:]), (later[0][0], *later[2][1:]), (later[1][0], *later[3][1:])]
        games = [*FIRST, *SECOND, *swapped]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))
        self.assertEqual({g[1:3]: self.one(
            "SELECT id FROM core.matches WHERE home_team_name = %s AND away_team_name = %s AND status = 'not_started'", *g[1:3]) for g in later}, ids)
        self.again(games)
        # Only one of the two moves: the day it leaves goes to a club the edition has.
        games = [*FIRST, *SECOND, ("2027-02-06", *swapped[0][1:]), swapped[1], ("2027-01-23", "Hyde", "Leek", None, "11"), *swapped[2:]]
        self.read(games)
        self.assertEqual(self.shown(), sorted(games))

    def test_03_one_match_given_twice_by_the_files(self):
        fresh_tie = ("2026-12-01", "Bradford City", "Wimborne", (4, 0), "2")
        twice = [*renamed([FIRST[1]]), fresh_tie, ("2026-12-01", "Bradford City", "Wimborne Town", (4, 0), "2")]
        coming = ("2027-01-09", "Nottingham", "Liverpool", None, "3")
        games = [*FIRST, *SECOND, *twice, coming, ("2027-01-09", "Nottingham Forest", "Liverpool", None, "8")]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *SECOND, fresh_tie, coming]))
        self.again(games)
        # The first day leaves the window: the files are still that whole window.
        self.assertEqual(self.read(games[1:]), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *SECOND, fresh_tie, coming]))

    def test_03_one_match_stored_twice_by_the_source(self):
        """The Dutch cup: each read before this rule stored the source's two spellings as two matches."""
        other = [("2026-11-07", "Accrington Stanley", "Wycombe Wanderers", (0, 2), "1"), ("2026-12-05", "Barnet FC", "Wigan", None, "2")]
        for game in other:
            self.under(game)
        kept, gone = [self.stored(*FIRST[1]), self.stored(*SECOND[1])], [self.stored(*g) for g in other]
        games = [*FIRST, *PLAYED, *other]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *PLAYED]))
        self.assertEqual([self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", i) for i in gone], kept)
        self.again(games)

    def test_04_a_new_round(self):
        games = [*FIRST, *PLAYED, ("2027-01-09", "Barnet", "Arsenal", None, "3")]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))
        self.again(games)


class Opta(Base):
    """B. Opta's matches."""

    def setUp(self):
        super().setUp()
        self.read([*FIRST, *SECOND])

    def test_05_a_match_opta_holds_is_not_written(self):
        first = self.link(FIRST[0])
        second = self.link(SECOND[0], (2, 0))
        moved = self.link(SECOND[1], (0, 1), "2026-12-06")
        self.seal()
        differ = ["SCORES_DIFFER"] * 2  # 9-9 and 3-0: more goals than Opta's 1-0 and 2-0 (FAILURE_MODES_EXTRA_TIME_DOUBLES.md, 11)
        third = ("2027-01-09", "Barnet", "Arsenal", None, "3")
        games = [(*FIRST[0][:3], (9, 9), "1"), *FIRST[1:], (*SECOND[0][:3], (3, 0), "2"), ("2026-12-06", *PLAYED[1][1:]), PLAYED[2], third]
        self.assertEqual([code for code, _ in self.read(games)], differ)
        self.assertEqual([self.row(i) for i in (first, second, moved)], [("2026-11-06", "finished", 1, 0, "opta"), ("2026-12-05", "finished", 2, 0, "opta"), ("2026-12-06", "finished", 0, 1, "opta")])
        self.assertEqual(self.shown(), sorted([*FIRST, PLAYED[0], ("2026-12-06", *PLAYED[1][1:]), PLAYED[2], third]))
        self.again(games, differ)
        # The source gives the second round another number: Opta's matches follow, and nothing else of them.
        rows, games = [self.row(i) for i in (first, second, moved)], [(*g[:4], "5") if g[4] == "2" else g for g in games]
        self.assertEqual([code for code, _ in self.read(games)], differ)
        self.assertEqual({g[4] for g in self.shown() if g[0] in ("2026-12-05", "2026-12-06")}, {"5"})
        self.assertEqual([self.row(i) for i in (first, second, moved)], rows)
        self.again(games, differ)

    def test_06_a_match_opta_added_is_the_file_s_row(self):
        tie = ("2026-12-12", "Bristol Rovers", "Arsenal", (1, 2), "3")
        other = ("2027-01-09", "Leeds", "Everton", None, "3")
        mine = self.beside(tie, self.club("Bristol Rovers"), "Arsenal Football Club", (1, 1))
        coming = self.beside(other, "Leeds United FC", "Everton FC 1878")
        self.seal()
        games = [*FIRST, *PLAYED, tie, other]
        self.assertEqual([code for code, _ in self.read(games)], ["SCORES_DIFFER"])
        self.assertEqual(self.shown(), sorted([*FIRST, *PLAYED, (*tie[:3], (1, 1), "3"), other]))  # its names and round, Opta's score
        self.assertEqual((self.row(mine), self.row(coming)), (("2026-12-12", "finished", 1, 1, "opta"), ("2027-01-09", "not_started", None, None, "opta")))
        self.again(games, ["SCORES_DIFFER"])

    def test_07_the_source_s_own_match_beside_opta_s_goes(self):
        """Two of them, one not played yet for the source, one with the same score; the file repeats them, or no longer has them."""
        own = [self.stored(*SECOND[0]), self.stored(*FIRST[1])]
        kept = [self.beside(SECOND[0], self.club("Bristol Rovers"), "Wycombe Wanderers FC", (2, 0)), self.beside(FIRST[1], "Accrington Stanley FC", "Wycombe Wanderers Football", (0, 2))]
        self.seal()
        games = [*FIRST, *PLAYED]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))
        self.assertEqual([self.one("SELECT count(*) FROM core.matches WHERE id = %s", i) for i in (*own, *kept)], [0, 0, 1, 1])
        self.assertEqual([self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", i) for i in own], kept)
        from vega.panna.identity_guard import check_snapshot
        with self.db.transaction():
            self.db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ")
            self.assertTrue(check_snapshot(self.db)["ok"])
        self.again(games)

    def test_07_three_names_for_one_club(self):
        """Deportivo: the source writes it two ways, Opta a third. What the first read decides, the next one repeats."""
        self.beside(FIRST[4], "Oldham Athletic AFC", "The Wednesday", (2, 1))
        self.db.execute("UPDATE core.matches SET home_team_id = %s WHERE source = 'opta'", (self.club("Oldham"),))
        games = [*FIRST, *PLAYED, (*FIRST[4][:2], "Sheff W", (2, 1), "4"), ("2026-12-12", "Sheff W", "Arsenal", (0, 1), "3"), ("2026-12-12", "Sheffield Wed", "Arsenal", (0, 1), "3")]
        self.assertEqual(self.read(games), [])
        shown = self.shown()
        self.assertEqual(len(shown), len(FIRST) + len(PLAYED) + 1)
        self.again(games)
        self.assertEqual(self.shown(), shown)

    def test_07_the_row_under_the_match_s_own_key_first(self):
        """Mierlo-Hout: the files give a match of Opta's twice, first under the name the base held beside it."""
        self.link(FIRST[1])
        other = (FIRST[1][0], "Accrington Stanley", "Wycombe Wanderers", (0, 2), "1")
        self.under(other)
        games = [FIRST[0], other, *FIRST[2:], FIRST[1], *SECOND]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *SECOND]))
        self.again(games)

    def test_07_the_files_say_it_is_played(self):
        """Portugalete - Deportivo: not played when it was stored, played in the files read now, as Opta already has it."""
        self.link(SECOND[0], (2, 0))
        other = self.under(("2026-12-05", "Bristol Rovers", "Wanderers of High Wycombe", None, "2"))
        games = [*FIRST, PLAYED[0], ("2026-12-05", "Bristol Rovers", "Wanderers of High Wycombe", (2, 0), "2"), *PLAYED[1:]]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *PLAYED]))
        self.assertEqual(self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", other), self.stored(*SECOND[0]))
        self.again(games)

    def test_07_two_of_the_source_and_one_of_opta(self):
        """Both addresses lead to the match that stays."""
        own = [self.stored(*FIRST[1]), self.under((FIRST[1][0], "Accrington Stanley", "Wycombe Wanderers", (0, 2), "1"))]
        opta = self.beside(FIRST[1], self.club("Accrington"), "Wycombe Wanderers FC", (0, 2))
        self.assertEqual(self.read([*FIRST, *SECOND]), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *SECOND]))
        self.assertEqual([self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", i) for i in own], [opta, opta])

    def test_07_a_night_of_our_calculations_holds_nothing(self):
        """The night of 26 December: 219 matches to take out, none went. Each was held by what our calculations had written about it, as they do about every match."""
        own, coming = self.stored(*FIRST[1]), self.stored(*SECOND[0])
        kept = [self.beside(FIRST[1], "Accrington Stanley FC", "Wycombe Wanderers Football", (0, 2)), self.beside(SECOND[0], self.club("Bristol Rovers"), "Wycombe Wanderers FC", (2, 0))]
        self.seal()
        elo, players, calendar = self.night().values()
        self.assertEqual((own in elo, own in players, coming in calendar), (True, True, True))
        games = [*FIRST, *PLAYED]
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.shown(), sorted(games))
        self.assertEqual([self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", i) for i in (own, coming)], kept)
        from vega.worker import elo_due
        self.assertTrue(elo_due(self.db))  # the strengths are worked out again without it
        elo, players, _ = self.night().values()
        self.assertFalse({own, coming} & (elo | players))
        self.assertFalse(elo_due(self.db))
        self.again(games)

    def test_07_a_cup_whose_strengths_another_source_gives(self):
        """The DFB-Pokal: no strength is worked out from its rows, its six matches stayed all the same."""
        self.FOLDER = "GER_CUP_dfb-pokal"
        self.read([*FIRST, *SECOND])
        own = self.stored(*FIRST[1])
        self.beside(FIRST[1], "Accrington Stanley FC", "Wycombe Wanderers Football", (0, 2))
        self.seal()
        elo, players, _ = self.night().values()
        self.assertEqual((own in elo, own in players), (False, True))
        self.assertEqual(self.read([*FIRST, *SECOND]), [])
        self.assertEqual(self.shown(), sorted([*FIRST, *SECOND]))

    def test_07_something_else_holds_it(self):
        own = self.stored(*FIRST[1])
        self.beside(FIRST[1], "Accrington Stanley FC", "Wycombe Wanderers Football", (0, 2))
        self.db.execute("UPDATE core.matches SET attendance = 4000 WHERE id = %s", (own,))
        report = self.read([*FIRST, *SECOND])
        self.assertEqual([code for code, _ in report], ["MATCH_HAS_DEPENDENTS"])
        self.assertEqual(self.row(own), ("2026-11-07", "finished", 0, 2, "open_matchday"))
        self.assertIsNone(self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", own))
        self.again([*FIRST, *SECOND], ["MATCH_HAS_DEPENDENTS"])

    def test_08_two_scores_stay(self):
        own = self.stored(*FIRST[5])
        opta = self.beside(FIRST[5], "Stafford Rangers FC", self.club("Grimsby"), (2, 2))
        self.read([*FIRST, *SECOND])
        self.assertEqual((self.row(own)[2:4], self.row(opta)[2:4]), ((3, 3), (2, 2)))
        self.again([*FIRST, *SECOND], ["SCORES_DIFFER"])

    def test_08_a_result_opta_has_not_yet_stays(self):
        own = self.stored(*FIRST[5])
        self.beside(FIRST[5], "Stafford Rangers FC", self.club("Grimsby"))
        self.read([*FIRST, *SECOND])
        self.assertEqual(self.row(own)[1:4], ("finished", 3, 3))


class ExtraTime(Base):
    """Opta's score after 90 minutes, the source's final one: docs/audits/2026-12-25/FAILURE_MODES_EXTRA_TIME_DOUBLES.md."""

    TIE = FIRST[5]  # Stafford - Grimsby, 3-3 for the source

    def setUp(self):
        super().setUp()
        self.read([*FIRST, *SECOND])
        self.own = self.stored(*self.TIE)
        self.opta = self.beside(self.TIE, "Stafford Rangers FC", self.club("Grimsby"), (2, 2))
        self.seal()

    def review(self, at_90=(2, 2), score=(3, 3), shoot_out=(4, 5), tie=None):
        key = f"{self.FOLDER}:{SEASON}:{'|'.join((tie or self.TIE)[:3])}"
        return patch.dict(open_matchday_history.FINALS, {key: {"at_90": list(at_90), "after_extra_time": list(score), "shoot_out": shoot_out and list(shoot_out)}})

    def scores(self, found=None):
        return self.db.execute("""SELECT home_score, away_score, home_score_90, away_score_90, home_score_et, away_score_et, home_penalty_score, away_penalty_score
                                  FROM core.matches WHERE id = %s""", (found or self.opta,)).fetchone()

    def test_01_a_reviewed_tie_is_one_row(self):
        with self.review():
            self.assertEqual(self.read([*FIRST, *SECOND]), [])
            self.assertEqual(self.shown(), sorted([*FIRST, *SECOND]))
            self.assertEqual(self.scores(), (3, 3, 2, 2, 3, 3, 4, 5))
            self.assertEqual(self.one("SELECT match_id FROM core.match_redirects WHERE old_match_id = %s", self.own), self.opta)
            self.again([*FIRST, *SECOND])

    def test_01_neither_club_is_known(self):
        grimsby = self.one("INSERT INTO core.teams(name) VALUES ('Grimsby Town FC') RETURNING id")
        self.db.execute("UPDATE core.matches SET away_team_id = %s WHERE id = %s", (grimsby, self.opta))
        for score, twice in (((2, 2), 0), ((3, 1), 1), ((4, 4), 1)):  # level and fewer goals: one tie. Decided, or more goals: two
            with self.subTest(score=score), self.db.transaction(force_rollback=True):
                self.db.execute("UPDATE core.matches SET home_score = %s, away_score = %s WHERE id = %s", (*score, self.opta))
                with self.review():
                    self.read([*FIRST, *SECOND])
                self.db.execute("RESET ROLE")
                self.assertEqual(len(self.shown()), 9 + twice)

    def test_01_two_decided_scores_are_not_one_tie(self):
        tie = ("2026-12-12", "Leeds", "Everton", (3, 1), "3")
        self.beside(tie, "Leeds United FC", "Everton FC 1878", (0, 2))
        with self.review():
            self.read([*FIRST, *PLAYED, tie])
        self.assertIn(tie, self.shown())

    def test_02_a_shoot_out_is_not_a_goal(self):
        """Brechin - Buckie Thistle: 3-2 in the source."""
        with self.db.transaction():
            self.db.execute("UPDATE core.matches SET away_score = 2 WHERE id = %s", (self.own,))
        games = [*FIRST[:5], (*self.TIE[:3], (3, 2), "1"), *SECOND]
        with self.review(score=(2, 2), shoot_out=(4, 2)):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.scores(), (2, 2, 2, 2, 2, 2, 4, 2))
            self.assertEqual(self.shown(), sorted([*FIRST[:5], (*self.TIE[:3], (2, 2), "1"), *SECOND]))
            self.again(games)

    def test_02_without_a_shoot_out(self):
        with self.review(score=(3, 2), shoot_out=None):
            self.read([*FIRST, *SECOND])
            self.assertEqual(self.scores(), (3, 2, 2, 2, 3, 2, None, None))

    def test_03_the_files_no_longer_have_it(self):
        # The source's match left the window before this read; then the whole round does.
        with self.review():
            games = [g for g in (*FIRST, *PLAYED) if g[0] > FIRST[0][0]]
            self.read(games)
            self.assertEqual(self.scores()[:2], (3, 3))
            self.assertEqual(self.read(PLAYED), [])
            self.assertEqual((self.scores()[:2], len(self.shown())), ((3, 3), 9))
            self.again(PLAYED)

    def test_04_opta_s_import_puts_its_score_back(self):
        with self.review():
            self.read([*FIRST, *SECOND])
            for games in ([*FIRST, *PLAYED], PLAYED):  # with the tie in the files, then without it
                self.db.execute("""UPDATE core.matches SET home_score = 2, away_score = 2, home_score_90 = NULL, away_score_90 = NULL, home_score_et = NULL, away_score_et = NULL,
                                     home_penalty_score = NULL, away_penalty_score = NULL, revision = revision + 1 WHERE id = %s""", (self.opta,))
                self.read(games)
                self.assertEqual(self.scores(), (3, 3, 2, 2, 3, 3, 4, 5))

    def test_05_opta_corrects_its_score(self):
        self.db.execute("UPDATE core.matches SET home_score = 1 WHERE id = %s", (self.opta,))
        with self.review():
            self.assertEqual([code for code, _ in self.read([*FIRST, *SECOND])], ["SCORES_DIFFER"])
            self.assertEqual((self.scores()[:4], self.row(self.own)[2:4]), ((1, 2, None, None), (3, 3)))

    def test_06_nobody_has_reviewed_it(self):
        report = self.read([*FIRST, *SECOND])
        self.assertEqual([code for code, _ in report], ["SCORES_DIFFER"])
        self.assertIn("3-3", report[0][1])
        self.assertIn("2-2", report[0][1])
        self.assertEqual((self.scores()[:4], self.row(self.own)[2:4]), ((2, 2, None, None), (3, 3)))
        self.again([*FIRST, *SECOND], ["SCORES_DIFFER"])

    def test_07_opta_does_not_have_it(self):
        with self.review(tie=FIRST[0], at_90=(0, 0), score=(9, 9)), self.review():
            self.read([*FIRST, *SECOND])
            self.assertEqual(self.row(self.stored(*FIRST[0]))[2:4], (1, 0))

    def test_08_the_initials_of_a_club(self):
        tie, other = ("2026-12-01", "TOGB", "Katwijk", (3, 2), "2"), ("2026-12-01", "Quick Boys", "AFC", (1, 6), "2")
        self.read([*FIRST, *SECOND, tie, other], declared=8)
        for game, home, away in ((tie, "Tot Ons Genoegen Berkel", "vv Katwijk Elf"), (other, "RKSV Groene Quick", "Amsterdamsche FC")):
            self.beside(game, home, away, game[3])
        with self.review():
            self.assertEqual(self.read([*FIRST, *SECOND, tie, other]), [])
            self.assertEqual(self.shown(), sorted([*FIRST, *SECOND, tie, other]))
            self.again([*FIRST, *SECOND, tie, other])

    def alone(self, score=(2, 2)):
        """Opta took the source's row: one match under both keys, with the score after 90 minutes."""
        self.db.execute("RESET ROLE")
        for match in (self.opta, self.own):
            self.db.execute("DELETE FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'opta' AND entity_id = %s", (match,))
        self.db.execute("DELETE FROM core.matches WHERE id = %s", (self.opta,))
        self.link(self.TIE, score)
        self.seal()

    def test_09_opta_took_the_row(self):
        self.alone()
        with self.review():
            self.assertEqual(self.read([*FIRST, *SECOND]), [])
            self.assertEqual(self.scores(self.own), (3, 3, 2, 2, 3, 3, 4, 5))
            self.assertEqual(self.shown(), sorted([*FIRST, *SECOND]))
            self.again([*FIRST, *SECOND])

    def test_09_on_another_day_in_the_files(self):
        self.alone()
        moved = (str(date.fromisoformat(self.TIE[0]) + timedelta(days=1)), *self.TIE[1:])
        games = [*FIRST[:5], moved, *SECOND]
        with self.review(tie=moved):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.scores(self.own), (3, 3, 2, 2, 3, 3, 4, 5))
            self.again(games)

    def test_09_the_files_no_longer_have_it(self):
        self.alone()
        with self.review():
            for games in ([g for g in (*FIRST, *PLAYED) if g[0] > FIRST[0][0]], PLAYED):
                self.assertEqual(self.read(games), [])
                self.assertEqual(self.scores(self.own), (3, 3, 2, 2, 3, 3, 4, 5))
            self.again(PLAYED)

    def test_09_opta_had_it_first(self):
        tie = ("2026-12-12", "Stafford", "Everton", (2, 2), "3")
        found = self.beside(tie, self.club("Stafford"), "Everton FC", (1, 1))
        with self.review(at_90=(1, 1), score=(2, 2), shoot_out=(4, 3), tie=tie), self.review():
            self.assertEqual(self.read([*FIRST, *PLAYED, tie]), [])
            self.assertEqual(self.scores(found), (2, 2, 1, 1, 2, 2, 4, 3))
            self.again([*FIRST, *PLAYED, tie])

    def test_10_opta_writes_again(self):
        self.alone()
        with self.review():
            self.read([*FIRST, *SECOND])
            for score, shown, codes in (((2, 2), (3, 3), []), ((2, 1), (2, 1), ["SCORES_DIFFER"])):  # its score put back, then corrected
                self.db.execute("""UPDATE core.matches SET home_score = %s, away_score = %s, home_score_90 = NULL, away_score_90 = NULL, home_score_et = NULL, away_score_et = NULL,
                                     home_penalty_score = NULL, away_penalty_score = NULL, revision = revision + 1 WHERE id = %s""", (*score, self.own))
                self.assertEqual([code for code, _ in self.read([*FIRST, *SECOND])], codes)
                self.assertEqual(self.scores(self.own)[:2], shown)

    def test_11_nobody_has_reviewed_it(self):
        self.alone()
        for score, codes in (((2, 2), ["SCORES_DIFFER"]), ((3, 2), ["SCORES_DIFFER"]), ((3, 3), []), ((4, 4), []), ((4, 2), [])):
            with self.subTest(score=score):
                self.db.execute("UPDATE core.matches SET home_score = %s, away_score = %s, revision = revision + 1 WHERE id = %s", (*score, self.own))
                report = self.read([*FIRST, *SECOND])
                self.assertEqual([code for code, _ in report], codes)
                self.assertEqual(self.scores(self.own)[:4], (*score, None, None))
                if codes:
                    self.assertIn("3-3", report[0][1])
                    self.assertIn("-".join(map(str, score)), report[0][1])

    def test_11_the_goal_more_is_the_shoot_out(self):
        self.alone()
        games = [*FIRST[:5], (*self.TIE[:3], (3, 2), "1"), *SECOND]
        for shoot_out, codes in (((4, 2), []), ((2, 4), ["SCORES_DIFFER"]), ((None, None), ["SCORES_DIFFER"])):
            with self.subTest(shoot_out=shoot_out):
                self.db.execute("UPDATE core.matches SET home_penalty_score = %s, away_penalty_score = %s, revision = revision + 1 WHERE id = %s", (*shoot_out, self.own))
                self.assertEqual([code for code, _ in self.read(games)], codes)
                self.assertEqual(self.scores(self.own)[:2], (2, 2))

    def test_the_twenty_two_reviewed(self):
        reviewed = {id(v): v for v in open_matchday_history.FINALS.values()}.values()
        self.assertEqual(len(reviewed), 22)
        second_leg = open_matchday_history.FINALS["ESP_CUP_copa-del-rey:2026/2027:2026-10-11|Atlético Unión Güímar|Sporting Hortaleza"]
        for final in reviewed:
            self.assertTrue(final["evidence"], final)
            self.assertEqual(final["at_90"][0] == final["at_90"][1], final is not second_leg, final)  # extra time follows a level score
            self.assertNotEqual(final["at_90"] if final["shoot_out"] is None else None, final["after_extra_time"], final)
            self.assertTrue(all(a >= b for a, b in zip(final["after_extra_time"], final["at_90"])), final)
            self.assertEqual(final["shoot_out"] is not None, final["after_extra_time"][0] == final["after_extra_time"][1] and final is not second_leg, final)


class Withdrawn(Base):
    """C. The results a source withdraws, in a league Opta does not bring: only a reviewed one is let go, or kept."""

    FOLDER = LEAGUE
    GONE = WALES[33]  # a result of the sixth round

    def setUp(self):
        super().setUp()
        self.read(WALES)
        self.seal()
        self.id = self.stored(*self.GONE)
        self.key = f"{self.FOLDER}:{SEASON}:{'|'.join(self.GONE[:3])}"

    def without(self, *games):
        return [g for g in WALES if g not in games]

    def test_09_a_result_withdrawn_is_refused_until_it_is_reviewed(self):
        later = str(date.fromisoformat(self.GONE[0]) + timedelta(days=17))
        self.refused("SNAPSHOT_DROPS_RESULT", self.without(self.GONE))
        for score in (None, (0, 0)):
            self.refused("SNAPSHOT_DROPS_RESULT", [*self.without(self.GONE), (later, *self.GONE[1:3], score, self.GONE[4])])

    def test_10_a_match_abandoned_and_played_again(self):
        """Caernarfon - Haverfordwest: the score of the first evening goes, the match of the second comes."""
        games = [*self.without(self.GONE), (str(date.fromisoformat(self.GONE[0]) + timedelta(days=17)), *self.GONE[1:3], (0, 0), self.GONE[4])]
        with patch.dict(snapshot.RETRACTIONS, {("open_matchday", self.key): "test: reviewed"}):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.shown(), sorted(games))
            self.again(games)
            self.refused("SNAPSHOT_DROPS_RESULT", [g for g in games if g != WALES[40]])  # that match alone

    def test_10_after_a_night_of_our_calculations(self):
        """Caernarfon - Haverfordwest was still shown on 26 December: they held it too."""
        games = [*self.without(self.GONE), (str(date.fromisoformat(self.GONE[0]) + timedelta(days=17)), *self.GONE[1:3], (0, 0), self.GONE[4])]
        elo, players, _ = self.night().values()
        self.assertEqual((self.id in elo, self.id in players), (True, True))
        with patch.dict(snapshot.RETRACTIONS, {("open_matchday", self.key): "test: reviewed"}):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.shown(), sorted(games))
            self.again(games)

    def test_10_and_the_window_slides(self):
        games = [*(g for g in self.without(self.GONE) if g[0] > WALES[5][0]), (str(date.fromisoformat(self.GONE[0]) + timedelta(days=17)), *self.GONE[1:3], (0, 0), self.GONE[4])]
        self.refused("SNAPSHOT_DROPS_RESULT", games)
        with patch.dict(snapshot.RETRACTIONS, {("open_matchday", self.key): "test: reviewed"}):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.shown(), sorted([*WALES[:6], *games]))
            self.again(games)

    def test_11_a_result_the_source_forgot(self):
        """Cleethorpes - Quorn: attested, it stays; the rest is written."""
        coming = next(g for g in WALES if not g[3])
        games = [(*g[:3], (5, 0), g[4]) if g == coming else g for g in self.without(self.GONE)]
        with patch.dict(open_matchday_history.RESULTS, {self.key: {"provider_key": self.key, "score": list(self.GONE[3]), "round": self.GONE[4]}}):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.shown(), sorted((*g[:3], (5, 0), g[4]) if g == coming else g for g in WALES))
            self.again(games)
            self.refused("SNAPSHOT_DROPS_RESULT", [])

    def test_12_a_file_that_is_not_the_edition_is_refused(self):
        self.refused("SNAPSHOT_DROPS_RESULT", [])
        self.refused("SNAPSHOT_DROPS_RESULT", [g for g in WALES if not g[3]])
        self.refused("SNAPSHOT_DROPS_RESULT", [g for g in WALES if not g[3] or g[0] < "2026-10-01"])
        self.refused("SNAPSHOT_DROPS_RESULT", [(str(date.fromisoformat(g[0]) + timedelta(days=364)), g[1], g[2], None, g[4]) for g in WALES])

    def test_13_a_result_given_as_unplayed_is_refused(self):
        self.refused("RESULT_DOWNGRADED", [(*g[:3], None, g[4]) if g == self.GONE else g for g in WALES])

    def test_14_a_match_of_another_source_is_refused(self):
        self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('match', 'pitchapi', 'm_wales', %s)", (self.id,))
        self.refused("SHARED_MATCH", [(*g[:3], (7, 7), g[4]) if g == self.GONE else g for g in WALES])


class Truncated(Base):
    """C12 on a cup Opta holds: its matches no longer reach the guard."""

    def test_12_with_opta_s_matches(self):
        self.read([*FIRST, *SECOND])
        for game in FIRST:
            self.link(game)
        self.refused("SNAPSHOT_DROPS_RESULT", [])
        self.refused("SNAPSHOT_DROPS_RESULT", SECOND)
        self.refused("SNAPSHOT_DROPS_RESULT", [*FIRST[:2], *SECOND])


if __name__ == "__main__":
    unittest.main()
