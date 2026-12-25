"""Standings at a season change, and between a match and the night.

Failure modes, written first: docs/audits/2026-12-24/FAILURE_MODES_STANDINGS_SEASON_CHANGE.md (the numbers in the names).
The clubs, the conferences, the calendars and the single table are real: MLS and USL Championship on 24 December 2026.

Needs VEGA_V2_SOURCES_TEST_DSN on a disposable local base.
"""

from collections import defaultdict
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import types
import unittest
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

try:
    import psycopg
except ImportError:
    psycopg = None

from vega import sources, worker as worker_mod  # noqa: E402
from vega.sources import SourceError, normalize, sportscore  # noqa: E402

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
FIXTURES = ROOT / "tests" / "fixtures" / "sportscore"
REAL = json.loads((FIXTURES / "conferences-2026-12-24.json").read_text(encoding="utf-8"))["leagues"]
MLS_WIDGET = json.loads((FIXTURES / "mls-widget-2026-12-24.json").read_text(encoding="utf-8"))["answer"]
MLS, USL, PLAIN = "l_0eg6C9", "l_3yVUAO", "l_0uqFK8"
OLD, NEW = 8901, 8902  # the edition that ends, the one that opens
OPENING = datetime(2027, 2, 1, 3, 11, tzinfo=timezone.utc)
KICKOFF = datetime(2027, 2, 6, 20, tzinfo=timezone.utc)
FIELDS = ("p", "w", "d", "l", "gf", "ga")


