"""What a night's forecasts are fitted on and start from (FAILURE_MODES.md §97 and §98).
§97: the coefficients come from the leagues, and a club known by a cup alone enters at that cup's level; a national
cup's amateurs entered the Elo at a professional club's level, and their cups' matches flattened the two slopes every
forecast is drawn with. §98: every projection of clubs starts from the points the official table gives and from a part
of each club's form."""
import ast
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from math import exp
import os
from pathlib import Path
import random
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tools"))

import evaluate_forecast
from vega import forecast, inplay, power, signing
from vega.panna import catalog, reconcile

try:
    import psycopg
except ImportError:
    psycopg = None
else:
    from template_base import fresh

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
LEAGUE, OTHER, CUP, WAFU, NATIONS, TROPHY = 1, 2, 70, 71, 72, 73
FIELD = (power.FIELD_CLUBS, CUP)


def row(i, home, away, competition=LEAGUE, score=(1, 0), *, key=None, international=False, season=2026):
    """One of power.ELO_MATCHES' rows."""
    return (i, season, None, home, away, *score, False, date(2026, 8, 1) + timedelta(days=i), competition, key is not None, international, key,
            competition not in (LEAGUE, OTHER), None)


class GroupTest(unittest.TestCase):
    """97-a: which clubs have no league, and the level they enter at."""

    names = dict.fromkeys(("P1", "P2", "A1", "A2", "A3", "F1", "W1", "K1"), "a club")

    def groups(self, rows, countries=None):
        return power.complementary_leagues(rows, power.home_leagues(rows, countries or {}), self.names)

    def test_a_club_nothing_places_enters_with_the_first_competition_it_plays(self):
        rows = [row(1, "P1", "P2"), row(2, "A1", "P1", CUP), row(3, "A2", "A1", CUP), row(4, "F1", "P2", CUP), row(5, "W1", "P1", WAFU, international=True),
                row(6, "A2", "W1", WAFU), row(7, "K1", "P1", CUP, key="open-cups:france-cup:2026/2027"), row(8, "N1", "N2", NATIONS, international=True)]
        found = self.groups(rows, {"F1": "FRA"})
        self.assertEqual((found["P1"], found["P2"]), (LEAGUE, LEAGUE))
        self.assertEqual((found["A1"], found["A2"]), (FIELD, FIELD))  # the first one it plays, not the last
        self.assertEqual(found["W1"], (power.FIELD_CLUBS, WAFU))
        # What placed a club already still does: its country, the country its cup's key names.
        self.assertEqual((found["F1"], found["K1"]), ((power.COUNTRY_LEAGUE, "FRA"), (power.CUP_CLUBS, "FRA")))
        self.assertNotIn("N1", found)  # a national team is no club

    def test_a_later_league_does_not_leave_a_club_in_the_field(self):
        rows = [row(1, "A1", "P1", CUP), row(2, "P1", "P2"), row(3, "A1", "P2", season=2027)]
        self.assertEqual(self.groups(rows)["A1"], LEAGUE)

    def played(self):
        """Two leagues that meet twenty times, and ten amateurs who lose to the first one's clubs."""
        rows = [row(i, f"P{i % 8}", f"P{(i + 1 + i // 8) % 8}") for i in range(56) if (1 + i // 8) % 8]
        rows += [row(100 + i, f"Q{i % 8}", f"Q{(i + 1 + i // 8) % 8}", OTHER) for i in range(56) if (1 + i // 8) % 8]
        rows += [row(200 + i, f"P{i % 8}", f"Q{(i * 3) % 8}", WAFU, (i % 3, 1)) for i in range(20)]
        return rows, [row(300 + i, f"A{i % 10}", f"P{i % 8}", CUP, (0, 3)) for i in range(40)]

    def levels(self, rows):
        leagues = {t: LEAGUE if t[0] == "P" else OTHER if t[0] == "Q" else FIELD for m in rows for t in m[3:5]}
        return power.every_level(rows, leagues, countries={LEAGUE: "ENG", OTHER: "GER"})

    def test_the_field_s_level_is_what_its_matches_say_and_moves_no_league(self):
        rows, cup = self.played()
        alone, with_cup = self.levels(rows), self.levels(rows + cup)
        self.assertEqual(alone[0], {k: v for k, v in with_cup[0].items() if k != FIELD})  # not by a hair
        self.assertEqual((alone[1], alone[2]), (with_cup[1], with_cup[2]))
        self.assertLess(with_cup[0][FIELD], with_cup[0][LEAGUE] - 250)
        # The level found is the one that makes those results the least surprising: from it, neither side is due more.
        won = self.levels(rows + [row(300 + i, f"A{i % 10}", f"P{i % 8}", CUP, (0, 3) if i % 2 else (3, 0)) for i in range(40)])[0]
        self.assertLess(abs(won[FIELD] + power.ELO_HOME - won[LEAGUE]), 40)

    def test_a_field_that_wins_or_loses_everything_settles(self):
        rows, _ = self.played()
        for score, side in (((0, 9), -1), ((9, 0), 1)):
            levels = self.levels(rows + [row(300 + i, f"A{i % 10}", f"P{i % 8}", CUP, score) for i in range(400)])[0]
            self.assertTrue(200 < side * (levels[FIELD] - levels[LEAGUE]) < 1500, levels)
        # Forty clubs who beat a league 600 points above the start: unbounded, the steps went from 7 000 back to 1 500 for ever.
        found = power.field_levels([row(i, f"A{i}", f"P{i}", CUP) for i in range(40)], {f"{s}{i}": g for i in range(40) for s, g in (("A", FIELD), ("P", LEAGUE))},
                                   {LEAGUE: 2100.0})[FIELD]
        self.assertTrue(2100 < found < 2700, found)

    def test_a_field_nothing_links_stays_at_the_start(self):
        rows, _ = self.played()
        self.assertAlmostEqual(self.levels(rows + [row(300, "A1", "A2", CUP)])[0][FIELD], power.ELO_INITIAL)
        self.assertEqual(power.field_levels(rows, {t: LEAGUE for m in rows for t in m[3:5]}, {LEAGUE: 1500.0}), {})


class Rows:
    def __init__(self, rows=(), copies=None):
        self.rows, self.copies = list(rows), copies

    def fetchall(self):
        return list(self.rows)

    def fetchone(self):
        return self.rows[0] if self.rows else None

    @contextmanager
    def copy(self, sql):
        written = self.copies.setdefault(" ".join(sql.split()), [])
        yield type("Copy", (), {"write_row": staticmethod(written.append)})


class Base:
    """A connection that answers what `reads` holds ({a piece of a statement: its rows}) and keeps what is written."""

    def __init__(self, reads):
        self.reads, self.statements, self.copies = reads, [], {}

    @contextmanager
    def transaction(self):
        yield

    def cursor(self):
        return Rows(copies=self.copies)

    def execute(self, sql, params=None):
        text = " ".join(sql.split())
        self.statements.append((text, params))
        return Rows(next((rows for piece, rows in self.reads.items() if piece in text), ()))


COMPETITIONS = {"FROM core.competitions": [
    (LEAGUE, "Ligue 1", "league", False, "FRA"), (OTHER, "Serie A", None, False, "ITA"), (CUP, "Coupe de France", None, False, "FRA"),
    (WAFU, "WAFU Zone A", "cup", False, None), (NATIONS, "Champions League", "league", True, None), (TROPHY, "FA Trophy", None, False, "ENG")]}


class FitTest(unittest.TestCase):
    """97-b: the four coefficients, their rho and the form's two weights are the leagues'."""

    now = datetime(2026, 12, 8, 12, tzinfo=timezone.utc)

    def observed(self):
        """forecast.FITTED's rows: a league where the stronger club wins, a cup where it does not."""
        rng, out = random.Random(95), []
        for i in range(600):
            home, away = rng.sample(range(1, 9), 2)
            gap = (power.ELO_HOME + 40 * (away - home)) / 400
            goals = [sum(rng.random() < rate / 20 for _ in range(20)) for rate in (exp(.25 + .9 * gap), exp(.3 - .9 * gap))]
            out.append((1500.0 - 40 * home, 1500.0 - 40 * away, False, *goals, home, away, goals[0] + .2, goals[1] + .1, LEAGUE, date(2026, 8, 1) + timedelta(days=i // 6)))
            if i % 2:
                out.append((1500.0 - 40 * home, 1500.0, False, 2, 1, home, 100 + i % 7, 1.8, 1.2, CUP, date(2026, 8, 1) + timedelta(days=i // 6)))
        return out

    def refresh(self, observed, last=(), season=(), **reads):
        season = season or [(900, 5, 1, 8, False, "not_started", None, None, True, True, self.now + timedelta(days=2), False, LEAGUE, False)]
        base = Base({"FROM core.matches m JOIN agg.team_elo eh": observed, "WHERE m.season_id = %s AND m.home_team_id": season, "SELECT now()": [(self.now,)],
                     "FROM agg.team_power": [(n, 1500.0 - 40 * n) for n in range(1, 9)], "SELECT home_slope": last, "INSERT INTO agg.forecast_models": [(7,)],
                     **COMPETITIONS, **reads})
        with patch("vega.sources.identity.pairs", return_value=([],)), patch("vega.rounds.open_league_matches", return_value=frozenset()):
            forecast.refresh(base, 2026)
        (model,) = [p for s, p in base.statements if "INSERT INTO agg.forecast_models" in s]
        (written,) = [rows for sql, rows in base.copies.items() if "_mf_stage" in sql]
        return model, written, base.statements

    def test_the_cups_change_no_coefficient(self):
        observed = self.observed()
        league = [r for r in observed if r[9] == LEAGUE]
        fitted = forecast.fit([r[:5] for r in league])
        model = self.refresh(observed)[0]
        self.assertEqual(model[1:7], (len(league), *fitted["home"], *fitted["away"], fitted["rho"]))
        self.assertGreater(fitted["home"][1] - forecast.fit([r[:5] for r in observed])["home"][1], .1)  # they would have
        # The form's weights read the leagues' matches too, each club's form its last matches, the cup's included.
        before, _ = forecast.with_forms([r[5:7] + r[3:5] + r[7:9] for r in observed])
        cases = [(forecast.delta(*r[:3]), h[0] - a[0], h[1] - a[1], r[3], r[4]) for r, (h, a) in zip(observed, before) if h and a and r[9] == LEAGUE]
        self.assertEqual(model[9:], (*forecast.fit_form(cases, fitted), len(cases)))

    def test_the_attack_and_defence_ratings_still_read_every_match(self):
        with patch.object(forecast, "fit_attack_defense", wraps=forecast.fit_attack_defense) as rated:
            self.refresh(self.observed())
        self.assertEqual({r[0] for r in rated.call_args.args[0]}, {LEAGUE, CUP})

    def test_a_base_whose_cups_alone_are_many_forecasts_nothing(self):
        cup = [r for r in self.observed() if r[9] == CUP]
        base = Base({"FROM core.matches m JOIN agg.team_elo eh": cup, "SELECT now()": [(self.now,)], **COMPETITIONS})
        with patch.object(forecast, "MIN_FIT", 100), patch("vega.sources.identity.pairs", return_value=([],)), \
                patch("vega.rounds.open_league_matches", return_value=frozenset()):
            self.assertEqual(forecast.refresh(base, 2026), (0, 0))

    def test_what_was_fitted_on_the_old_slopes_is_due_again(self):
        # 97-c: the line-up's worth waits for a base a quarter larger, the in-play factors for a tenth more matches, the
        # players' chance at another club for thirty days.
        due = lambda last: [s for s, _ in self.refresh(self.observed(), last)[2] if s.startswith("UPDATE agg.")]
        _, _, _, _, home, _, away, *_ = (None, *self.refresh(self.observed())[0])
        self.assertEqual(due([]), [])  # the first model of a base
        self.assertEqual(due([(home * 1.05, away * .95)]), [])
        for last in ((home / 1.3, away), (home, away * 1.3)):
            self.assertEqual(due([last]), ["UPDATE agg.lineup_models SET rated = 1", "UPDATE agg.inplay_models SET state_matches = NULL",
                                           "UPDATE agg.signing_models SET as_of = 'epoch'"])

    def test_every_projection_of_clubs_starts_from_the_form_and_the_official_points(self):
        # 98e: a league (5) and a cup's league phase (6), four clubs each side still to meet, club 1 with a sanction of its league.
        kickoff = self.now + timedelta(days=40)
        game = lambda i, edition, home, away: (i, edition, home, away, False, "not_started", None, None, True, True, kickoff, False, LEAGUE, False)
        season = [game(900 + 10 * e + h, e, h, h + 4) for e in (5, 6) for h in range(1, 5)]
        seen = {}
        nothing = lambda name, out: lambda *a, **k: seen.__setitem__(name, (a, k)) or out
        observed = self.observed()
        with patch.object(forecast, "simulate", nothing("league", {})), patch.object(forecast, "simulate_cup", nothing("phase", {})), \
                patch.object(forecast, "knockout_projections", nothing("cups", {})), patch.object(forecast, "nations_projections", nothing("nations", {})):
            _, written, _ = self.refresh(observed, season=season, **{"FROM core.standings_official o": [(5, 1, 3)], "p.provider_key = ANY": [(6, "l_0bfbkO")]})
        _, present = forecast.with_forms([r[5:7] + r[3:5] + r[7:9] for r in observed])
        fitted = forecast.fit([r[:5] for r in observed if r[9] == LEAGUE])
        before, _ = forecast.with_forms([r[5:7] + r[3:5] + r[7:9] for r in observed])
        cases = [(forecast.delta(*r[:3]), h[0] - a[0], h[1] - a[1], r[3], r[4]) for r, (h, a) in zip(observed, before) if h and a and r[9] == LEAGUE]
        lean = {t: .45 * forecast.form_shift(forecast.fit_form(cases, fitted), form) for t, form in present.items()}
        self.assertTrue(all(lean[t] for t in range(1, 9)))
        for name, taken in (("league", {1: 3}), ("phase", {})):
            args, options = seen[name]
            self.assertEqual({t: entry[0] for t, entry in args[0].items()}, {t: -taken.get(t, 0) for t in range(1, 9)}, name)
            self.assertEqual(options["lean"], lean, name)
        plain = {n: 1500.0 - 40 * n for n in range(1, 9)}
        self.assertEqual(seen["league"][0][3], plain)  # the strengths themselves: the hybrid's scales are read at them
        self.assertEqual(seen["cups"][0][2], {t: elo + lean[t] for t, elo in plain.items()})
        self.assertEqual(seen["nations"][0][2], plain)
        # The forecasts of the same matches, forty days ahead, read the same part of the form.
        self.assertEqual({row[0] % 10: row[11:13] for row in written}, {h: (lean[h], lean[h + 4]) for h in range(1, 5)})

    def test_a_cup_match_between_two_leagues_leans_on_the_elo(self):
        # 99: clubs 1 to 4 are of a league, 5 to 8 of another, 100 and 101 of none; what each match is published with.
        rng, observed = random.Random(97), []
        for i in range(600):
            home, away = rng.sample(range(1, 5) if i % 2 else range(5, 9), 2)
            gap = (power.ELO_HOME + 40 * (away - home)) / 400
            goals = [sum(rng.random() < rate / 20 for _ in range(20)) for rate in (exp(.25 + .9 * gap), exp(.3 - .9 * gap))]
            observed.append((1500.0 - 40 * home, 1500.0 - 40 * away, False, *goals, home, away, goals[0] + .2, goals[1] + .1, LEAGUE if i % 2 else OTHER, date(2026, 8, 1) + timedelta(days=i // 6)))
        observed += [(1500.0 - 40 * (1 + i % 8), 1200.0, False, 3, 0, 1 + i % 8, 100 + i % 2, 2.4, .4, CUP, date(2026, 11, 20)) for i in range(16)]
        own = forecast.own_leagues(observed, {CUP, WAFU, NATIONS})
        self.assertEqual({t: own.get(t) for t in (*range(1, 9), 100, 101)}, {**dict.fromkeys(range(1, 5), LEAGUE), **dict.fromkeys(range(5, 9), OTHER), 100: None, 101: None})
        # The last four are of editions with a cup key (99g): a cup whose name no one knows for one, then a league of open-matchday's.
        pairs = [(1, 5, NATIONS, .25), (5, 1, CUP, .25), (1, 2, CUP, .5), (1, 100, CUP, .25), (100, 101, CUP, .5), (1, 5, LEAGUE, .5), (5, 6, OTHER, .5),
                 (1, 5, TROPHY, .25), (100, 1, TROPHY, .25), (1, 2, TROPHY, .5), (1, 5, LEAGUE, .5)]
        keyed = len(pairs) - 4
        season = [(900 + k, 5 if k < keyed else 7 if c == TROPHY else 8, h, a, False, "not_started", None, None, True, k >= keyed and c == LEAGUE,
                   self.now + timedelta(days=40), k >= keyed, c, False) for k, (h, a, c, _) in enumerate(pairs)]
        elo = {**{n: 1500.0 - 40 * n for n in range(1, 9)}, 100: 1200.0, 101: 1180.0}
        phase = []
        with patch.object(forecast, "simulate_cup", lambda *a, **k: phase.append(k) or {}), patch.object(forecast, "fit_attack_defense", wraps=forecast.fit_attack_defense) as rated, \
                patch.object(forecast, "match_terms", wraps=forecast.match_terms) as terms:
            _, written, _ = self.refresh(observed, season=season + [(990 + h, 6, h, h + 4, False, "not_started", None, None, True, True, self.now + timedelta(days=40), False, NATIONS, False) for h in range(1, 5)],
                                         **{"FROM agg.team_power": list(elo.items()), "p.provider_key = ANY": [(6, "l_0bfbkO")]})
        ratings = forecast.fit_attack_defense(*rated.call_args.args, **rated.call_args.kwargs)
        self.assertEqual([c.kwargs["weight"] for c in terms.call_args_list][:len(pairs)], [w for *_, w in pairs])
        model = forecast.fit([r[:5] for r in observed if r[9] != CUP])
        stored = {r[0]: r[14:17] for r in written}
        for k, (h, a, competition, weight) in enumerate(pairs):
            with self.subTest(home=h, away=a, competition=competition):
                expected = forecast.match_terms(model, ratings, competition, h, a, elo[h], elo[a], weight=weight)
                for got, wanted in zip(stored[900 + k], expected):
                    self.assertAlmostEqual(got, wanted, places=9)
        self.assertEqual(phase[0]["own"], own)  # the same leagues in a cup's league phase

    def test_a_national_team_keeps_its_own_uncertainty(self):
        rows = [(9, "nations-results:nations-league:2026", "D1", h, a, "not_started", None, None, date(2026, 11, 20)) for h in range(1, 5) for a in range(1, 5) if h != a]
        cup = [(8, "openligadb:germany-cup:2026", h, h + 4, "not_started", None, None, None, None, date(2026, 12, 5)) for h in range(1, 5)]
        strengths, model, today = dict.fromkeys(range(1, 9), 1500.0), {"home": (.25, .9), "away": (.3, .9), "rho": -.05}, date(2026, 11, 1)
        share = ((date(2027, 6, 30) - today).days / 365) ** .5
        with patch.object(forecast, "simulate_nations", return_value={t: {} for t in range(1, 5)}) as nations, \
                patch.object(forecast, "simulate_knockout", return_value={}) as clubs:
            forecast.nations_projections(rows, model, strengths, today, simulations=5)
            forecast.knockout_projections(cup, model, strengths, today, simulations=5)
        self.assertAlmostEqual(nations.call_args.kwargs["reach"], 90 * share)
        self.assertAlmostEqual(clubs.call_args.kwargs["reach"], 45 * share)

    def test_the_backtest_fits_what_the_night_fits(self):
        rows = [{"match": str(i), "date": r[10].isoformat(), "competition": str(r[9]), "home": str(r[5]), "away": str(r[6]), "elo_home": r[0], "elo_away": r[1],
                 "neutral": r[2], "home_goals": r[3], "away_goals": r[4], "home_xg": r[7], "away_xg": r[8], "cup": r[9] == CUP} for i, r in enumerate(self.observed())]
        cutoff = "2026-11-05"
        before = [r for r in rows if r["date"] < cutoff and not r["cup"]]
        found = evaluate_forecast.backtest(rows, cutoff)
        fitted = forecast.fit([(r["elo_home"], r["elo_away"], r["neutral"], r["home_goals"], r["away_goals"]) for r in before])
        self.assertEqual((found["provenance"]["fit"]["matches"], found["provenance"]["fit"]["home"]), (len(before), list(fitted["home"])))
        self.assertLess(found["provenance"]["fit"]["form_matches"], len(before) + 1)
        self.assertIn(str(CUP), {m["competition"] for m in found["matches"]})  # a cup's match is still judged
        with self.assertRaisesRegex(evaluate_forecast.Rejected, "partition"):
            evaluate_forecast.backtest([r for r in rows if r["cup"]] * 3, cutoff)

    def test_the_in_play_model_reads_the_leagues_too(self):
        matches = [(i, 1550.0, 1500.0, False, 0, 0, 1, LEAGUE if i % 3 else CUP) for i in range(300)]
        base = Base({"FROM agg.forecast_models": [(.25, .9, .3, .9, -.05)], "FROM core.matches m": matches, **COMPETITIONS})
        with patch.object(inplay, "fit", return_value=None) as fitted:
            inplay.refresh(base)
        self.assertEqual(len(fitted.call_args.args[0]), 200)


class NameTest(unittest.TestCase):
    """97-d: the cups PannaData's codes hid."""

    def test_a_cup_is_a_cup_whatever_its_language(self):
        for code in ("Taca_da_Liga", "Magyar_Kupa", "OFC_Champions_League", "Gulf_Champions_League", "Coupe_du_Congo", "Unknown_Test_Cup"):
            self.assertEqual(catalog.competition_meta(code)[2], "cup", code)
        for code in ("Superligaen_Test", "Cupertino_League", "Premier_League_2"):
            if code not in catalog.COMPETITIONS and "cup" not in code.lower():
                self.assertEqual(catalog.competition_meta(code)[2], "league", code)

    def test_the_catalogue_still_imports_where_the_shot_tool_ships_it(self):
        # tools/modal_shot_trajectory.py copies the files it lists, and nothing else, to another machine.
        tree = ast.parse((ROOT / "tools/modal_shot_trajectory.py").read_text())
        (shipped,) = [ast.literal_eval(n.value) for n in tree.body if isinstance(n, ast.Assign) and n.targets[0].id == "_LOCAL_MODULES"]
        with tempfile.TemporaryDirectory() as there:
            for source, target in (("vega/__init__.py", "/root/vega/__init__.py"), *shipped):
                copy = Path(there) / target.removeprefix("/root/")
                copy.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(ROOT / source, copy)
            ran = subprocess.run([sys.executable, "-c", "import vega.panna.catalog as c; print(c.__file__)"], cwd=there, capture_output=True, text=True,
                                 env={"PYTHONPATH": there, "PATH": os.environ.get("PATH", "")})
        self.assertEqual((ran.returncode, ran.stdout.startswith(there)), (0, True), ran.stderr)

    def test_the_cups_of_a_base(self):
        self.assertEqual(power.cup_competitions(Base(COMPETITIONS)), {CUP, WAFU, NATIONS})


@unittest.skipUnless(DSN and psycopg, "requires disposable local sources DB and psycopg")
class NightTest(unittest.TestCase):
    """The nightly pass on a base: two leagues, the European cup that links them, a national cup and its amateurs."""

    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_sources_test":
            raise RuntimeError("dedicated local sources DB required")
        cls.db = fresh(DSN)
        x = cls.db.execute
        x("INSERT INTO core.countries(code) VALUES ('FRA'), ('ITA')")
        x("INSERT INTO core.seasons(id, label) VALUES (2026, '2026/2027') ON CONFLICT DO NOTHING")
        x("""INSERT INTO core.competitions(id, name, country_code, kind, is_international)
             VALUES (1, 'Ligue 1', 'FRA', NULL, false), (2, 'Serie A', 'ITA', NULL, false), (70, 'Magyar Kupa', NULL, 'league', false),
                    (71, 'Champions League', NULL, NULL, true), (80, 'Taca da Liga', NULL, 'league', false), (81, 'Coupe de France', 'FRA', 'cup', false)""")
        x("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label) SELECT id, id, 2026, '2026/2027' FROM core.competitions")
        x("INSERT INTO core.teams(id, name, country_code) SELECT n, 'Club ' || n, CASE WHEN n <= 8 THEN 'FRA' WHEN n <= 16 THEN 'ITA' END FROM generate_series(1, 40) n")
        x("SELECT core.ensure_season_partitions(2026)")
        rng, cls.played = random.Random(95), {}
        strength = lambda n: 1700 - 30 * n if n <= 8 else 1600 - 30 * (n - 8) if n <= 16 else 1000
        at, i = datetime(2026, 8, 1, 15, tzinfo=timezone.utc), 0

        def play(competition, home, away, status="finished"):
            nonlocal i
            i += 1
            gap = (power.ELO_HOME + strength(home) - strength(away)) / 400
            goals = [sum(rng.random() < rate / 30 for _ in range(30)) for rate in (exp(.25 + .9 * gap), exp(.3 - .9 * gap))]
            when = at + timedelta(hours=6 * i) if status == "finished" else datetime.now(timezone.utc) + timedelta(days=3)
            x("""INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id, kickoff_at, match_date, home_score, away_score)
                 VALUES (%s, %s, 2026, 'pitchapi', %s, %s, %s, %s, %s, %s, %s)""",
              (i, competition, status, home, away, when, when.date(), *(goals if status == "finished" else (None, None))))
            cls.played[competition] = cls.played.get(competition, 0) + (status == "finished")

        for _ in range(2):
            for first in (1, 9):
                for home in range(first, first + 8):
                    for away in range(first, first + 8):
                        if home != away:
                            play(1 if first == 1 else 2, home, away)
            for k in range(24):
                play(71, 1 + k % 8, 9 + (k * 3) % 8)
                play(70, 17 + k, 1 + (k * 5) % 16)
        play(1, 1, 8, "not_started")
        play(70, 40, 1, "not_started")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")
        cls.db.close()

    def test_a_new_base_holds_one_dutch_cup_and_one_portuguese_cup(self):
        # 97m: open-matchday writes both first, with their country and no kind; PannaData's codes are now read as cups.
        x = self.db.execute
        with self.db.transaction(force_rollback=True):
            x("INSERT INTO core.countries(code) VALUES ('NED'), ('POR')")
            x("INSERT INTO core.competitions(id, name, country_code) VALUES (90, 'KNVB Beker', 'NED'), (91, 'Taça de Portugal', 'POR')")
            x("SELECT setval(pg_get_serial_sequence('core.competitions', 'id'), 1000)")
            before = x("SELECT count(*) FROM core.competitions").fetchone()
            linked = reconcile.reconcile_competitions(self.db, {"KNVB_Beker", "Taca_de_Portugal"}, {"NED", "POR"})
            self.assertEqual((linked, x("SELECT count(*) FROM core.competitions").fetchone()), ({"KNVB_Beker": 90, "Taca_de_Portugal": 91}, before))

    def night(self):
        """The Elo then the forecasts, as the calculator."""
        with patch.object(forecast, "MIN_FIT", 100), patch.object(forecast, "SIMULATIONS", 50):
            self.db.execute("SET ROLE vega_calc")
            try:
                power.refresh_elo(self.db)
                self.assertEqual(forecast.refresh(self.db, 2026)[0], 2)
            finally:
                self.db.execute("RESET ROLE")

    def test_the_night_before_and_after_the_four_cups_are_named(self):
        one = lambda sql: self.db.execute(sql).fetchone()
        all_ = lambda sql: self.db.execute(sql).fetchall()
        starts = """SELECT DISTINCT ON (team_id) team_id, elo_before FROM agg.team_elo WHERE team_id > 16 ORDER BY team_id, kickoff_at, match_id"""
        # A cup called a league: its amateurs are a division, ranked with the others.
        self.night()
        self.assertEqual({c for (c,) in all_("SELECT competition_id FROM agg.league_levels")}, {1, 2, 70})
        # 274 names it, and touches nothing else.
        others = "SELECT id, kind::text, updated_at FROM core.competitions WHERE id NOT IN (70, 80) ORDER BY id"
        before = all_(others)
        migration = (ROOT / "sql/274_cups_named_leagues.sql").read_text()
        with self.db.transaction():
            self.db.execute(migration)
        self.assertEqual(all_("SELECT id, kind::text FROM core.competitions WHERE id IN (70, 80) ORDER BY id"), [(70, "cup"), (80, "cup")])
        self.assertEqual(all_(others), before)
        stamps = all_("SELECT xmin::text FROM core.competitions ORDER BY id")
        with self.db.transaction():
            self.db.execute(migration)
        self.assertEqual(all_("SELECT xmin::text FROM core.competitions ORDER BY id"), stamps)  # again: nothing to write
        self.db.execute("""INSERT INTO agg.lineup_models(version, matches, rated, elo_per_unit, elo_per_unit_error) VALUES ('any', 900, 900, 45, 3)""")
        self.db.execute("""INSERT INTO agg.inplay_models(version, matches, goals, red_matches, q1, q2, q3, q4, q5, q6, after_90, down, up, ahead, behind, state_matches)
                           VALUES ('any', 900, 900, 9, .1, .1, .1, .2, .2, .2, .1, .7, 1.2, 1, 1, 900)""")
        self.db.execute("INSERT INTO agg.signing_models(version, as_of, arrivals, priced, payload) VALUES (%s, current_date, 9000, 900, '{}')", (signing.MODEL_VERSION,))
        self.assertIsNone(signing.refresh(self.db, date.today()))  # fitted today: due in thirty days
        self.db.execute("UPDATE agg.forecast_models SET home_slope = home_slope * .7")
        self.night()
        # The two leagues alone fit the coefficients and are ranked; their links are the European cup's matches.
        self.assertEqual(one("SELECT matches FROM agg.forecast_models ORDER BY id DESC LIMIT 1")[0], self.played[1] + self.played[2])
        self.assertEqual(all_("SELECT competition_id, links FROM agg.league_levels ORDER BY 1"), [(1, self.played[71]), (2, self.played[71])])
        entered = {round(elo, 3) for _, elo in all_(starts)}
        self.assertEqual(len(entered), 1)  # one level for the clubs of one cup, far below the two leagues'
        self.assertLess(entered.pop(), min(level for (level,) in all_("SELECT entry_level FROM agg.league_levels")) - 200)
        self.assertEqual({(r["competition"], r["cup"]) for r in evaluate_forecast.observed_rows(self.db)},
                         {("Ligue 1", False), ("Serie A", False), ("Magyar Kupa", True), ("Champions League", True)})
        # The slope moved by more than a tenth: what was fitted on the old one is due.
        self.assertEqual((one("SELECT rated FROM agg.lineup_models"), one("SELECT state_matches FROM agg.inplay_models")), ((1,), (None,)))
        self.assertIsNotNone(signing.refresh(self.db, date.today()))
        # The same night again changes no strength (the levels settle to a thousandth of a point).
        strengths = dict(all_("SELECT team_id, elo FROM agg.team_power"))
        self.night()
        again = dict(all_("SELECT team_id, elo FROM agg.team_power"))
        self.assertEqual(set(again), set(strengths))
        self.assertLess(max(abs(again[t] - strengths[t]) for t in again), .01)


if __name__ == "__main__":
    unittest.main()
