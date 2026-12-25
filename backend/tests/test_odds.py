"""Bookmakers' odds of the coming matches (vega/sources/odds.py), against small synthetic
responses: reading them, naming the match, keeping the latest and the opening prices; and the
model's private reading (262), which the site must never show."""
from datetime import datetime, timedelta, timezone
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from vega import sources
from vega.sources import SourceError, odds, snapshot
from template_base import fresh

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
NOW = datetime(2026, 11, 15, 8, tzinfo=timezone.utc)


def event(ident, home, away, kickoff, books):
    return {"id": ident, "sport_key": "soccer_france_ligue_one", "commence_time": kickoff, "home_team": home, "away_team": away,
            "bookmakers": [{"key": key, "title": title, "last_update": "2026-11-15T07:00:00Z",
                            "markets": [{"key": "h2h", "outcomes": [{"name": home, "price": h}, {"name": away, "price": a}, {"name": "Draw", "price": d}]}]}
                           for key, title, h, d, a in books]}


def book(result=None, goals=(), key="b"):
    """A bookmaker as sent: its result's prices (Lens, Draw, Nice) and its goals', [(line, over, under)]."""
    markets = [{"key": "h2h", "outcomes": [{"name": n, "price": p} for n, p in zip(("Lens", "Draw", "Nice"), result)]}] if result else []
    markets += [{"key": "totals", "outcomes": [{"name": "Over", "price": o, "point": line}, {"name": "Under", "price": u, "point": line}]}
                for line, o, u in goals]
    return {"key": key, "title": key, "markets": markets}