def once_each(clubs):
    """The rounds of a calendar in which every club meets every other once (circle method)."""
    ring = list(clubs) + ([None] if len(clubs) % 2 else [])
    rounds = []
    for n in range(len(ring) - 1):
        pairs = [(ring[i], ring[-1 - i]) for i in range(len(ring) // 2)]
        rounds.append([(a, b) if (n + i) % 2 else (b, a) for i, (a, b) in enumerate(pairs) if a is not None and b is not None])
        ring = [ring[0], ring[-1], *ring[1:-1]]
    return rounds


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB and psycopg")
class SeasonChangeBase(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from template_base import fresh
        from vega.store import Store

        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_sources_test":
            raise RuntimeError("dedicated local sources DB required")
        cls.db = fresh(DSN)
        with cls.db.transaction():
            for label in ("2026/2027", "2027/2028"):
                Store(cls.db).season(label)

    @classmethod
    def tearDownClass(cls):
        cls.db.close()

    def setUp(self):
        self.tx = self.db.transaction()
        self.tx.__enter__()
        self.addCleanup(self.tx.__exit__, psycopg.Rollback, psycopg.Rollback(), None)
        self.ids, self.names = {}, {}

    # The base ---------------------------------------------------------------------------------------------------------

    def club(self, key, name):
        if key not in self.ids:
            self.ids[key] = 20000 + len(self.ids)
            self.names[self.ids[key]] = name
            self.db.execute("INSERT INTO core.teams(id, name) VALUES (%s, %s)", (self.ids[key], name))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, entity_id, provider, provider_key, is_current) VALUES ('team', %s, 'pitchapi', %s, true)",
                            (self.ids[key], key))
        return self.ids[key]

    def league(self, key, name="Demo League", country="USA"):
        self.db.execute("INSERT INTO core.countries(code) VALUES (%s) ON CONFLICT DO NOTHING", (country,))
        self.db.execute("INSERT INTO core.competitions(id, name, country_code, kind) VALUES (8900, %s, %s, 'league')", (name, country))
        self.db.execute("INSERT INTO core.provider_ids(entity_type, entity_id, provider, provider_key, is_current) VALUES ('competition', 8900, 'pitchapi', %s, true)", (key,))
        self.key = key

    def edition(self, ident, year, label, clubs, current=True):
        self.db.execute("UPDATE core.competition_seasons SET is_current = false WHERE competition_id = 8900")
        self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, 8900, %s, %s, %s)",
                        (ident, year, label, current))
        for club in clubs:
            self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (ident, club))

    def fixture(self, edition, home, away, at, score=None, *, stage=None, finished=None):
        year = {OLD: 2026, NEW: 2027}[edition]
        round_id = None
        if stage:
            round_id = self.db.execute(
                """INSERT INTO core.rounds(competition_season_id, name, stage) VALUES (%s, %s, %s::core.stage_kind)
                   ON CONFLICT (competition_season_id, name) DO UPDATE SET name = EXCLUDED.name RETURNING id""", (edition, stage, stage)).fetchone()[0]
        return self.db.execute(
            """INSERT INTO core.matches(season_id, competition_season_id, round_id, home_team_id, away_team_id, status, home_score, away_score,
                 kickoff_at, match_date, first_finished_at, source)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'pitchapi') RETURNING id""",
            (year, edition, round_id, home, away, "finished" if score else "not_started", *(score or (None, None)), at, at.date(),
             (finished or at + timedelta(hours=2)) if score else None)).fetchone()[0]

    def play(self, edition, until):
        """Every match kicked off before `until` is finished, with a score that depends on its clubs alone."""
        self.db.execute(
            """UPDATE core.matches SET status = 'finished', home_score = (home_team_id * 7 + away_team_id) %% 4, away_score = (away_team_id * 5 + home_team_id) %% 3,
                 first_finished_at = kickoff_at + interval '2 hours' WHERE competition_season_id = %s AND kickoff_at < %s AND status = 'not_started'""", (edition, until))

    def aggregate(self, edition, at):
        """Agonetic's own table, as the calculator writes it: one flat table, three points a win, no deduction."""
        self.db.execute("DELETE FROM agg.standings WHERE competition_season_id = %s", (edition,))
        self.db.execute(
            """INSERT INTO agg.standings(competition_season_id, team_id, position, played, won, drawn, lost, goals_for, goals_against, points, updated_at)
               SELECT %s, team_id, row_number() OVER (ORDER BY results[2] * 3 + results[3] DESC, results[5] - results[6] DESC, results[5] DESC, team_id),
                 results[1], results[2], results[3], results[4], results[5], results[6], results[2] * 3 + results[3], %s FROM core.table_results(%s)""", (edition, at, edition))

    def real_league(self, key):
        """The league as it is on 24 December 2026: its clubs, its calendar, its accepted conferences."""
        real = REAL[key]
        self.league(key, "MLS" if key == MLS else "USL Championship")
        self.conferences = {name: [self.club(row[0], row[1]) for row in rows] for name, rows in real["tables"].items()}
        self.edition(OLD, 2026, "2026", [club for clubs in self.conferences.values() for club in clubs])
        at = datetime(2026, 2, 21, 20, tzinfo=timezone.utc)
        for home, away, times in real["meetings"]:
            for _ in range(times):
                self.fixture(OLD, self.ids[real["clubs"][home]], self.ids[real["clubs"][away]], at)
        for name, rows in real["tables"].items():
            for rank, (club, _, *figures, points) in enumerate(rows, 1):
                self.db.execute(
                    """INSERT INTO core.standings_official(competition_season_id, group_name, team_id, position, played, won, drawn, lost, goals_for, goals_against,
                         points, basis, source, as_of) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, '{0,0,0,0,0,0}', 'sportscore', '2026-12-06T15:06Z')""",
                    (OLD, name, self.ids[club], rank, *figures, points))

    def sprint(self, key=MLS, rounds=None):
        """MLS 2027: every club against each opponent of its conference once, and nobody else."""
        self.real_league(key)
        self.edition(NEW, 2027, "2027", [club for clubs in self.conferences.values() for club in clubs])
        for clubs in self.conferences.values():
            for n, pairs in enumerate(once_each(clubs)[:rounds]):
                for home, away in pairs:
                    self.fixture(NEW, home, away, KICKOFF + timedelta(days=7 * n))

    # SportScore -------------------------------------------------------------------------------------------------------

    def rows(self, edition, clubs, deductions=()):
        counted = dict(self.db.execute("SELECT team_id, results FROM core.table_results(%s)", (edition,)).fetchall())
        out = []
        for club in clubs:
            figures = dict(zip(FIELDS, counted.get(club, (0,) * 6)))
            out.append(dict(figures, team=self.names[club], pts=figures["w"] * 3 + figures["d"] - dict(deductions).get(club, 0)))
        # Its single table breaks ties on goal difference, then goals.
        out.sort(key=lambda r: (-r["pts"], r["ga"] - r["gf"], -r["gf"], r["team"]))
        return [dict(row, pos=n) for n, row in enumerate(out, 1)]

    def answer(self, *tables):
        return {"sport": "football", "competition_slug": sportscore.LEAGUES[self.key], "tables": [{"group": group, "rows": rows} for group, rows in tables]}

    def single(self, edition=NEW, group="2027"):
        return self.answer((group, self.rows(edition, [club for clubs in self.conferences.values() for club in clubs])))

    def split(self, edition=NEW, names=None):
        return self.answer(*(((names or {}).get(name, name), self.rows(edition, clubs)) for name, clubs in self.conferences.items()))

    def read(self, body, at):
        with self.db.transaction():
            return sportscore.run(self.db, lambda _url: body, "standings:" + self.key, at)

    def refused(self, body, at, code):
        with self.assertRaises(SourceError) as caught:
            self.read(body, at)
        self.assertEqual(caught.exception.code, code, caught.exception.detail)
        return caught.exception.detail or ""

    def stored(self, edition=NEW):
        """{group: [team ids by rank]} of the accepted table."""
        out = defaultdict(list)
        for group, team in self.db.execute(
            "SELECT group_name, team_id FROM core.standings_official WHERE competition_season_id = %s ORDER BY group_name, position", (edition,)):
            out[group].append(team)
        return dict(out)

    def served(self, edition=NEW):
        return self.db.execute(
            "SELECT source, group_name, position, team_id, played, points FROM api.standings WHERE competition_season_id = %s ORDER BY group_name NULLS FIRST, position",
            (edition,)).fetchall()

    def members(self):
        return {name: set(clubs) for name, clubs in self.conferences.items()}

    def assertConferences(self, stored, expected=None):
        self.assertEqual({name: set(clubs) for name, clubs in stored.items()}, expected or self.members())


