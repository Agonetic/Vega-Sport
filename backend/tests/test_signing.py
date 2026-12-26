"""« S'il signe là » (vega/signing.py, docs/FAILURE_MODES_SIGNING.md). The pairs of fixtures/signing_pairs.json are those
backend/api/test/signing.test.mjs checks on the API's copy of the formulas; its players, clubs and coefficients are invented.
The second class runs the whole calculation on a small invented football: three leagues, five seasons."""

from datetime import date, timedelta
import json
import os
from pathlib import Path
import random
import sys
import unittest
from unittest import mock
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from prerequisites import required  # noqa: E402
from vega import signing  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None
DSN = os.environ.get("VEGA_V2_SIGNING_TEST_DSN")
PAIRS = json.loads((Path(__file__).parent / "fixtures/signing_pairs.json").read_text())


def arrival(window, y, x=0.0, five=True, fee=None):
    """An arrival whose only telling feature is the first."""
    over = signing.shift(window, 2 if window.month == 7 else 1)
    return {"x": [x, *[0.0] * (len(signing.FEATURES) - 1)], "y": y, "share": 0.8 if y else 0.2, "fee": fee, "loan": False,
            "window": window, "over": over, "five": five}


class Formulas(unittest.TestCase):
    def test_the_pairs_shared_with_the_api(self):
        model = PAIRS["model"]
        self.assertEqual(model["features"], list(signing.FEATURES))
        for pair in PAIRS["pairs"]:
            player, club, winter = PAIRS["players"][pair["player"]], PAIRS["clubs"][pair["club"]], pair["winter"]
            with self.subTest(player=pair["player"], club=pair["club"], winter=winter):
                got = signing.vector(player, club, winter)
                self.assertEqual(len(got), len(signing.FEATURES))
                for a, b in zip(got, pair["vector"]):
                    self.assertAlmostEqual(a, b, places=9)
                for fee, chance in pair["chances"].items():
                    self.assertAlmostEqual(signing.chance(model, player, club, winter, float(fee)), chance, places=9)
                for s, expected in enumerate(pair["stats"]):
                    got = signing.translate(model, player, club, s, winter)
                    self.assertEqual(got is None, expected is None, signing.STATS[s])
                    for a, b in zip(got or (), expected or ()):
                        self.assertAlmostEqual(a, b, places=9)

    def test_the_windows_and_what_lies_between_them(self):
        self.assertEqual(signing.windows(date(2022, 7, 1), date(2024, 1, 1)), [date(2022, 7, 1), date(2023, 1, 1), date(2023, 7, 1), date(2024, 1, 1)])
        self.assertEqual([signing.shift(date(2024, 1, 1), n) for n in (-3, -1, 0, 1, 2)],
                         [date(2022, 7, 1), date(2023, 7, 1), date(2024, 1, 1), date(2024, 7, 1), date(2025, 1, 1)])
        self.assertEqual([m for m in range(1, 13) if signing.is_winter(date(2026, m, 15))], [1, 9, 10, 11, 12])

    def test_a_price_counts_more_above_fifteen_millions_and_a_loan_has_none(self):
        self.assertEqual(signing.fee_terms(0), (1.0, 0.0, 0.0, 0.0))
        self.assertEqual(signing.fee_terms(40, loan=True), (1.0, 1.0, 0.0, 0.0))
        self.assertEqual(signing.fee_terms(15)[3], 0.0)
        self.assertGreater(signing.fee_terms(16)[3], 0.0)

    def test_the_price_moves_the_chances_and_not_their_average(self):
        rng, rows = random.Random(7), []
        for day in signing.windows(date(2022, 7, 1), date(2024, 1, 1)):
            for n in range(400):
                x, fee = rng.gauss(0, 1), rng.choice((0.0, 5.0, 40.0)) if n % 2 else None
                rows.append(arrival(day, rng.random() < signing.sigmoid(x - 0.5 + (fee or 0) / 40), x, fee=fee))
        said = signing.sigmoid(signing.score(signing.fit_chance(rows), rows))
        # The arrivals hold as many regulars as their chances add up to: fitted apart, the price counted twice.
        self.assertAlmostEqual(float(said.mean()), sum(a["y"] for a in rows) / len(rows), places=6)
        dear = [i for i, a in enumerate(rows) if a["fee"] == 40.0]
        self.assertAlmostEqual(float(said[dear].mean()), sum(rows[i]["y"] for i in dear) / len(dear), delta=0.03)

    def test_a_hundred_seasons_hold_exactly_the_chance_above_half(self):
        rng = random.Random(3)
        logits = [rng.gauss(-0.3, 1) for _ in range(800)]
        shares = [min(1.0, max(0.0, rng.random() * 0.7 + 0.3 * signing.sigmoid(z))) for z in logits]
        dots = signing.dots(logits, shares)
        self.assertEqual([int(k) for k in dots], list(range(signing.LEAST, signing.MOST + 1)))
        for chance, row in dots.items():
            self.assertEqual((len(row), sum(v > 50 for v in row)), (100, int(chance)))
            self.assertEqual(row, sorted(row))
            self.assertTrue(0 <= row[0] and row[-1] <= 100)

    def test_a_window_is_forecast_from_the_seasons_over_before_it_alone(self):
        rng, rows = random.Random(5), []
        for day in signing.windows(date(2022, 7, 1), date(2025, 1, 1)):
            for _ in range(60):
                x = rng.gauss(0, 1)
                rows.append(arrival(day, rng.random() < signing.sigmoid(1.5 * x), x))
        with mock.patch.object(signing, "MIN_FIT", 100):
            signing.judge(rows)
            said = {id(a): a["said"] for a in rows}
            # The first two windows have nothing over before them.
            self.assertEqual({a["window"] for a in rows if a["said"] is None}, {date(2022, 7, 1), date(2023, 1, 1)})
            # Turning the answers of a window round changes neither its own forecasts nor the next window's: its season is not over.
            last = date(2024, 7, 1)
            for a in rows:
                if a["window"] == last:
                    a["y"] = not a["y"]
            signing.judge(rows)
            self.assertEqual([a["said"] for a in rows], [said[id(a)] for a in rows])
            earlier = [a for a in rows if a["window"] == date(2023, 7, 1)]
            for a in earlier:
                a["y"] = not a["y"]
            signing.judge(rows)
            self.assertNotEqual([a["said"] for a in rows], [said[id(a)] for a in rows])

    def test_a_model_that_says_nothing_is_not_published(self):
        rng, rows = random.Random(6), []
        for day in signing.windows(date(2022, 7, 1), date(2025, 1, 1)):
            rows += [{**arrival(day, rng.random() < 0.4, rng.gauss(0, 1)), "line": "A"} for _ in range(60)]
        with mock.patch.multiple(signing, MIN_FIT=100, MIN_JUDGED=50):
            self.assertIsNone(signing.build(rows))
        self.assertIsNone(signing.build(rows[:10]))


