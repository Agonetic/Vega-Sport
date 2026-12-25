"""The leagues Opta alone brings: their official table, and their matches open-matchday held.

Failure modes, written first: docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md (the letters in the names), and
docs/audits/2026-12-25/FAILURE_MODES_COPIED_LEAGUES_REFUSED.md (class Refused).

Needs VEGA_V2_SOURCES_TEST_DSN on a disposable local base.
"""

from contextlib import redirect_stdout
from datetime import date, datetime, timedelta, timezone
import io
import os
from pathlib import Path
import sys
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT), str(ROOT / "tests")]

try:
    import psycopg
except ImportError:
    psycopg = None

from template_base import fresh  # noqa: E402
from vega.sources import SourceError, open_matchday, opta_leagues, sportscore  # noqa: E402
from vega.store import Store  # noqa: E402

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
FOLDER, SEASON, CODE = "BUL_1_efbet-liga", "2026/2027", "Bulgarian_First_League"
KEY = next(key for key, code in sportscore.OPTA_LEAGUES.items() if code == CODE)
NOW = datetime(2026, 11, 30, 12, tzinfo=timezone.utc)
# The copy's clubs. The league knows "Ludo" under another identity and never heard of "Vasas".
CLUBS = ("Arda", "Botev", "Cherno", "Dunav", "Etar", "Ludo", "Vasas", "Zagora")


def calendar():
    """A double round-robin of the eight clubs, a round a week from 1 August: [(day, home, away, score or None)], ten rounds played."""
    out, n = [], len(CLUBS)
    for leg in range(2):
        for r in range(n - 1):
            order = [CLUBS[0], *(CLUBS[1:][(i + r) % (n - 1)] for i in range(n - 1))]
            for i in range(n // 2):
                pair = (order[i], order[n - 1 - i]) if (i + r + leg) % 2 else (order[n - 1 - i], order[i])
                turn = leg * (n - 1) + r
                out.append((str(date(2026, 8, 1) + timedelta(days=7 * turn)), *pair, ((i + turn) % 4, (i * r + leg) % 3) if turn < 10 else None))
    return out


CALENDAR = calendar()
# The round to come and the fifth one; a fixture and a result of clubs Opta holds, a result of Vasas (which it does not), a result of Ludo.
COMING, FIFTH = min(g[0] for g in CALENDAR if not g[3]), sorted({g[0] for g in CALENDAR})[4]
OPTA = next(g for g in CALENDAR if g[0] == COMING and not {"Ludo", "Vasas"} & set(g[1:3]))
OPTA_PLAYED = next(g for g in CALENDAR if g[0] == FIFTH and not {"Ludo", "Vasas"} & set(g[1:3]))
VASAS_PLAYED = next(g for g in CALENDAR if g[0] > FIFTH and g[3] and "Vasas" in g[1:3] and "Ludo" not in g[1:3])
LUDO_PLAYED = next(g for g in CALENDAR if g[0] > FIFTH and g[3] and "Ludo" in g[1:3] and "Vasas" not in g[1:3])


def files(games):
    """The copy's results and fixtures files."""
    row = lambda g: {"date": g[0], "home": g[1], "away": g[2], "ft_home": str(g[3][0]) if g[3] else "", "ft_away": str(g[3][1]) if g[3] else "", "gw": "1"}  # noqa: E731
    return [row(g) for g in games if g[3]], [row(g) for g in games if not g[3]]


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB and psycopg")
class Base(unittest.TestCase):
    def setUp(self):
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        with self.db.transaction():
            for label in ("2025/2026", SEASON):
                Store(self.db).season(label)
        self.league = self.one("INSERT INTO core.competitions(id, name, country_code, kind) VALUES (%s, 'Bulgarian First League', NULL, 'league') RETURNING id", int(KEY[3:]))
        self.bind("competition", "opta", CODE, self.league)

    def one(self, sql, *args):
        return self.db.execute(sql, args).fetchone()[0]

    def bind(self, kind, provider, key, entity):
        self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES (%s, %s, %s, %s)", (kind, provider, key, entity))

    def edition(self, season=2026, label="2026-2027"):
        return self.one("INSERT INTO core.competition_seasons(competition_id, season_id, native_label) VALUES (%s, %s, %s) RETURNING id", self.league, season, label)

    def match(self, edition, day, home, away, score, key, season=2026):
        found = self.one("""INSERT INTO core.matches(season_id, competition_season_id, home_team_id, away_team_id, status, home_score, away_score, match_date, source, first_finished_at)
                            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'opta', %s) RETURNING id""", season, edition, home, away, "finished" if score else "not_started",
                         *(score or (None, None)), day, day + "T22:00Z" if score else None)
        self.bind("match", "opta", key, found)
        self.db.execute("INSERT INTO core.team_seasons(team_id, competition_season_id) SELECT unnest(%s::int[]), %s ON CONFLICT DO NOTHING", ([home, away], edition))
        return found


class CopyBase(Base):
    NOW = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)  # ten rounds are played

    def read(self, games=CALENDAR, now=NOW):
        report = []
        with self.db.transaction():
            results, fixtures = files(games)
            open_matchday.save(self.db, FOLDER, "efbet Liga", SEASON, results, fixtures, now, declared_results=len(results), report=report)
        return report

    def club(self, name):
        return self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'team' AND provider = 'open_matchday' AND provider_key = %s", "name:" + name)

    def copy_id(self):
        return self.one("SELECT id FROM core.competition_seasons WHERE cup_key = %s", f"open-matchday:{FOLDER}:{SEASON}")

    def as_on_24_december(self):
        """The base as Opta's import left it: the matches of Ludo in the league, under Ludo's own identity; the fixtures of
        the other clubs linked to the copy's matches, whose `source` it takes over; nothing of Vasas."""
        self.read()
        self.opta = self.edition()
        ludo = self.one("INSERT INTO core.teams(name) VALUES ('PFK Ludogorets') RETURNING id")
        self.ludo = ludo
        for n, (day, home, away, score) in enumerate(CALENDAR):
            if "Vasas" in (home, away):
                continue
            if "Ludo" in (home, away):
                self.match(self.opta, day, *(ludo if c == "Ludo" else self.club(c) for c in (home, away)), score, f"opta-{n}")
            else:
                self.link(day, home, away, f"opta-{n}")

    def stored(self, day, home, away):
        return self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'open_matchday' AND provider_key = %s", f"{FOLDER}:{SEASON}:{day}|{home}|{away}")

    def link(self, day, home, away, key):
        found = self.stored(day, home, away)
        self.bind("match", "opta", key, found)
        self.db.execute("UPDATE core.matches SET source = 'opta', revision = revision + 1 WHERE id = %s", (found,))

    def held(self, edition):
        """{(day, home, away)} of an edition, Ludo under one name."""
        names = {self.club(c): c for c in CLUBS} | {self.ludo: "Ludo"}
        return [(str(d), names[h], names[a]) for d, h, a in self.db.execute("SELECT match_date, home_team_id, away_team_id FROM core.matches WHERE competition_season_id = %s", (edition,))]