class ConferenceTest(SeasonChangeBase):
    def test_a1_a_new_season_opens_on_its_two_conferences(self):
        self.sprint()
        self.assertEqual(self.read(self.single(), OPENING), (30, 0))
        self.assertConferences(self.stored())
        served = self.served()
        self.assertEqual({(row[0], row[1]) for row in served}, {("sportscore", "East"), ("sportscore", "West")})
        self.assertEqual([row[2] for row in served if row[1] == "East"], list(range(1, 16)))
        self.assertEqual({row[4] for row in served}, {0})

    def test_a2_the_figures_are_sportscore_s_and_the_rank_the_conference_s(self):
        self.sprint()
        self.read(self.single(), OPENING)
        self.play(NEW, KICKOFF + timedelta(days=20))
        body = self.single()
        self.read(body, KICKOFF + timedelta(days=20))
        self.assertConferences(self.stored())
        sent = {row["team"]: tuple(row[f] for f in (*FIELDS, "pts")) for row in body["tables"][0]["rows"]}
        kept = self.db.execute(
            """SELECT group_name, position, team_id, played, won, drawn, lost, goals_for, goals_against, points FROM core.standings_official
               WHERE competition_season_id = %s ORDER BY group_name, position""", (NEW,)).fetchall()
        self.assertEqual({self.names[row[2]]: tuple(row[3:]) for row in kept}, sent)
        self.assertGreater(max(row[3] for row in kept), 1)
        for name in self.conferences:
            table = [row for row in kept if row[0] == name]
            self.assertEqual([row[1] for row in table], list(range(1, 16)))
            order = [(-row[9], -row[4], row[8] - row[7], -row[7]) for row in table]
            self.assertEqual(order, sorted(order), "points, then wins, goal difference and goals")

    def learn_spellings(self):
        """The names production already knows: SportScore's row and Agonetic's club with the same six figures and points."""
        figures = {tuple(row[2:]): row[0] for rows in REAL[MLS]["tables"].values() for row in rows}
        for row in MLS_WIDGET["tables"][0]["rows"]:
            club = self.ids[figures[tuple(row[f] for f in (*FIELDS, "pts"))]]
            self.db.execute("""INSERT INTO core.entity_names(entity_type, entity_id, name, normalized, kind, source)
                               VALUES ('team', %s, %s, %s, 'source_spelling', 'sportscore')""", (club, row["team"], normalize(row["team"])))

    def test_a3_the_single_table_of_24_december_gives_back_the_two_published_tables(self):
        self.real_league(MLS)
        self.learn_spellings()
        self.play(OLD, OPENING)
        published = self.stored(OLD)
        self.db.execute("DELETE FROM core.standings_official WHERE competition_season_id = %s", (OLD,))
        # The conferences are then known from another edition only.
        self.db.execute("INSERT INTO core.seasons(id, label) VALUES (2025, '2025/2026') ON CONFLICT DO NOTHING")
        self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (8899, 8900, 2025, '2025', false)")
        for name, clubs in published.items():
            for rank, club in enumerate(reversed(clubs), 1):
                self.db.execute("INSERT INTO core.standings_official(competition_season_id, group_name, team_id, position, played, points, source, as_of) VALUES (8899, %s, %s, %s, 34, %s, 'sportscore', '2025-12-01Z')",
                                (name, club, rank, 100 - rank))
        self.assertEqual(MLS_WIDGET["tables"][0]["group"], "2026")
        self.read(MLS_WIDGET, datetime(2026, 12, 24, 15, 11, tzinfo=timezone.utc))
        self.assertEqual(self.stored(OLD), published)

    def test_a12_today_s_single_table_is_a_repeat_of_the_stored_conferences(self):
        self.real_league(MLS)
        self.learn_spellings()
        self.play(OLD, OPENING)
        before = self.served(OLD)
        self.assertEqual(self.read(MLS_WIDGET, datetime(2026, 12, 24, 15, 11, tzinfo=timezone.utc)), (0, 0))
        self.assertEqual(self.served(OLD), before)

    def test_a4_the_conferences_come_back_after_some_rounds(self):
        for names in (None, {"East": "Eastern Conference", "West": "Western Conference"}):
            with self.subTest(names=names), self.db.transaction(force_rollback=True):
                self.ids, self.names = {}, {}
                self.sprint()
                self.read(self.single(), OPENING)
                self.play(NEW, KICKOFF + timedelta(days=13))
                self.read(self.split(names=names), KICKOFF + timedelta(days=13))
                self.assertConferences(self.stored(), {(names or {}).get(name, name): clubs for name, clubs in self.members().items()})
                # And one table again: still two conferences.
                self.play(NEW, KICKOFF + timedelta(days=20))
                self.read(self.single(), KICKOFF + timedelta(days=20))
                self.assertEqual(sorted(map(len, self.stored().values())), [15, 15])
                self.assertEqual({row[4] for row in self.served()}, {2, 3})

    def adopt_single(self, edition=NEW, at=OPENING):
        """An edition that adopted the single table before this correction."""
        for row in self.single(edition)["tables"][0]["rows"]:
            club = next(ident for ident, name in self.names.items() if name == row["team"])
            self.db.execute(
                """INSERT INTO core.standings_official(competition_season_id, team_id, position, played, won, drawn, lost, goals_for, goals_against, points, basis, source, as_of)
                   VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'sportscore', %s)""",
                (edition, club, row["pos"], *(row[f] for f in FIELDS), row["pts"], [row[f] for f in FIELDS], at))

    def test_a5_an_adopted_single_table_gives_way_to_the_conferences_after_matches(self):
        for body in ("split", "single"):
            with self.subTest(body=body), self.db.transaction(force_rollback=True):
                self.ids, self.names = {}, {}
                self.sprint()
                self.play(NEW, KICKOFF + timedelta(days=1))
                self.adopt_single(at=KICKOFF + timedelta(days=1))
                self.play(NEW, KICKOFF + timedelta(days=13))
                self.read(getattr(self, body)(), KICKOFF + timedelta(days=13))
                self.assertConferences(self.stored())

    def test_a5_a_split_that_loses_matches_is_still_refused(self):
        self.sprint()
        self.play(NEW, KICKOFF + timedelta(days=13))
        self.adopt_single(at=KICKOFF + timedelta(days=13))
        body = self.split()
        for table in body["tables"]:
            for row in table["rows"]:
                row.update(p=0, w=0, d=0, l=0, gf=0, ga=0, pts=0)
        self.refused(body, KICKOFF + timedelta(days=14), "INCOMPLETE_TABLE")
        self.assertEqual({group: len(clubs) for group, clubs in self.stored().items()}, {None: 30})

    def test_a6_nothing_is_adopted_before_the_calendar_shows_the_conferences(self):
        for rounds in (0, 5):  # no calendar; five opponents out of fourteen
            with self.subTest(rounds=rounds), self.db.transaction(force_rollback=True):
                self.ids, self.names = {}, {}
                self.sprint(rounds=rounds)
                self.refused(self.single(), OPENING, "UNVERIFIED_TABLE")
                self.assertEqual(self.stored(), {})

    def test_a7_a_calendar_without_conferences_accepts_the_single_table(self):
        self.real_league(MLS)
        clubs = [club for conference in self.conferences.values() for club in conference]
        self.edition(NEW, 2027, "2027/2028", clubs)
        for n, pairs in enumerate(once_each(clubs)):
            for home, away in pairs:
                self.fixture(NEW, home, away, KICKOFF + timedelta(days=7 * n))
        self.read(self.single(group="2027/2028"), OPENING)
        self.assertEqual({group: len(teams) for group, teams in self.stored().items()}, {None: 30})

    def test_a8_a_new_club_and_a_moved_one_go_where_the_calendar_places_them(self):
        self.real_league(USL)
        first, second = self.conferences
        moved = self.conferences[first].pop()  # changes conference
        self.conferences[second].append(moved)
        self.conferences[first].append(self.club("t_newone", "Sporting Jacksonville"))  # new to the league
        self.edition(NEW, 2027, "2027", [club for clubs in self.conferences.values() for club in clubs])
        for clubs in self.conferences.values():
            for n, pairs in enumerate(once_each(clubs)):
                for home, away in pairs:
                    self.fixture(NEW, home, away, KICKOFF + timedelta(days=7 * n))
        # Some matches between the conferences, as every USL season has.
        for n, (home, away) in enumerate(zip(self.conferences[first], self.conferences[second])):
            self.fixture(NEW, home, away, KICKOFF + timedelta(days=100 + n))
        self.read(self.single(), OPENING)
        self.assertConferences(self.stored())

    def test_a8_a_club_scheduled_as_much_against_both_conferences_is_not_guessed(self):
        self.real_league(USL)
        first, second = self.conferences.values()
        guest = self.club("t_newone", "Sporting Jacksonville")
        self.edition(NEW, 2027, "2027", [*first, *second, guest])
        for clubs in (first, second):
            for pairs in once_each(clubs):
                for home, away in pairs:
                    self.fixture(NEW, home, away, KICKOFF)
        for club in (*first, *second):
            self.fixture(NEW, guest, club, KICKOFF + timedelta(days=30))
        first.append(guest)
        self.refused(self.single(), OPENING, "UNVERIFIED_TABLE")
        self.assertEqual(self.stored(), {})

    def test_a13_a_calendar_that_fits_no_split_is_not_forced(self):
        self.real_league(USL)
        stay, west = self.conferences.values()
        follower, stay = stay[0], stay[1:]  # meets nobody but the clubs that leave the West
        leavers, west = west[:7], west[7:]
        meetings = [(a, b) for clubs in (stay, leavers, west) for pairs in once_each(clubs) for a, b in pairs]
        meetings += [(a, b) for a in leavers for b in stay] + [(follower, club) for club in leavers]
        meetings += [(club, leavers[(n * 2 + k) % 7]) for n, club in enumerate(west) for k in range(2)]
        self.edition(NEW, 2027, "2027", [follower, *stay, *leavers, *west])
        for home, away in meetings:
            self.fixture(NEW, home, away, KICKOFF)
        self.refused(self.single(), OPENING, "UNVERIFIED_TABLE")
        self.assertEqual(self.stored(), {})

    def test_a8_the_real_usl_calendar_keeps_its_conferences(self):
        self.real_league(USL)
        self.db.execute("DELETE FROM core.standings_official")
        self.edition(NEW, 2027, "2027", [club for clubs in self.conferences.values() for club in clubs])
        for name, clubs in self.conferences.items():
            for rank, club in enumerate(clubs, 1):
                self.db.execute("INSERT INTO core.standings_official(competition_season_id, group_name, team_id, position, played, points, source, as_of) VALUES (%s, %s, %s, %s, 30, %s, 'sportscore', '2026-11-21Z')",
                                (OLD, name, club, rank, 100 - rank))
        real = REAL[USL]
        for n, (home, away, _) in enumerate(real["meetings"]):
            self.fixture(NEW, self.ids[real["clubs"][home]], self.ids[real["clubs"][away]], KICKOFF + timedelta(hours=n))
        self.read(self.single(), OPENING)
        self.assertConferences(self.stored())

    def test_a9_a_club_missing_from_the_single_table(self):
        self.sprint()
        body = self.single()
        body["tables"][0]["rows"].pop()
        self.refused(body, OPENING, "INCOMPLETE_TABLE")
        self.assertEqual(self.stored(), {})

    def test_a10_last_season_s_final_table_does_not_enter_the_new_edition(self):
        self.sprint()
        self.play(OLD, OPENING)
        self.refused(self.single(OLD, group="2026"), OPENING, "WRONG_EDITION")
        self.assertEqual(self.stored(), {})

    def zeros(self, *clubs, group=""):
        return self.answer((group, [dict(dict.fromkeys(FIELDS, 0), team=self.names[club], pos=n, pts=0) for n, club in enumerate(clubs, 1)]))

    def test_a14_the_next_season_at_zero_does_not_erase_a_finished_one(self):
        self.real_league(MLS)
        self.play(OLD, OPENING)
        self.db.execute("""UPDATE core.standings_official o SET basis = (SELECT results FROM core.table_results(%s) r WHERE r.team_id = o.team_id)""", (OLD,))
        # The final, played after the last table: two clubs have a result since.
        self.fixture(OLD, self.conferences["East"][0], self.conferences["West"][0], datetime(2026, 12, 19, 20, tzinfo=timezone.utc), (1, 0))
        before = self.served(OLD)
        for body in (self.zeros(*(club for clubs in self.conferences.values() for club in clubs), group="2027"),
                     self.answer(*((name, self.zeros(*clubs)["tables"][0]["rows"]) for name, clubs in self.conferences.items()))):
            self.refused(body, datetime(2027, 1, 20, 3, 11, tzinfo=timezone.utc), "WRONG_EDITION")
            self.assertEqual(self.served(OLD), before)

    def test_a14_a_second_half_of_season_still_opens_at_zero(self):
        self.league(PLAIN, country="NOR")
        clubs = [self.club(f"t_half{n}", name) for n, name in enumerate(("Aster City", "Birch Town", "Cedar Athletic", "Dune Rovers"), 1)]
        self.conferences = {None: clubs}
        self.edition(NEW, 2027, "2027", clubs)
        for n, pairs in enumerate(once_each(clubs)):
            for home, away in pairs:
                self.fixture(NEW, home, away, KICKOFF + timedelta(days=7 * n))
                self.fixture(NEW, away, home, KICKOFF + timedelta(days=90 + 7 * n))
        self.play(NEW, KICKOFF + timedelta(days=30))
        self.read(self.single(), KICKOFF + timedelta(days=30))
        self.assertEqual(self.read(self.zeros(*clubs), KICKOFF + timedelta(days=80)), (4, 0))
        self.assertEqual({row[4] for row in self.served(NEW)}, {0})

    def test_a11_a_league_of_one_table_is_read_as_before(self):
        self.league(PLAIN, country="NOR")
        clubs = [self.club(f"t_plain{n}", name) for n, name in enumerate(("Aster City", "Birch Town", "Cedar Athletic", "Dune Rovers"), 1)]
        self.conferences = {None: clubs}
        self.edition(NEW, 2027, "2027", clubs)
        for n, pairs in enumerate(once_each(clubs)):
            for home, away in pairs:
                self.fixture(NEW, home, away, KICKOFF + timedelta(days=7 * n))
        self.assertEqual(self.read(self.single(), OPENING), (4, 0))
        self.assertEqual({group: len(teams) for group, teams in self.stored().items()}, {None: 4})


