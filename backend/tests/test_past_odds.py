"""The private trial of the past odds (vega/past_odds.py): what it reads in prices, that it never reads those of the match
it forecasts nor of a later one, and its report on a real base, read as the calculator and written nowhere."""
from collections import namedtuple
import contextlib
from datetime import datetime, timedelta, timezone
import io
from math import log
import os
from pathlib import Path
import sys
import unittest
from unittest.mock import patch
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

try:
    import numpy
    import psycopg
except ImportError:
    psycopg = None
else:
    from vega import forecast, past_odds, worker
    from template_base import fresh

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
FIRST = datetime(2027, 1, 9, 15, tzinfo=timezone.utc)
Match = namedtuple("Match", "league kickoff home away finished home_score away_score computed_at home_goals away_goals rho chances "
                            "price_home price_draw price_away goals_line goals_over goals_under")


def prices(home, away, *, line=2.5, margin=1.06):
    """The prices of a market that expects these goals: (home, draw, away, line, over, under)."""
    grid = forecast.score_grid(home, away, past_odds.RHO)
    over = past_odds.over(grid, line)
    return *(p ** (-1 / margin) for p in forecast.outcome(grid)), line, over ** (-1 / margin), (1 - over) ** (-1 / margin)


def match(day, home, away, market=None, *, goals=(1.5, 1.2), score=(1, 0), league=1):
    kickoff = FIRST + timedelta(days=day)
    grid = forecast.score_grid(*goals, -0.08)
    return Match(league, kickoff, home, away, score is not None, *(score or (None, None)), kickoff - timedelta(hours=10), *goals, -0.08,
                 list(forecast.outcome(grid)), *(market or (None,) * 6))


@unittest.skipUnless(psycopg, "requires numpy and psycopg")
class ReadingTest(unittest.TestCase):
    def test_the_margin_goes_and_the_chances_stay(self):
        true = (0.62, 0.23, 0.15)
        for margin in (1, 1.03, 1.12):
            found = past_odds.fair([p ** (-1 / margin) for p in true])
            self.assertTrue(all(abs(a - b) < 1e-9 for a, b in zip(found, true)))

    def test_the_goals_that_give_the_prices_back(self):
        for home, away in ((1.5, 1.2), (3.4, 0.4), (0.3, 2.9)):
            for line in (1.5, 2.5, 3.5):
                *result, at, over, under = prices(home, away, line=line)
                found = past_odds.implied(result, (at, over, under), None)
                self.assertTrue(abs(found[0] - home) + abs(found[1] - away) < 1e-6, (home, away, line, found))
            # Without the goals' prices, the forecast's own total and the result's balance.
            found = past_odds.implied(prices(home, away)[:3], (None, None, None), home + away)
            self.assertTrue(abs(found[0] - home) + abs(found[1] - away) < 1e-6)
        self.assertIsNone(past_odds.implied((1.5, 1.2, 251), (None, None, None), 2.6))


@unittest.skipUnless(psycopg, "requires numpy and psycopg")
class CorrectionTest(unittest.TestCase):
    def test_nothing_past_nothing_corrected(self):
        at = FIRST
        self.assertEqual(list(past_odds.correction([], 1, 2, at)), [0, 0])
        gap = log(1.3)
        for kickoff in (at, at + timedelta(days=1), at - past_odds.MEMORY - timedelta(hours=1)):  # not yet played, or forgotten
            self.assertEqual(list(past_odds.correction([(kickoff, 1, 2, gap, gap)], 1, 2, at)), [0, 0])

    def test_a_club_the_market_rates_higher_scores_more_next_time(self):
        # Club 1 is priced 30 % more goals than forecast, home and away, against four clubs priced as forecast.
        past = [(FIRST + timedelta(days=7 * week), *((1, club, log(1.3), 0) if week % 2 else (club, 1, 0, log(1.3))))
                for week, club in enumerate((2, 3, 4, 5, 2, 3, 4, 5))]
        at = FIRST + timedelta(days=56)
        home, away = past_odds.correction(past, 1, 6, at)
        self.assertTrue(0.1 < home < log(1.3) and abs(away) < home / 2, (home, away))
        self.assertTrue(past_odds.correction(past, 6, 1, at)[1] > 0.1)
        # The pull to zero: one match says less than eight, and the same matches say less two months later.
        self.assertTrue(0 < past_odds.correction(past[-1:], 1, 6, at)[0] < home)
        self.assertTrue(0 < past_odds.correction(past, 1, 6, at + timedelta(days=60))[0] < home)

    def test_the_fit_is_the_one_measured(self):
        """The coordinate descent the settings were chosen with (each gap in turn, the others held) finds the same gaps."""
        rng = numpy.random.default_rng(3)
        past = [(FIRST + timedelta(days=int(day)), *(int(c) for c in rng.choice(8, 2, replace=False)), *rng.normal(0, 0.2, 2))
                for day in sorted(rng.integers(0, 60, 40))]
        at = FIRST + timedelta(days=61)
        level, field, attack, defence = 0.0, 0.0, [0.0] * 8, [0.0] * 8
        weight = [0.5 ** ((at - m[0]) / past_odds.HALF_LIFE) for m in past]

        def left():
            return [(w, h, a, x - level - field / 2 - attack[h] - defence[a], y - level + field / 2 - attack[a] - defence[h])
                    for w, (_, h, a, x, y) in zip(weight, past)]

        total, pull = sum(weight), past_odds.SHRINKAGE
        for _ in range(2000):
            level = (sum(w * (x + y) for w, _, _, x, y in left()) + 2 * total * level) / (2 * total + pull)
            field = (sum(w * (x - y) / 2 for w, _, _, x, y in left()) + total * field / 2) / (total / 2 + pull)
            for club in range(8):
                n = sum(w for w, h, a, _, _ in left() if club in (h, a))
                attack[club] = (sum(w * (x if h == club else y) for w, h, a, x, y in left() if club in (h, a)) + n * attack[club]) / (n + pull)
                defence[club] = (sum(w * (y if h == club else x) for w, h, a, x, y in left() if club in (h, a)) + n * defence[club]) / (n + pull)
        found = past_odds.correction(past, 2, 5, at)
        self.assertAlmostEqual(found[0], level + field / 2 + attack[2] + defence[5], places=9)
        self.assertAlmostEqual(found[1], level - field / 2 + attack[5] + defence[2], places=9)