# The invented football: a club lines up its best players of the day, and four of each squad change club between two halves.
ROLES = ("goalkeeper", "centre_back", "centre_back", "full_back", "full_back", "defensive_midfielder", "central_midfielder",
         "central_midfielder", "winger", "winger", "centre_forward")
CLUBS, SQUAD, MOVED = 6, 16, 4  # clubs of a league, players of a club, players who leave it at each window
FIRST, TODAY = date(2021, 7, 1), date(2026, 9, 15)
SMALL = {"MIN_FIT": 200, "MIN_JUDGED": 60, "MIN_MOVES": 60, "MIN_PEERS": 6}


def football(db):
    """Three leagues, the third outside the five: each club plays each other twice in a half, from July 2021 to today."""
    rng = random.Random(11)
    x = db.execute
    for year in range(2021, 2027):
        x("INSERT INTO core.seasons(id, label) VALUES (%s, %s) ON CONFLICT DO NOTHING", (year, f"{year}/{year + 1}"))
        x("SELECT core.ensure_season_partitions(%s)", (year,))
    x("INSERT INTO agg.power_runs(id, kind, status, method_version) VALUES (1, 'elo', 'published', 'test')")
    for league, key in enumerate((*signing.FIVE[:2], "l_other1"), 1):
        x("INSERT INTO core.competitions(id, name, kind, calendar_year) VALUES (%s, %s, 'league', false)", (league, f"League {league}"))
        x("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id) VALUES ('competition', 'pitchapi', %s, %s)", (key, league))
        x("INSERT INTO agg.league_levels(competition_id, entry_level, level, teams, links, linked, run_id) VALUES (%s, 1500, %s, %s, 9, true, 1)",
          (league, 1700 - 150 * (league == 3), CLUBS))
        for year in range(2021, 2027):
            x("INSERT INTO core.competition_seasons(id, competition_id, season_id) VALUES (%s, %s, %s)", (10 * year + league, league, year))
    clubs = {c: 1 + (c - 1) // CLUBS for c in range(1, 3 * CLUBS + 1)}
    elo = {c: 1700 - 150 * (league == 3) + rng.gauss(0, 60) for c, league in clubs.items()}
    squads = {c: list(range((c - 1) * SQUAD + 1, c * SQUAD + 1)) for c in clubs}
    role = {p: ROLES[n % 11] for squad in squads.values() for n, p in enumerate(squad)}
    worth = {p: rng.gauss(0, 1) + (elo[c] - 1660) / 60 for c, squad in squads.items() for p in squad}
    for c in clubs:
        x("INSERT INTO core.teams(id, name) VALUES (%s, %s)", (c, f"Club {c}"))
    for p in role:
        x("INSERT INTO core.players(id, name, birth_date) VALUES (%s, %s, %s)", (p, f"Player {p}", date(1994 + p % 11, 1 + p % 12, 1)))
    matches, listed, played, elos, transfers, number = [], [], [], [], [], 0
    for day in signing.windows(FIRST, TODAY):
        if day > FIRST:
            leaving = [(p, c) for c in clubs for p in rng.sample(squads[c], MOVED)]
            places = [c for _, c in leaving]
            rng.shuffle(places)
            for (p, c), to in zip(leaving, places):
                if to != c:
                    squads[c].remove(p)
                    squads[to].append(p)
                    transfers.append((p, c, to, day + timedelta(days=10), "transfer", int(1e6 * max(0.0, 10 + 8 * worth[p]))))
        season = day.year - (day.month == 1)
        pairs = [(a, b) for a in clubs for b in clubs if a != b and clubs[a] == clubs[b]]
        for a, b in pairs:
            number += 1
            on = day + timedelta(days=40 + rng.randrange(100))
            if on >= TODAY:
                continue
            matches.append((number, 10 * season + clubs[a], season, on, on, "finished", a, b, "pitchapi"))
            for c in (a, b):
                elos.append((number, c, season, on, elo[c], elo[c], 0.5, 0.5, 1))
                eleven = set(sorted(squads[c], key=lambda p: -worth[p] - rng.gauss(0, 0.8))[:11])
                for p in squads[c]:
                    listed.append((season, number, c, p, p in eleven))
                    if p in eleven:
                        n = max(0.0, 2 + worth[p])
                        played.append((season, number, p, c, 90, 40, rng.random() < n / 20, int(rng.random() * n), int(n), int(n * 10), int(n * 12)))
    for table, columns, rows in (
            ("core.matches", "id, competition_season_id, season_id, kickoff_at, match_date, status, home_team_id, away_team_id, source", matches),
            ("agg.team_elo", "match_id, team_id, season_id, kickoff_at, elo_before, elo_after, expected, result, run_id", elos),
            ("core.lineup_players", "season_id, match_id, team_id, player_id, is_starter", listed),
            ("core.player_match_stats", "season_id, match_id, player_id, team_id, minutes_played, touches, goals, total_shots, chances_created, "
                                        "accurate_passes, accurate_passes_total", [(*r[:6], int(r[6]), *r[7:]) for r in played])):
        with db.cursor().copy(f"COPY {table}({columns}) FROM STDIN") as copy:
            for row in rows:
                copy.write_row(row)
    with db.cursor() as cur:
        cur.executemany("""INSERT INTO core.player_transfers(player_id, from_team_id, to_team_id, transfer_date, kind, fee_eur, source, as_of)
                           VALUES (%s, %s, %s, %s, %s, %s, 'transfermarkt', '2026-09-01')""", transfers)
        cur.executemany("""INSERT INTO agg.player_power(season_id, player_id, role, matches, minutes, total, rate, eligible, run_id)
                           VALUES (%s, %s, %s, 20, 1800, 0, 0, true, 1)""", [(year, p, r) for p, r in role.items() for year in range(2021, 2027)])


@required(DSN and psycopg, "requires VEGA_V2_SIGNING_TEST_DSN and psycopg")
class Database(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from template_base import fresh

        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_signing_test":
            raise RuntimeError("dedicated local test DB required")
        cls.db = fresh(DSN)
        cls.addClassCleanup(cls.db.close)
        with cls.db.transaction():
            football(cls.db)
        cls.db.execute("ANALYZE")

    def setUp(self):
        patch = mock.patch.multiple(signing, **SMALL)
        patch.start()
        self.addCleanup(patch.stop)

    def one(self, sql, *args):
        return self.db.execute(sql, args).fetchone()

    def test_the_whole_calculation_and_its_rhythm(self):
        fitted, players, clubs = signing.daily(self.db, TODAY)
        self.assertGreaterEqual(fitted, SMALL["MIN_FIT"])
        number, payload = self.one("SELECT id, payload FROM agg.signing_models")
        # Better than the average chance on windows it had not seen.
        self.assertLess(payload["error"], payload["blind"])
        self.assertGreaterEqual(payload["judged"], SMALL["MIN_JUDGED"])
        # The arrivals of the five leagues alone, none whose season is not over, and what was said only from the third window.
        count, first, last, early = self.one("""SELECT count(*), min(opened_on), max(opened_on), count(*) FILTER (WHERE said IS NOT NULL AND opened_on < '2023-07-01')
                                                FROM agg.signing_arrivals WHERE model_id = %s""", number)
        self.assertEqual((first, last, early), (date(2022, 7, 1), date(2026, 1, 1), 0))
        self.assertGreater(count, SMALL["MIN_JUDGED"])
        self.assertEqual(self.one("SELECT count(*) FROM agg.signing_arrivals a JOIN core.teams t ON t.id = a.team_id WHERE t.id > %s", 2 * CLUBS)[0], 0)
        # Every club of the five leagues' present editions; no goalkeeper, nobody under the minutes asked for.
        self.assertEqual(clubs, 2 * CLUBS)
        roles, least = self.one("SELECT array_agg(DISTINCT data->>'role'), min((data->>'minutes')::float) FROM agg.signing_players")
        self.assertNotIn("goalkeeper", roles)
        self.assertGreaterEqual(least, signing.MIN_MINUTES)
        self.assertEqual(players, self.one("SELECT count(*) FROM agg.signing_players")[0])
        # The same day again: nothing is due, nothing is written.
        written = self.one("SELECT max(xmin::text::bigint) FROM agg.signing_players")[0]
        self.assertEqual(signing.daily(self.db, TODAY), (None, None, None))
        self.assertEqual(self.one("SELECT max(xmin::text::bigint) FROM agg.signing_players")[0], written)
        # The next day, the players and the clubs alone.
        self.assertEqual(signing.daily(self.db, TODAY + timedelta(days=1)), (None, players, clubs))
        self.assertEqual(self.one("SELECT count(*), max(as_of) FROM agg.signing_runs"), (1, TODAY + timedelta(days=1)))
        # A month later, one model in the place of the other, its arrivals with it.
        self.assertEqual(signing.refresh(self.db, TODAY + signing.REFIT_AFTER), fitted)
        self.assertEqual(self.one("SELECT count(*), min(id) > %s FROM agg.signing_models", number), (1, True))
        self.assertEqual(self.one("SELECT count(*) FROM agg.signing_arrivals")[0], count)
        # Too few arrivals: the model in place stays, and serves.
        with mock.patch.object(signing, "MIN_FIT", 10**6):
            self.assertEqual(signing.refresh(self.db, TODAY + 3 * signing.REFIT_AFTER), 0)
        self.assertEqual(self.one("SELECT count(*) FROM agg.signing_models")[0], 1)
        # What the API reads: a player and a club give a chance and rates.
        model = self.one("SELECT payload FROM api.signing_models")[0]
        player = self.one("SELECT data FROM api.signing_players WHERE data->>'line' = 'A' ORDER BY player_key LIMIT 1")[0]
        club = self.one("SELECT data FROM api.signing_clubs ORDER BY team_key LIMIT 1")[0]
        self.assertTrue(0 < signing.chance(model, player, club, True, 10.0) < 1)
        low = signing.translate(model, player, club, signing.STATS.index("shots"), True)
        self.assertTrue(0 <= low[1] <= low[0] <= low[2])


if __name__ == "__main__":
    unittest.main()
