"""The leagues Opta alone brings: their official table, and their matches open-matchday held.

Failure modes, written first: docs/audits/2026-12-24/FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md (the letters in the names).

Needs VEGA_V2_SOURCES_TEST_DSN on a disposable local base.
"""

from datetime import date, datetime, timedelta, timezone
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


class Copy(Base):
    """B. The matches stored in the wrong copy."""

    NOW = datetime(2026, 10, 5, 12, tzinfo=timezone.utc)  # ten rounds are played

    def read(self, games=CALENDAR, now=NOW):
        report = []
        with self.db.transaction():
            open_matchday.save(self.db, FOLDER, "efbet Liga", SEASON, *files(games), now, report=report)
        return report

    def club(self, name):
        return self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'team' AND provider = 'open_matchday' AND provider_key = %s", "name:" + name)

    def copy_id(self):
        return self.one("SELECT id FROM core.competition_seasons WHERE cup_key = %s", f"open-matchday:{FOLDER}:{SEASON}")

    def as_on_24_december(self):
        """The base as Opta's import left it: the matches of Ludo in the league, under Ludo's own identity; the fixtures of
        the other clubs linked to the copy's matches; nothing of Vasas."""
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
                found = self.one("SELECT entity_id FROM core.provider_ids WHERE entity_type = 'match' AND provider = 'open_matchday' AND provider_key = %s", f"{FOLDER}:{SEASON}:{day}|{home}|{away}")
                self.bind("match", "opta", f"opta-{n}", found)

    def held(self, edition):
        """{(day, home, away)} of an edition, Ludo under one name."""
        names = {self.club(c): c for c in CLUBS} | {self.ludo: "Ludo"}
        return [(str(d), names[h], names[a]) for d, h, a in self.db.execute("SELECT match_date, home_team_id, away_team_id FROM core.matches WHERE competition_season_id = %s", (edition,))]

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