class Copy(CopyBase):
    """B. The matches stored in the wrong copy."""

    def test_b1_b2_b3_the_league_gets_what_it_lacks_and_nothing_twice(self):
        self.as_on_24_december()
        before = {row[0]: row[1:] for row in self.db.execute("SELECT id, home_score, away_score, match_date FROM core.matches")}
        self.assertEqual(len(self.held(self.opta)), 12)
        self.assertEqual(self.read(), [])
        self.assertEqual(sorted(self.held(self.opta)), sorted(g[:3] for g in CALENDAR))
        self.assertEqual({row[0]: row[1:] for row in self.db.execute("SELECT id, home_score, away_score, match_date FROM core.matches")}, before)  # the same matches
        self.assertEqual({t for h in self.held(self.copy_id()) for t in h[1:] if t == "Ludo"}, {"Ludo"})  # the copy keeps its own of Ludo alone
        self.assertEqual(len(self.held(self.copy_id())), 12)
        self.assertEqual(self.one("SELECT count(*) FROM core.team_seasons WHERE competition_season_id = %s", self.opta), 8)
        self.assertEqual({e for (e,) in self.db.execute("SELECT competition_season_id FROM ops.dirty_scopes WHERE scope_kind = 'competition_season'")} & {self.opta, self.copy_id()}, {self.opta, self.copy_id()})

    def test_b5_b6_the_next_reads_leave_them_there_and_follow_those_opta_lacks(self):
        self.as_on_24_december()
        self.read()
        state = "SELECT id, competition_season_id, revision, xmin::text FROM core.matches ORDER BY id"
        first = self.db.execute(state).fetchall()
        self.read()
        self.assertEqual(self.db.execute(state).fetchall(), first)
        # The next round is played: the copy gives Vasas's result, and leaves Opta's match to Opta.
        coming = min(g[0] for g in CALENDAR if not g[3])
        self.read([(*g[:3], (2, 1)) if g[0] == coming else g for g in CALENDAR], self.NOW + timedelta(days=7))
        played = dict(self.db.execute("""SELECT EXISTS (SELECT 1 FROM core.provider_ids p WHERE p.entity_id = m.id AND p.entity_type = 'match' AND p.provider = 'opta'), array_agg(DISTINCT m.status::text)
                                         FROM core.matches m WHERE m.competition_season_id = %s AND m.match_date = %s GROUP BY 1""", (self.opta, coming)).fetchall())
        self.assertEqual(played, {False: ["finished"], True: ["not_started"]})
        self.assertEqual(sorted(self.held(self.opta)), sorted(g[:3] for g in CALENDAR))

    def test_b4_a_club_that_cannot_be_told_stays_and_is_traced(self):
        self.as_on_24_december()
        # Ludo's results in the league are no longer the copy's: the same club, or another one?
        self.db.execute("UPDATE core.matches SET home_score = home_score + 5 WHERE competition_season_id = %s AND status = 'finished'", (self.opta,))
        report = self.read()
        self.assertEqual([code for code, _ in report], ["COPY_CLUB_UNKNOWN"])
        self.assertIn("Ludo", report[0][1])
        league = self.held(self.opta)
        self.assertEqual(len(league), len(set(league)))
        self.assertFalse([g for g in league if g[1:] in (("Ludo", "Vasas"), ("Vasas", "Ludo"))])

    def test_b2_two_copies_that_share_no_club_are_not_added(self):
        """Bosnia on 24 December: the league whole, and the copy whole, every club under another identity."""
        self.read()
        self.opta = self.edition()
        own = {c: self.one("INSERT INTO core.teams(name) VALUES (%s) RETURNING id", "FK " + c) for c in CLUBS}
        for n, (day, home, away, score) in enumerate(CALENDAR):
            # One result in ten is not the same in the two sources.
            self.match(self.opta, day, own[home], own[away], score and ((9, 9) if n % 10 == 0 else score), f"opta-{n}")
        self.assertEqual(self.read(), [])
        self.assertEqual(self.one("SELECT count(*) FROM core.matches WHERE competition_season_id = %s", self.opta), len(CALENDAR))

    def test_b2_a_fixture_left_on_its_old_day_is_not_added(self):
        self.as_on_24_december()
        self.read([*CALENDAR, ("2026-10-02", "Arda", "Botev", None)])
        self.assertEqual(len(self.held(self.opta)), len(CALENDAR))

    def test_b7_opta_brings_the_club_later(self):
        self.as_on_24_december()
        self.read()
        vasas = self.one("INSERT INTO core.teams(name) VALUES ('Budapesti Vasas SC') RETURNING id")
        for n, (day, home, away, score) in enumerate(CALENDAR):
            if "Vasas" in (home, away):
                own = {"Vasas": vasas, "Ludo": self.ludo}
                self.match(self.opta, day, *(own.get(c) or self.club(c) for c in (home, away)), score, f"late-{n}")
        self.read()
        self.assertEqual(self.one("SELECT count(*) FROM core.matches WHERE competition_season_id = %s", self.opta), len(CALENDAR))
        self.assertEqual(self.one("SELECT count(*) FROM core.matches m WHERE competition_season_id = %s AND %s IN (home_team_id, away_team_id)", self.opta, self.club("Vasas")), 0)
        self.assertEqual(self.one("SELECT count(*) FROM core.matches WHERE competition_season_id = %s", self.copy_id()), 12 + 14)

    def test_b8_without_the_league_or_for_another_folder_nothing_moves(self):
        self.read()
        self.assertEqual(self.one("SELECT count(DISTINCT competition_season_id) FROM core.matches"), 1)
        self.edition(2025, "2025-2026")
        self.read()
        self.assertEqual(self.one("SELECT count(*) FROM core.matches WHERE competition_season_id = %s", self.copy_id()), len(CALENDAR))
        self.assertIsNone(opta_leagues.edition(self.db, open_matchday.COPIES_OPTA.get("SCO_1_premiership"), SEASON))

    def test_b9_a_restored_match_never_moves(self):
        self.as_on_24_december()
        protected = self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'opta' AND provider_key LIKE 'opta-%%' AND entity_id IN (SELECT id FROM core.matches WHERE competition_season_id = %s) ORDER BY 1 LIMIT 1", self.copy_id())
        self.addCleanup(setattr, opta_leagues, "RESTORED", opta_leagues.RESTORED)
        opta_leagues.RESTORED = (protected,)
        self.read()
        self.assertEqual(self.one("SELECT competition_season_id FROM core.matches WHERE id = %s", protected), self.copy_id())