class PureTest(unittest.TestCase):
    def test_no_key_nothing_due(self):
        with patch.dict(os.environ, {"V2_ODDS_SHOWN": "true"}):
            os.environ.pop("V2_ODDS_API_KEY", None)
            self.assertEqual(odds.scopes(NOW), {})

    def test_a_key_alone_reads_for_the_model_and_nothing_for_the_site(self):
        with patch.dict(os.environ, {"V2_ODDS_API_KEY": "test"}):
            os.environ.pop("V2_ODDS_SHOWN", None)
            due = odds.scopes(NOW)
            self.assertEqual(set(due), {f"market:{sport}" for sport in odds.MARKET})
            # Every other night: due at the first pass of the second night, whatever the hour of the last one, and not before.
            [period] = set(due.values())
            self.assertTrue(timedelta(hours=28) < period <= timedelta(hours=44))
            # The free plan: two markets, one region, at most sixteen nights of a month.
            self.assertLessEqual(len(due) * 2 * 16, 500)
            os.environ["V2_ODDS_SHOWN"] = "true"
            shown = odds.scopes(NOW)
            self.assertEqual(len(shown), len(odds.MARKET) + len(odds.LEAGUES))
            self.assertEqual(shown["odds:soccer_france_ligue_one"].total_seconds(), 24 * 3600)

    def test_the_median_prices_of_a_match(self):
        read = lambda *books: odds.middle_prices(books, "Lens", "Nice")  # noqa: E731
        # A betting exchange nobody plays on yet moves nothing; a bookmaker without the three prices is left out.
        self.assertEqual(read(book((2.0, 3.4, 3.5)), book((2.1, 3.5, 3.6)), book((1.01, 1000, 1000)), book((2.0, None, 3.5))),
                         (2.0, 3.5, 3.6, 3, None, None, None, 0))
        # The goals on the half line most quote, 2.5 when tied; never a whole or a quarter line, which may give the stake back.
        self.assertEqual(read(book((2, 3, 4), [(2.5, 1.9, 1.9)]), book((2, 3, 4), [(3.5, 3.0, 1.4)]), book(None, [(3.5, 3.2, 1.3)]))[4:],
                         (3.5, 3.1, 1.35, 2))
        self.assertEqual(read(book((2, 3, 4), [(3.5, 3.0, 1.4)]), book((2, 3, 4), [(2.5, 1.9, 1.8)]))[4:], (2.5, 1.9, 1.8, 1))
        self.assertEqual(read(book((2, 3, 4), [(2.25, 1.9, 1.9), (3, 2.2, 1.7)]))[4:], (None, None, None, 0))
        self.assertIsNone(read(book(None, [(2.5, 1.9, 1.9)])))

    def test_the_clubs_the_sources_names_designate(self):
        # The base keeps the official names; the source sends short English ones.
        clubs = {1: {"FC Internazionale Milano"}, 2: {"AC Milan", "Milan"}, 3: {"Bologna FC 1909"}, 4: {"AS Roma"}}
        self.assertEqual(odds.designated({"Inter Milan", "AC Milan", "Bologna", "AS Roma"}, clubs), {"Bologna": 3, "AS Roma": 4})
        clubs[1].add("Inter")  # « Milan » alone would have made both the same club: neither is, rather than the wrong one
        self.assertEqual(odds.designated({"Inter Milan", "AC Milan", "Bologna", "AS Roma"}, clubs),
                         {"Inter Milan": 1, "AC Milan": 2, "Bologna": 3, "AS Roma": 4})
        clubs = {1: {"Stade Rennais FC"}, 2: {"Racing Club de Lens"}, 3: {"Association Jeunesse Auxerroise"}, 4: {"Athletic Club"}}
        self.assertEqual(odds.designated({"Rennes", "RC Lens", "Auxerre", "Athletic Bilbao"}, clubs), {"Rennes": 1, "RC Lens": 2, "Auxerre": 3})

    def test_the_match_an_event_is(self):
        at = NOW + timedelta(days=5)
        matches = [(1, 2026, at, 10, 20), (2, 2026, at + timedelta(hours=2), 30, 40), (3, 2026, at + timedelta(days=7), 20, 10)]
        self.assertEqual(odds.match_of(matches, at + timedelta(minutes=30), 10, 20), (1, 2026))
        self.assertEqual(odds.match_of(matches, at, None, 20), (1, 2026))  # one name is enough
        self.assertEqual(odds.match_of(matches, at, 30, None), (2, 2026))
        self.assertIsNone(odds.match_of(matches, at, None, None))
        self.assertIsNone(odds.match_of(matches, at, 20, 10))  # the return match, a week later
        self.assertIsNone(odds.match_of(matches, at, 30, 20))  # two known clubs that do not meet: no match, rather than one of theirs
        self.assertIsNone(odds.match_of([*matches, (4, 2026, at, 10, 20)], at, 10, 20))  # one match stored twice

    def test_a_response_is_read_by_outcome_name(self):
        body = [event("e1", "Troyes", "Le Havre", "2026-11-20T19:45:00Z", [("betclic_fr", "Betclic", 2.0, 3.4, 3.5)])]
        body[0]["bookmakers"].append({"key": "broken", "markets": [{"key": "h2h", "outcomes": [{"name": "Troyes", "price": 2.0}]}]})
        [(ident, kickoff, home, away, books)] = odds.parse(body)
        self.assertEqual((ident, home, away, kickoff.hour), ("e1", "Troyes", "Le Havre", 19))
        self.assertEqual(books, [("betclic_fr", "Betclic", datetime(2026, 11, 15, 7, tzinfo=timezone.utc), 2.0, 3.4, 3.5)])
        with self.assertRaises(SourceError):
            odds.parse({"message": "quota"})

    def test_two_spellings_of_one_club(self):
        self.assertTrue(odds.same_club("Paris Saint Germain", "Paris Saint-Germain"))
        self.assertTrue(odds.same_club("Troyes", "ESTAC Troyes"))
        self.assertFalse(odds.same_club("Paris FC", "Paris Saint-Germain"))
        self.assertFalse(odds.same_club("", "Lens"))


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB and psycopg")
class OddsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_sources_test":
            raise RuntimeError("dedicated local sources DB required")
        cls.db = fresh(DSN)
        x = cls.db.execute
        x("INSERT INTO core.countries(code) VALUES ('FRA')")
        x("INSERT INTO core.seasons(id, label) VALUES (2026, '2026/2027') ON CONFLICT DO NOTHING")
        x("INSERT INTO core.competitions(id, name, country_code, kind) VALUES (30, 'Ligue 1', 'FRA', 'league')")
        x("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label) VALUES (30, 30, 2026, '2026/2027')")
        x("INSERT INTO core.teams(id, name, country_code) VALUES (1, 'Troyes', 'FRA'), (2, 'Le Havre', 'FRA'), (3, 'Lens', 'FRA'), (4, 'Nice', 'FRA')")
        x("SELECT core.ensure_season_partitions(2026)")
        x("""INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, kickoff_at, match_date)
             VALUES (500, 30, 2026, 'pitchapi', 'not_started', 1, 2, '2026-11-20T19:45:00Z', '2026-11-20'),
                    (501, 30, 2026, 'pitchapi', 'not_started', 3, 4, '2026-11-21T16:00:00Z', '2026-11-21')""")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")
        cls.db.close()

    def test_the_models_reading_is_private(self):
        sent, asked = [
            {"id": "m1", "commence_time": "2026-11-21T16:00:00Z", "home_team": "RC Lens", "away_team": "OGC Nice", "bookmakers": [
                {"key": "pinnacle", "markets": [
                    {"key": "h2h", "outcomes": [{"name": "RC Lens", "price": 2.0}, {"name": "OGC Nice", "price": 3.6}, {"name": "Draw", "price": 3.5}]},
                    {"key": "totals", "outcomes": [{"name": "Over", "price": 1.8, "point": 2.5}, {"name": "Under", "price": 2.0, "point": 2.5}]}]}]},
            event("m2", "Troyes", "Le Havre", "2026-11-15T07:30:00Z", [("pinnacle", "Pinnacle", 1.1, 9.0, 21.0)]),  # under way
            event("m3", "Monaco", "Lille", "2026-11-22T20:00:00Z", [("pinnacle", "Pinnacle", 2.1, 3.3, 3.2)]),  # no such match
        ], []

        def get(url, headers=None):
            self.assertEqual(self.db.info.transaction_status, psycopg.pq.TransactionStatus.IDLE)  # a slow answer must not cost the session
            asked.append((urlparse(url), headers))
            return sent if "/soccer_france_ligue_one/" in url else []

        def read(now, get=get):
            """The nightly pass's own path, as its role: what became of each scope."""
            self.db.execute("SET ROLE vega_collect")
            try:
                return {scope: code for (_, scope), code in sources.run_due(self.db, get, now, names={"oddsapi"}).items()}
            finally:
                self.db.execute("RESET ROLE")

        table = lambda name: self.db.execute(f"SELECT * FROM {name} ORDER BY 1").fetchall()  # noqa: E731
        run = lambda: self.db.execute(  # noqa: E731
            "SELECT status::text, error_code, rows_written, unmatched FROM ops.source_runs WHERE scope = 'market:soccer_france_ligue_one'").fetchone()
        shown, links = table("core.match_odds"), table("core.provider_ids")
        with patch.dict(os.environ, {"V2_ODDS_API_KEY": "secret-key"}):
            self.assertEqual(read(NOW), {f"market:{sport}": "ok" for sport in odds.MARKET})
            self.assertEqual(run(), ("ok", None, 1, 1))
            [(url, headers)] = [call for call in asked if "ligue_one" in call[0].path]
            query = parse_qs(url.query)
            self.assertEqual((url.path, query["regions"], query["markets"], query["commenceTimeFrom"]),
                             ("/v4/sports/soccer_france_ligue_one/odds/", ["eu"], ["h2h,totals"], ["2026-11-15T08:00:00Z"]))
            self.assertEqual(headers, {"x-api-key": "secret-key"})
            self.assertNotIn("secret-key", url.geturl())  # an address may be logged
            [(match, season, _, *prices, fetched)] = table("core.market_odds")
            self.assertEqual((match, season, fetched), (501, 2026, NOW))
            self.assertEqual([round(p, 2) for p in prices], [2.0, 3.5, 3.6, 1, 2.5, 1.8, 2.0, 1])
            # Nothing the night after; two nights later the row is replaced, its goals included when nobody quotes them any more.
            self.assertEqual(read(NOW + timedelta(hours=28)), {})
            sent[0]["bookmakers"][0]["markets"].pop()
            sent[0]["bookmakers"][0]["markets"][0]["outcomes"][0]["price"] = 1.9
            read(NOW + timedelta(hours=44))
            [(*_, home, _, _, _, line, over, under, books, _)] = table("core.market_odds")
            self.assertEqual((round(home, 2), line, over, under, books), (1.9, None, None, None, 0))
            # An answer that is not one costs its league the night, never the other leagues nor the sources after them.
            kept = table("core.market_odds")
            for night, broken in enumerate(({"message": "quota"}, [{**sent[0], "bookmakers": ["?"]}], [{**sent[0], "bookmakers": [{"markets": 3}]}]), 2):
                outcomes = read(NOW + timedelta(hours=44 * night), lambda url, headers: broken if "/soccer_france_ligue_one/" in url else [])
                self.assertEqual((len(outcomes), [scope for scope, code in outcomes.items() if code != "ok"]),
                                 (len(odds.MARKET), ["market:soccer_france_ligue_one"]))
                self.assertEqual(run()[:2], ("error", "INVALID_RESPONSE"))
            self.assertEqual(table("core.market_odds"), kept)
        # The site and the shadow models see none of it: not the odds a page shows, not a link, not a right to read.
        self.assertEqual((table("core.match_odds"), table("core.provider_ids")), (shown, links))
        readers = {role for (role,) in self.db.execute(
            """SELECT rolname FROM pg_roles WHERE rolname LIKE 'vega%' AND NOT rolsuper
                 AND has_table_privilege(rolname, 'core.market_odds', 'SELECT')""").fetchall()}
        self.assertEqual(readers & {"vega_read", "vega_ml_writer", "vega_ml_inference", "vega_ml_evaluator", "vega_ml_release_admin"}, set())
        self.assertLessEqual({"vega_collect", "vega_calc"}, readers)
        self.assertEqual(self.db.execute(
            """SELECT count(*) FROM pg_depend d JOIN pg_rewrite r ON r.oid = d.objid
               WHERE d.classid = 'pg_rewrite'::regclass AND d.refobjid = 'core.market_odds'::regclass""").fetchone(), (0,))
        # Nor does it keep on the site a match its source withdraws.
        self.assertEqual(snapshot._guard_dependents(self.db, "pitchapi", [501], []), {501: "core.matches.kickoff_at"})
        self.db.execute("UPDATE core.matches SET kickoff_at = NULL WHERE id = 501")
        self.assertEqual(snapshot._guard_dependents(self.db, "pitchapi", [501], []), {})

    def test_odds_are_linked_and_kept_with_their_opening_line(self):
        os.environ["V2_ODDS_API_KEY"] = "test-key"
        try:
            calls = []

            def get(url):
                query = parse_qs(urlparse(url).query)
                calls.append((urlparse(url).path, query["regions"], query["markets"]))
                return responses.pop(0)

            responses = [[
                event("e1", "ESTAC Troyes", "Le Havre AC", "2026-11-20T19:45:00Z", [("betclic_fr", "Betclic", 2.0, 3.4, 3.5), ("winamax_fr", "Winamax", 1.95, 3.35, 3.6)]),
                event("e9", "Monaco", "Lille", "2026-11-22T20:00:00Z", [("betclic_fr", "Betclic", 2.1, 3.3, 3.2)]),  # no such match
            ], [
                event("e1", "ESTAC Troyes", "Le Havre AC", "2026-11-20T19:45:00Z", [("betclic_fr", "Betclic", 1.9, 3.5, 3.8)]),
            ]]
            with self.db.transaction():
                self.assertEqual(odds.run(self.db, get, "odds:soccer_france_ligue_one", NOW), (2, 1))
            self.assertEqual(calls[0], ("/v4/sports/soccer_france_ligue_one/odds/", ["fr"], ["h2h"]))
            self.assertEqual(self.db.execute("SELECT entity_id FROM core.provider_ids WHERE entity_type='match' AND provider='oddsapi' AND provider_key='e1'").fetchone(), (500,))
            # A second read moves the latest prices; the opening ones stay.
            with self.db.transaction():
                self.assertEqual(odds.run(self.db, get, "odds:soccer_france_ligue_one", NOW), (1, 0))
            row = self.db.execute("SELECT home, draw, away, first_home, first_away FROM core.match_odds WHERE match_id=500 AND bookmaker='betclic_fr'").fetchone()
            self.assertEqual(tuple(round(v, 2) for v in row), (1.9, 3.5, 3.8, 2.0, 3.5))
            chances = self.db.execute("SELECT home_chance + draw_chance + away_chance FROM api.match_odds WHERE match_key=500").fetchall()
            self.assertTrue(all(abs(c - 1) < 1e-9 for (c,) in chances))
        finally:
            os.environ.pop("V2_ODDS_API_KEY", None)


if __name__ == "__main__":
    unittest.main()