class DaytimeTest(SeasonChangeBase):
    """Between a match and the night: France's Ligue 1 at small scale, a club with one point deducted."""

    NIGHT = datetime(2027, 2, 1, 3, 11, tzinfo=timezone.utc)
    MATCH = datetime(2027, 2, 6, 16, tzinfo=timezone.utc)  # finished at 18:00
    EVENING = datetime(2027, 2, 6, 18, 5, tzinfo=timezone.utc)

    def setUp(self):
        super().setUp()
        self.league(PLAIN, country="NOR")
        self.clubs = [self.club(f"t_day{n}", name) for n, name in enumerate(("Aster City", "Birch Town", "Cedar Athletic", "Dune Rovers"), 1)]
        self.edition(NEW, 2027, "2027", self.clubs)
        a, b, c, d = self.clubs
        self.fixture(NEW, a, b, self.NIGHT - timedelta(days=3), (2, 0), stage="regular")
        self.fixture(NEW, c, d, self.NIGHT - timedelta(days=3), (1, 1), stage="regular")
        self.next = self.fixture(NEW, a, c, self.MATCH, stage="regular")
        self.fixture(NEW, b, d, self.MATCH + timedelta(days=1), stage="regular")
        self.deducted = {a: 1}
        self.sent = self.table()
        self.asked = []
        self.read(self.sent, self.NIGHT)
        self.night_run()
        self.aggregate(NEW, self.NIGHT)

    def table(self):
        return self.answer(("", self.rows(NEW, self.clubs, self.deducted)))

    def night_run(self, at=None):
        self.db.execute(
            """INSERT INTO ops.source_runs(source, scope, last_attempt_at, last_success_at, status) VALUES ('sportscore', %s, %s, %s, 'ok')
               ON CONFLICT (source, scope) DO UPDATE SET last_attempt_at = EXCLUDED.last_attempt_at, last_success_at = EXCLUDED.last_success_at""",
            ("standings:" + self.key, at or self.NIGHT, at or self.NIGHT))

    def finish(self, match=None, score=(0, 1)):
        self.db.execute("UPDATE core.matches SET status = 'finished', home_score = %s, away_score = %s, first_finished_at = kickoff_at + interval '2 hours' WHERE id = %s",
                        (*score, match or self.next))
        self.aggregate(NEW, self.MATCH + timedelta(hours=2, minutes=2))

    def worker(self, at, **kwargs):
        def get(url, *_args, **_kwargs):
            self.asked.append(url)
            if isinstance(self.sent, Exception):
                raise self.sent
            return self.sent
        return worker_mod.Worker(types.SimpleNamespace(conn=self.db), None, clock=lambda: at, source_get=get, calc_conn=self.db, **kwargs)

    def points(self):
        return {row[3]: row[5] for row in self.served()}

    def test_c1_the_table_is_read_within_minutes_of_a_result_at_any_hour(self):
        a = self.clubs[0]
        self.assertEqual(self.points()[a], 2)
        self.finish()  # Aster loses
        self.assertEqual((self.served()[0][0], self.points()[a]), ("vega", 3), "the defect: a defeat gives the point back")
        self.sent = self.table()
        done = self.worker(self.EVENING, schedule_windows=True).official_standings()
        self.assertEqual(done, {"standings:" + self.key: "ok"})
        self.assertEqual(len(self.asked), 1)
        self.assertEqual((self.served()[0][0], self.points()[a]), ("sportscore", 2))
        self.assertEqual({row[4] for row in self.served()}, {1, 2})
        # Read: nothing more to ask.
        self.assertEqual(self.worker(self.EVENING + timedelta(minutes=40)).official_standings(), {})
        self.assertEqual(len(self.asked), 1)

    def test_c2_sportscore_is_late(self):
        self.finish()
        before = self.db.execute("SELECT * FROM core.standings_official ORDER BY team_id").fetchall()
        self.worker(self.EVENING).official_standings()
        self.assertEqual(self.db.execute("SELECT * FROM core.standings_official ORDER BY team_id").fetchall(), before)
        self.worker(self.EVENING + timedelta(minutes=5)).official_standings()
        self.assertEqual(len(self.asked), 1, "not before half an hour")
        self.sent = self.table()
        self.worker(self.EVENING + timedelta(minutes=30)).official_standings()
        self.assertEqual((len(self.asked), self.served()[0][0]), (2, "sportscore"))

    def test_c2_the_question_is_dropped_after_six_hours(self):
        self.finish()
        self.assertEqual(self.worker(self.MATCH + timedelta(hours=8, minutes=5)).official_standings(), {})
        self.assertEqual(self.asked, [])

    def test_c3_no_result_no_request(self):
        self.assertEqual(self.worker(self.EVENING).official_standings(), {})
        self.assertEqual(self.asked, [])
        # A result the night's table already reflects.
        self.night_run(self.NIGHT - timedelta(days=2, hours=23))
        self.assertEqual(self.worker(self.NIGHT - timedelta(days=2, hours=21)).official_standings(), {})
        self.assertEqual(self.asked, [])

    def test_c4_a_refused_answer_keeps_the_table_and_waits(self):
        self.finish()
        before = self.db.execute("SELECT * FROM core.standings_official ORDER BY team_id").fetchall()
        self.sent = self.answer()
        self.assertEqual(self.worker(self.EVENING).official_standings(), {"standings:" + self.key: "EMPTY_TABLE"})
        self.worker(self.EVENING + timedelta(minutes=10)).official_standings()
        self.assertEqual(len(self.asked), 1)
        self.assertEqual(self.db.execute("SELECT * FROM core.standings_official ORDER BY team_id").fetchall(), before)
        self.sent = SourceError("HTTP_503")
        self.assertEqual(self.worker(self.EVENING + timedelta(minutes=31)).official_standings(), {"standings:" + self.key: "HTTP_503"})

    def test_c5_a_new_edition_asks_for_its_first_table(self):
        self.db.execute("DELETE FROM core.standings_official")
        self.finish()
        self.sent = self.table()
        self.assertEqual(self.worker(self.EVENING).official_standings(), {"standings:" + self.key: "ok"})
        self.assertEqual(len(self.stored()[None]), 4)

    def test_c6_only_a_round_that_counts_asks_for_a_table(self):
        for stage, asked in (("knockout", 0), ("final", 0), ("playoff", 1), ("group", 1), (None, 1)):
            with self.subTest(stage=stage), self.db.transaction(force_rollback=True):
                self.asked.clear()
                a, b, *_ = self.clubs
                self.fixture(NEW, a, b, self.MATCH, (1, 0), stage=stage)
                self.worker(self.EVENING).official_standings()
                self.assertEqual(len(self.asked), asked)

    def test_c6_a_past_edition_asks_for_nothing(self):
        self.finish()
        self.db.execute("UPDATE core.competition_seasons SET is_current = false")
        self.assertEqual(self.worker(self.EVENING).official_standings(), {})
        self.assertEqual(self.asked, [])

    def test_c7_a_worker_asked_to_stop_starts_nothing(self):
        self.finish()
        self.assertEqual(self.worker(self.EVENING).official_standings(stop=lambda: True), {})
        self.assertEqual(self.asked, [])

    def test_c8_the_night_reads_every_competition(self):
        due = sources.due(self.db, self.NIGHT + timedelta(days=1), "sportscore", sportscore)
        self.assertEqual(set(due), {"standings:" + key for key in sportscore.LEAGUES})


class MediaLoopTest(unittest.TestCase):
    def test_c1_the_light_loop_reads_the_tables_and_a_worker_without_sources_reads_none(self):
        calls, now, ticks = [], [0.0], [0]

        def stop():
            ticks[0] += 1
            return ticks[0] > 5

        fake = types.SimpleNamespace(conn=types.SimpleNamespace(closed=False), mirror=lambda: calls.append("mirror"),
                                     official_standings=lambda stop=None: calls.append("standings"), match_highlights=lambda stop=None: calls.append("highlights"))
        worker_mod.media_loop(fake, stop=stop, media_every=300, sleep=lambda _s: now.__setitem__(0, now[0] + 400), clock=lambda: now[0])
        self.assertIn("standings", calls)
        self.assertLess(calls.index("standings"), calls.index("highlights"), "the tables do not wait for the videos")
        bare = worker_mod.Worker(types.SimpleNamespace(conn=types.SimpleNamespace(execute=lambda sql: types.SimpleNamespace(fetchall=list))), None, source_get=None)
        self.assertEqual(bare.official_standings(), {})


if __name__ == "__main__":
    unittest.main()