class Refused(CopyBase):
    """The reads that follow Opta's import, on files that are not the ones already stored."""

    STATE = "SELECT id, competition_season_id, revision, xmin::text FROM core.matches ORDER BY id"

    def setUp(self):
        super().setUp()
        self.as_on_24_december()

    def state(self):
        return self.db.execute(self.STATE).fetchall()

    def row(self, found):
        return self.db.execute("SELECT competition_season_id, match_date::text, status::text, home_score, away_score, source::text FROM core.matches WHERE id = %s", (found,)).fetchone()

    def by_opta(self, game, day=None, status="finished", score=(2, 1)):
        """What Opta's import writes on the match of `game`, whose key stays."""
        found = self.stored(*game[:3])
        self.db.execute("UPDATE core.matches SET match_date = %s, status = %s, home_score = %s, away_score = %s, revision = revision + 1 WHERE id = %s",
                        (day or game[0], status, *(score if status == "finished" else (None, None)), found))
        return found

    def without(self, *games):
        return [g for g in CALENDAR if g not in games]

    def whole(self, moved=()):
        """The league holds the calendar once: `moved` is {game: its day in the league}."""
        moved = dict(moved)
        self.assertEqual(sorted(self.held(self.opta)), sorted((moved.get(g[:3], g[0]), *g[1:3]) for g in CALENDAR))

    def refused(self, code, games):
        before = self.state()
        with self.assertRaises(SourceError) as caught:
            self.read(games)
        self.assertEqual(caught.exception.code, code)
        self.assertEqual(self.state(), before)

    def test_01_a_match_opta_holds_is_not_written_and_goes_to_the_league(self):
        linked = self.stored(*OPTA_PLAYED[:3])
        # The file gives other goals, a half-time score and statistics, and the next round is played.
        results, fixtures = files([(*g[:3], (9, 9)) if g == OPTA_PLAYED else (*g[:3], (2, 1)) if g[0] == COMING else g for g in CALENDAR])
        for item in results:
            item.update(ht_home="0", ht_away="0", home_yellow="3")
        with self.db.transaction():
            open_matchday.save(self.db, FOLDER, "efbet Liga", SEASON, results, fixtures, self.NOW, declared_results=len(results), report=[])
        self.assertEqual(self.row(linked), (self.opta, OPTA_PLAYED[0], "finished", *OPTA_PLAYED[3], "opta"))
        self.assertEqual(self.one("SELECT count(*) FROM core.team_match_stats WHERE match_id = %s", linked), 0)
        self.assertEqual(self.row(self.stored(*OPTA[:3]))[2], "not_started")  # Opta has not said it is played
        vasas = next(g for g in CALENDAR if g[0] == COMING and "Vasas" in g[1:3])
        self.assertEqual(self.row(self.stored(*vasas[:3]))[2:5], ("finished", 2, 1))
        self.whole()

    def test_02_a_match_opta_moved_is_one_match(self):
        day = str(date.fromisoformat(OPTA[0]) + timedelta(days=1))
        found = self.by_opta(OPTA, day)
        self.assertEqual(self.read([(day, *g[1:3], (2, 1)) if g == OPTA else g for g in CALENDAR]), [])
        self.assertEqual(self.row(found), (self.opta, day, "finished", 2, 1, "opta"))
        self.whole({OPTA[:3]: day})
        self.assertEqual(self.one("SELECT count(*) FROM core.matches"), len(CALENDAR) + 12)  # Ludo's twelve, twice

    def test_02_a_match_opta_moved_to_the_spring_and_the_file_not_yet(self):
        day = str(date.fromisoformat(OPTA[0]) + timedelta(days=160))
        found = self.by_opta(OPTA, day, "not_started")
        self.assertEqual(self.read(), [])
        self.assertEqual(self.row(found)[:3], (self.opta, day, "not_started"))
        self.whole({OPTA[:3]: day})

    def test_03_a_result_opta_holds_is_not_the_file_s_to_drop(self):
        found, total = self.stored(*OPTA_PLAYED[:3]), self.one("SELECT count(*) FROM core.matches")
        later = str(date.fromisoformat(OPTA_PLAYED[0]) + timedelta(days=60))
        for games in (self.without(OPTA_PLAYED), [*self.without(OPTA_PLAYED), (later, *OPTA_PLAYED[1:3], (0, 0))],
                      [*self.without(OPTA_PLAYED), (later, *OPTA_PLAYED[1:3], None)]):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.row(found), (self.opta, *OPTA_PLAYED[:1], "finished", *OPTA_PLAYED[3], "opta"))
            self.assertEqual(self.one("SELECT count(*) FROM core.matches"), total)
            self.whole()

    def test_03_a_result_the_source_withdrew_whose_match_the_league_has(self):
        """Obolon – Kryvbas: the copy has the first match, the league the one played again, which the file now gives."""
        former, total = self.stored(*LUDO_PLAYED[:3]), self.one("SELECT count(*) FROM core.matches")
        later = str(date.fromisoformat(LUDO_PLAYED[0]) + timedelta(days=60))
        self.db.execute("""UPDATE core.matches SET match_date = %s, home_score = 4, away_score = 0 WHERE competition_season_id = %s AND match_date = %s
                           AND %s IN (home_team_id, away_team_id)""", (later, self.opta, LUDO_PLAYED[0], self.ludo))
        for games in (self.without(LUDO_PLAYED), [*self.without(LUDO_PLAYED), (later, *LUDO_PLAYED[1:3], (4, 0))]):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.row(former), (self.copy_id(), LUDO_PLAYED[0], "finished", *LUDO_PLAYED[3], "open_matchday"))
            self.assertEqual(self.one("SELECT count(*) FROM core.matches"), total)
            self.whole({LUDO_PLAYED[:3]: later})

    def test_04_the_results_that_left_the_window_stay(self):
        third = sorted({g[0] for g in CALENDAR})[2]
        kept = [self.stored(*g[:3]) for g in CALENDAR if g[0] <= third]
        rows = [self.row(k)[1:] for k in kept]
        # The file starts with Ludo's matches, which the copy keeps: their places do not depend on those that go to the league.
        # Ukraine: the source has also withdrawn one of the window, which the league has from Opta.
        later = sorted((g for g in CALENDAR if g[0] > third and g != LUDO_PLAYED), key=lambda g: ("Ludo" not in g[1:3], g[0]))
        self.assertEqual(self.read(later), [])
        self.assertEqual([self.row(k)[1:] for k in kept], rows)
        self.whole()
        state = self.state()
        self.read(later)
        self.assertEqual(self.state(), state)

    def test_04_every_result_of_the_window_is_opta_s(self):
        """Hungary: Opta holds the whole copy but one match of the first day, which left the window."""
        first = min(g[0] for g in CALENDAR)
        gone = [m for (m,) in self.db.execute("SELECT id FROM core.matches WHERE competition_season_id = %s", (self.opta,))]
        self.db.execute("DELETE FROM core.provider_ids WHERE entity_type = 'match' AND entity_id = ANY(%s)", (gone,))
        self.db.execute("DELETE FROM core.matches WHERE id = ANY(%s)", (gone,))
        for n, g in enumerate(CALENDAR):
            if g[0] > first and {"Ludo", "Vasas"} & set(g[1:3]):
                self.link(*g[:3], f"late-{n}")
        for _ in range(2):
            self.assertEqual(self.read([g for g in CALENDAR if g[0] > first]), [])
            self.whole()

    def test_05_the_guard_still_refuses_a_file_that_drops_a_result(self):
        self.refused("SNAPSHOT_DROPS_RESULT", self.without(VASAS_PLAYED))
        self.refused("RESULT_DOWNGRADED", [(*g[:3], None) if g == VASAS_PLAYED else g for g in CALENDAR])
        # Once in the league, the league has it from the copy alone: the same.
        self.read()
        self.whole()
        self.refused("SNAPSHOT_DROPS_RESULT", self.without(VASAS_PLAYED))

    def test_06_a_file_with_none_of_the_results_is_refused(self):
        for n, g in enumerate(CALENDAR):
            if g[3] and "Vasas" in g[1:3]:
                self.link(*g[:3], f"late-{n}")
        self.refused("SNAPSHOT_DROPS_RESULT", [])
        self.refused("SNAPSHOT_DROPS_RESULT", [g for g in CALENDAR if not g[3]])
        # Two results stored in all, as in the first days of a season.
        few = [self.stored(*g[:3]) for g in CALENDAR if g[0] == min(x[0] for x in CALENDAR)][:2]
        with self.db.transaction(force_rollback=True):
            self.db.execute("UPDATE core.matches SET status = 'not_started', home_score = NULL, away_score = NULL WHERE id <> ALL(%s)", (few,))
            self.refused("SNAPSHOT_DROPS_RESULT", [])
        # Truncated: the results stop at the fourth round, the fixtures are those of the calendar.
        self.refused("SNAPSHOT_DROPS_RESULT", [g for g in CALENDAR if not g[3] or g[0] < FIFTH])

    def test_06_results_opta_gives_first_are_not_lacking(self):
        """Three rounds Opta has as played and the file still as fixtures."""
        coming = [g for g in CALENDAR if not g[3] and g[0] in sorted({x[0] for x in CALENDAR})[10:13] and not {"Ludo", "Vasas"} & set(g[1:3])]
        self.assertGreater(len(coming), 4)
        for g in coming:
            self.by_opta(g)
        self.assertEqual(self.read(), [])
        self.whole()

    def test_07_the_same_file_again_writes_nothing(self):
        day = str(date.fromisoformat(OPTA[0]) + timedelta(days=1))
        self.by_opta(OPTA, day)
        games = [(day, *g[1:3], (2, 1)) if g == OPTA else g for g in self.without(OPTA_PLAYED)]
        self.read(games)
        first = self.state()
        self.assertEqual(self.read(games), [])
        self.assertEqual(self.state(), first)

    def test_08_two_meetings_on_the_same_ground_are_two_matches(self):
        again = (str(date.fromisoformat(OPTA_PLAYED[0]) + timedelta(days=154)), *OPTA_PLAYED[1:3], None)
        self.db.execute("DELETE FROM core.provider_ids WHERE provider = 'opta' AND entity_type = 'match' AND entity_id = %s", (self.stored(*OPTA_PLAYED[:3]),))
        self.db.execute("UPDATE core.matches SET source = 'open_matchday' WHERE id = %s", (self.stored(*OPTA_PLAYED[:3]),))
        self.read([*CALENDAR, again])
        for n, game in enumerate((OPTA_PLAYED, again)):
            self.link(*game[:3], f"round-{n}")
        moved = str(date.fromisoformat(again[0]) + timedelta(days=2))
        self.by_opta(again, moved, "not_started")
        total = self.one("SELECT count(*) FROM core.matches")
        for games in ([*CALENDAR, again], [*CALENDAR, (moved, *again[1:])], [*self.without(OPTA_PLAYED), (moved, *again[1:])]):
            self.assertEqual(self.read(games), [])
            self.assertEqual(self.one("SELECT count(*) FROM core.matches"), total)
            self.assertEqual(sorted(self.held(self.opta)), sorted([g[:3] for g in CALENDAR] + [(moved, *again[1:3])]))

    def test_08_a_later_meeting_is_not_taken_for_the_one_opta_holds(self):
        later, near = ((str(date.fromisoformat(OPTA_PLAYED[0]) + timedelta(days=n)), *OPTA_PLAYED[1:3], None) for n in (154, 30))
        self.assertEqual(self.read([*self.without(OPTA_PLAYED), later]), [])
        self.assertEqual(sorted(self.held(self.opta)), sorted([*(g[:3] for g in CALENDAR), later[:3]]))
        # A row the copy already holds as its own stays the copy's, however near.
        found = self.stored(*later[:3])
        self.db.execute("UPDATE core.matches SET match_date = %s WHERE id = %s", (near[0], found))
        self.db.execute("UPDATE core.provider_ids SET provider_key = %s WHERE entity_type = 'match' AND provider = 'open_matchday' AND entity_id = %s", (f"{FOLDER}:{SEASON}:{'|'.join(near[:3])}", found))
        self.read([*self.without(OPTA_PLAYED), (*near[:3], (5, 5))])
        self.assertEqual(self.row(found)[1:5], (near[0], "finished", 5, 5))

    def test_09_a_match_opta_postponed_is_not_given_twice(self):
        found = self.by_opta(OPTA, status="postponed")
        day = str(date.fromisoformat(OPTA[0]) + timedelta(days=21))
        self.assertEqual(self.read([(day, *g[1:]) if g == OPTA else g for g in CALENDAR]), [])
        self.assertEqual(self.row(found)[:3], (self.opta, OPTA[0], "postponed"))
        self.whole()

    def test_10_a_fixture_of_the_copy_alone_keeps_its_match_when_it_moves(self):
        game = next(g for g in CALENDAR if g[0] > COMING and "Vasas" in g[1:3] and "Ludo" not in g[1:3])
        found, day = self.stored(*game[:3]), str(date.fromisoformat(game[0]) + timedelta(days=3))
        for _ in range(2):
            self.read([(day, *g[1:]) if g == game else g for g in CALENDAR])
            self.assertEqual(self.row(found), (self.opta, day, "not_started", None, None, "open_matchday"))
            self.whole({game[:3]: day})

    def test_11_a_match_of_another_source_is_refused_as_before(self):
        self.bind("match", "pitchapi", "m_vasas", self.stored(*VASAS_PLAYED[:3]))
        self.refused("SHARED_MATCH", [(*g[:3], (7, 7)) if g == VASAS_PLAYED else g for g in CALENDAR])
        self.db.execute("DELETE FROM core.provider_ids WHERE provider_key = 'm_vasas'")
        # The same matches in a folder that copies no league of Opta's.
        self.addCleanup(open_matchday.COPIES_OPTA.__setitem__, FOLDER, open_matchday.COPIES_OPTA.pop(FOLDER))
        self.refused("SHARED_MATCH", CALENDAR)

    def test_12_a_refused_folder_has_its_line_in_the_log(self):
        def text(rows):
            head = ["gw", "date", "home", "away", "ft_home", "ft_away"]
            return "\n".join([",".join(head), *(",".join(r[c] for c in head) for r in rows)]) + "\n"

        def pass_(games, declared=0):
            results, fixtures = files(games)
            summary = {"season": "2627", "generated_utc": "2026-12-25T01:00:00Z", "leagues": [
                {"folder": f"data/{FOLDER}", "league": "efbet Liga", "results": len(results) + declared, "fixtures": len(fixtures), "errors": []},
                {"folder": "data/WAL_1_cymru-premier", "league": "Cymru Premier", "results": 0, "fixtures": 0, "errors": []}]}
            out = io.StringIO()
            with redirect_stdout(out), self.db.transaction():
                open_matchday.run(self.db, lambda url, as_text=False: summary if url.endswith(".json") else text(results if "results" in url else fixtures), "europe", self.NOW)
            return out.getvalue().splitlines()

        self.assertEqual(pass_(CALENDAR), [])
        self.assertEqual(pass_(self.without(VASAS_PLAYED)), [f"source=open_matchday scope=europe folder={FOLDER} outcome=refused error=SNAPSHOT_DROPS_RESULT"])
        self.assertEqual(pass_(CALENDAR, declared=1), [f"source=open_matchday scope=europe folder={FOLDER} outcome=refused error=ROW_COUNT_MISMATCH"])