@unittest.skipUnless(psycopg, "requires numpy and psycopg")
class ReplayTest(unittest.TestCase):
    rich = prices(2.2, 1.0)
    season = [match(0, 1, 2, rich), match(7, 3, 1, prices(1.0, 1.9)), match(10, 2, 3, prices(1.5, 1.2)),
              match(15, 1, 3, rich, score=(3, 1)), match(16, 2, 1, rich, score=(0, 2))]

    def test_only_the_matches_after_two_weeks_of_prices_count(self):
        self.assertEqual(len(past_odds.replay(self.season)), 2)
        to_come, other_league = match(20, 1, 2, score=None), match(21, 8, 9, league=2)
        late = match((past_odds.END - FIRST).days + 1, 1, 2)
        self.assertEqual(len(past_odds.replay([*self.season, to_come, other_league, late])), 3)
        self.assertEqual(past_odds.replay([m._replace(price_home=None) for m in self.season]), [])

    def test_prices_that_agree_with_the_forecast_change_nothing(self):
        agreed = [m._replace(rho=past_odds.RHO, **dict(zip(Match._fields[-6:], prices(m.home_goals, m.away_goals)))) for m in self.season]
        for published, corrected, goals, goals_corrected in past_odds.replay(agreed):
            self.assertAlmostEqual(goals, goals_corrected, places=9)
        [(before, after, *_), _] = past_odds.replay([m._replace(chances=list(forecast.outcome(forecast.score_grid(1.5, 1.2, m.rho)))) for m in agreed])
        self.assertAlmostEqual(before, after, places=9)

    def test_neither_its_own_prices_nor_a_later_match_s_are_read(self):
        *before, second_last, last = self.season
        expected = past_odds.replay(self.season)
        # The last match's own prices, and those of the one played the day before it but after its forecast was written.
        for changed in ([*before, second_last, last._replace(price_home=30.0, goals_over=9.0)],
                        [*before, second_last, last._replace(price_home=None)]):
            self.assertEqual(past_odds.replay(changed), expected)
        early = last._replace(computed_at=second_last.kickoff - timedelta(minutes=1))
        cheap = second_last._replace(price_home=30.0)
        self.assertEqual(past_odds.replay([*before, second_last, early])[1], past_odds.replay([*before, cheap, early])[1])
        self.assertNotEqual(past_odds.replay([*before, second_last, last])[1], past_odds.replay([*before, cheap, last])[1])

    def test_the_losses(self):
        [(published, _, goals, _), (_, corrected, _, _)] = past_odds.replay(self.season)
        self.assertAlmostEqual(published, -log(self.season[3].chances[0]))  # 3-1: a home win
        grid = forecast.score_grid(1.5, 1.2, -0.08)
        self.assertAlmostEqual(goals, -log(sum(grid[i][j] for i in range(11) for j in range(11) if i + j >= 3)))
        self.assertLess(corrected, -log(self.season[4].chances[2]))  # 0-2: the away side is the one the prices rated higher

    def test_a_gap_and_its_interval(self):
        gap, low, high = past_odds.compare([1.0, 1.0, 1.0, 1.0], [0.9, 0.8, 0.9, 0.8])
        self.assertAlmostEqual(gap, -0.15)
        self.assertAlmostEqual(high - gap, 1.96 * (0.01 / 3) ** 0.5 / 2)
        self.assertAlmostEqual(gap - low, high - gap)


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB, numpy and psycopg")
class ReportTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_sources_test":
            raise RuntimeError("dedicated local sources DB required")
        cls.db = fresh(DSN)
        x = cls.db.execute
        x("INSERT INTO core.countries(code) VALUES ('FRA')")
        x("INSERT INTO core.seasons(id, label) VALUES (2026, '2026/2027') ON CONFLICT DO NOTHING")
        x("INSERT INTO core.competitions(id, name, country_code, kind) VALUES (30, 'Ligue 1', 'FRA', 'league'), (31, 'Ligue 2', 'FRA', 'league')")
        x("""INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label)
             VALUES (30, 30, 2026, '2026/2027'), (31, 31, 2026, '2026/2027')""")
        x("INSERT INTO core.teams(id, name, country_code) SELECT n, 'Club ' || n, 'FRA' FROM generate_series(1, 5) n")
        x("SELECT core.ensure_season_partitions(2026)")
        for i, m in enumerate([*ReplayTest.season, match(18, 4, 5, league=2)], 700):
            x("""INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, kickoff_at, match_date,
                                          home_score, away_score)
                 VALUES (%s, %s, 2026, 'pitchapi', 'finished', %s, %s, %s, %s, %s, %s)""",
              (i, 29 + m.league, m.home, m.away, m.kickoff, m.kickoff.date(), m.home_score, m.away_score))
            x("""INSERT INTO agg.match_forecast_log(match_id, season_id, home_win, draw, away_win, home_goals, away_goals, rho, home_elo, away_elo,
                                                    home_form, away_form, model_version, kickoff_at, first_computed_at, computed_at)
                 VALUES (%s, 2026, %s, %s, %s, %s, %s, %s, 1500, 1500, 0, 0, 'controlled', %s, %s, %s)""",
              (i, *m.chances, m.home_goals, m.away_goals, m.rho, m.kickoff, m.computed_at, m.computed_at))
            if m.price_home:
                x("""INSERT INTO core.market_odds(match_id, season_id, kickoff_at, home, draw, away, bookmakers, goals_line, goals_over, goals_under,
                                                  goals_bookmakers, fetched_at) VALUES (%s, 2026, %s, %s, %s, %s, 9, %s, %s, %s, 5, %s)""",
                  (i, m.kickoff, *m[-6:], m.kickoff - timedelta(days=1)))

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")
        cls.db.close()

    def report(self, now):
        """As the calculator, which may write nothing during it."""
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_calc")
            self.db.execute("SET LOCAL transaction_read_only = on")
            return past_odds.report(self.db, now)

    def test_the_report_is_the_replay_of_the_base(self):
        head, result, goals, verdict = self.report(FIRST + timedelta(days=30))
        self.assertEqual(head, "past odds: priced=5 with_goals=5 scored=2")  # Ligue 2, without a price, is not in it
        published, corrected, _, _ = zip(*past_odds.replay(ReplayTest.season))
        self.assertTrue(result.startswith(f"past odds: result forecast={sum(published) / 2:.4f} corrected={sum(corrected) / 2:.4f} gap="), result)
        self.assertTrue(goals.startswith("past odds: over 2.5 forecast="))
        self.assertEqual(verdict, "past odds: verdict=waiting until 2027-07-01")
        self.assertIn(self.report(past_odds.END)[-1], ("past odds: verdict=better", "past odds: verdict=not proven"))

    def test_the_command_prints_it_and_starts_no_worker(self):
        out = io.StringIO()
        with patch.dict(os.environ, {"V2_CALC_DATABASE_URL": DSN}), contextlib.redirect_stdout(out), \
                patch.object(worker, "_now", lambda: FIRST), patch.object(worker, "Worker", side_effect=AssertionError):
            self.assertEqual(worker.main(["--past-odds"]), 0)
        self.assertEqual(out.getvalue().splitlines(), self.report(FIRST))

    def test_the_base_refuses_a_price_that_knows_the_score(self):
        for change in ("fetched_at = kickoff_at", "home = 1", "goals_line = NULL", "goals_bookmakers = 0"):
            with self.assertRaises(psycopg.errors.CheckViolation):
                self.db.execute(f"UPDATE core.market_odds SET {change} WHERE match_id = 700")


if __name__ == "__main__":
    unittest.main()