class Tables(Base):
    """A. The official tables."""

    CLUBS = (("PFK Ludogorets 1945 Razgrad", "Ludogorets Razgrad"), ("PFK Levski Sofia", "Levski Sofia"), ("PFK Botev Plovdiv", "Botev Plovdiv"), ("FK Arda 1924 Kardzhali", "Arda"))

    def seed(self, season=2026, label="2026-2027", year=2026, games=6):
        edition = self.edition(season, label)
        self.ids = getattr(self, "ids", None) or [
            self.one("INSERT INTO core.teams(name, short_name) VALUES (%s, %s) RETURNING id", name, None if short == "Botev Plovdiv" else short) for name, short in self.CLUBS]
        pairs = [(0, 1), (2, 3), (0, 2), (1, 3), (0, 3), (1, 2)]
        for n, (h, a) in enumerate(pairs + [(a, h) for h, a in pairs]):
            self.match(edition, str(date(year, 8, 1) + timedelta(days=7 * n)), self.ids[h], self.ids[a], (1, 0) if n < games else None, f"{label}-{n}", season)
        return edition

    def widget(self, rows=None):
        rows = rows or [(1, 0, 3, 3, 0, 0, 3, 0, 9), (2, 1, 3, 2, 0, 1, 2, 1, 6), (3, 2, 3, 1, 0, 2, 1, 2, 3), (4, 3, 3, 0, 0, 3, 0, 3, 0)]
        return {"sport": "football", "competition": "Bulgarian First League", "competition_slug": sportscore.LEAGUES[KEY],
                "tables": [{"group": "", "rows": [{"pos": p, "team": self.CLUBS[c][1], "p": m, "w": w, "d": d, "l": lost, "gf": f, "ga": g, "gd": f - g, "pts": pts} for p, c, m, w, d, lost, f, g, pts in rows]}]}

    def run_scope(self, body=None, now=NOW):
        with self.db.transaction():
            return sportscore.run(self.db, lambda url: body or self.widget(), "standings:" + KEY, now)

    def test_a1_a3_a4_an_opta_league_gets_its_official_table(self):
        edition = self.seed()
        self.assertEqual(self.one("SELECT count(*) FROM core.matches WHERE kickoff_at IS NOT NULL"), 0)  # Opta gives days, no hours
        self.assertEqual(self.run_scope(), (4, 0))
        self.assertEqual(self.db.execute("SELECT position, team_id, points FROM core.standings_official WHERE competition_season_id = %s ORDER BY 1", (edition,)).fetchall(),
                         [(n + 1, self.ids[n], 9 - 3 * n) for n in range(4)])
        self.assertIn(f"standings:{KEY}", sportscore.scopes(NOW))

    def test_a2_the_last_season_with_a_result_is_the_current_one(self):
        self.seed(2025, "2025-2026", 2025, games=12)
        self.assertEqual(sportscore._current_edition(self.db, KEY)[1], "2025/2026")
        edition = self.seed(games=0)
        self.assertEqual(sportscore._current_edition(self.db, KEY)[1], "2025/2026")  # published ahead
        self.db.execute("UPDATE core.matches SET status = 'finished', home_score = 1, away_score = 0 WHERE id = (SELECT min(id) FROM core.matches WHERE competition_season_id = %s)", (edition,))
        self.assertEqual(sportscore._current_edition(self.db, KEY)[1], "2026/2027")

    def test_a5_a_table_without_a_club_or_ahead_of_every_match_is_refused(self):
        self.seed()
        body = self.widget()
        body["tables"][0]["rows"].pop()
        with self.assertRaises(SourceError):
            self.run_scope(body)
        with self.assertRaisesRegex(SourceError, "WRONG_EDITION"):
            self.run_scope(self.widget([(p, c, m + 20, w + 20, d, lost, f + 20, g, pts + 60) for p, c, m, w, d, lost, f, g, pts in
                                        [(1, 0, 3, 3, 0, 0, 3, 0, 9), (2, 1, 3, 2, 0, 1, 2, 1, 6), (3, 2, 3, 1, 0, 2, 1, 2, 3), (4, 3, 3, 0, 0, 3, 0, 3, 0)]]))
        self.assertEqual(self.one("SELECT count(*) FROM core.standings_official"), 0)

    def test_a6_a_new_result_has_the_table_read_again(self):
        edition = self.seed()
        self.run_scope()
        self.assertNotIn(f"standings:{KEY}", sportscore.overtaken(self.db, NOW + timedelta(hours=5)))
        self.db.execute("""UPDATE core.matches SET status = 'finished', home_score = 2, away_score = 0, match_date = %s, first_finished_at = %s
                           WHERE id = (SELECT min(id) FROM core.matches WHERE competition_season_id = %s AND status = 'not_started')""", (NOW.date(), NOW + timedelta(hours=4), edition))
        self.assertIn(f"standings:{KEY}", sportscore.overtaken(self.db, NOW + timedelta(hours=5)))

    def test_a7_every_opta_league_has_an_address_and_no_pitchapi_key_is_one(self):
        self.assertLessEqual(set(sportscore.OPTA_LEAGUES), set(sportscore.LEAGUES))
        self.assertEqual({key for key in sportscore.LEAGUES if key.startswith("l_v")}, set(sportscore.OPTA_LEAGUES))
        self.assertLessEqual(set(open_matchday.COPIES_OPTA.values()), set(sportscore.OPTA_LEAGUES.values()))


if __name__ == "__main__":
    unittest.main()
