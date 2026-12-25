"""Failing-first tests for GH #440 / VI-226 (Case 2 — Multi-Phase & Split League Standings):
- FM-PH-1: Veikkausliiga real widget fixture (regular + Title Play-offs + Relegation Play-offs via promo_name)
- FM-PH-2: Besta deild & 3-way split normalization + reset/halved split support
- FM-PH-3: Primera A Colombia chronological Apertura/Clausura + named Group 1 / Group 2 verification
- FM-PH-4: Mid-season transition from single-phase (stage IS NULL) to multi-phase (regular + playoffs)
- FM-PH-5: Unprovable / corrupted unnamed duplicate tables still refused with DUPLICATE_GROUP
- FM-PH-6: Rank-conflict withholding (159, 43b..43h) preserved & enforced per (stage, group_name)
- FM-PH-7: Multi-phase SportScore authority preserved against flat agg.standings
- FM-PH-8: Single-phase /api/standings byte-for-byte compatible (no stage key); multi-phase orders active phase first
- FM-PH-9: Argentina repeats Group 1 and Group 2. Require two complete phases and the annual table,
  all corroborated by the edition. Ignore payload order and knockout results. A wrong total, an ambiguous
  phase, a missing team or an incorrect local score must leave the accepted rows untouched.
- FM-PH-10: Separate the two Estudiantes and the two Gimnasia clubs using the exact reviewed
  provider key. Do not assign a remaining club by elimination.
- FM-PH-11: An exact replay at the same observation time must preserve every row version.
  A later confirmed observation must still renew freshness.
- FM-PH-12: A historical alias shared between two clubs may block the generic resolver.
  Reviewed names bound to current keys can support a table only with the full fixture proof.
  Leave aliases alone. Missing ownership, a colliding label or a changed score must still block
  that path. A changed canonical name must not: see FM-PH-14 and FM-PH-16.
- FM-PH-13: PitchAPI registers two clubs with no fixture beside the 30 that play. They must not
  block the reviewed roster or its first publication. One fixture of any status, even canceled,
  makes such a club a participant and must still block it.
- FM-PH-14: The next Argentine season keeps 28 clubs and promotes two. Nobody edits the code. The kept clubs
  link by their PitchAPI key, even after a rename. The promoted clubs link by their own names. A name that
  designates no club refuses the table and is reported. A reviewed name never goes to another club.
- FM-PH-15: The groups must follow the season, not only its end: one table per group during the Apertura, an
  empty Clausura between the halves, two partial halves, knockout matches in between. A table behind Agonetic's
  results is dated by its own matches. A table ahead of them waits.
- FM-PH-16: A key that PitchAPI gives to another club must fail on the results, not on the name.
- FM-PH-17: Two clubs exchanged between the groups keep correct rows. The fixtures must expose them. Too few
  matches to tell the groups apart must wait.
- FM-PH-18: The UEFA league phases return every season with 36 clubs and 8 or 6 fixtures each. Admit any
  edition whose own schedule shows that format. Refuse any other count, whatever the season.
- FM-PH-19: Liga MX repeats its regular table with the play-off matches added (SportScore, 23 December 2026). That
  second table ranks nothing. Keep the regular one, unnamed as before, in either order, before and after Clausura
  adds its own table. The accepted rows must not change.
- FM-PH-20: Leave out a table only when every difference is a play-off match. Keep refusing both when a club outside
  the play-off places gains a match, a result has no opponent's result, the points do not follow, a count goes
  down, the regular season is not a complete round robin, a club differs, a count is missing, no place is
  marked as a play-off place, or the two tables are the same.
Written strictly BEFORE implementation per AGENTS.md testing discipline.
"""

from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import unittest
from unittest.mock import patch
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "tests"))

from prerequisites import required
from vega import sources
from vega.sources import SourceError, sportscore

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_SOURCES_TEST_DSN")
FIXTURES = ROOT / "tests" / "fixtures" / "sportscore"
LIGA_MX_WIDGET = json.loads((FIXTURES / "liga-mx-widget-2026-12-23.json").read_text(encoding="utf-8"))["answer"]
VEIKKAUS_WIDGET = json.loads((FIXTURES / "veikkausliiga-widget-2026-11-19.json").read_text(encoding="utf-8"))["answer"]
NODE_READY = bool(shutil.which("node")) and (ROOT / "api" / "node_modules" / "pg").is_dir()
NOW = datetime(2026, 12, 6, 12, 0, 0, tzinfo=timezone.utc)


def http(dsn, paths):
    payload = [{"path": p} if isinstance(p, str) else p for p in paths]
    out = subprocess.run(
        ["node", str(ROOT / "tests" / "read_http.mjs"), dsn, json.dumps(payload)],
        capture_output=True,
        text=True,
        check=True,
    )
    return json.loads(out.stdout)


class GH440PhaseResolutionUnitTests(unittest.TestCase):
    def test_fm_ph_1_veikkausliiga_widget_resolves_regular_and_playoff_groups(self):
        """Real captured Veikkausliiga widget must resolve into regular (12) + playoffs Title/Relegation (6+6)."""
        parsed = sportscore.parse(VEIKKAUS_WIDGET, "finnish-veikkausliiga")
        resolved = sportscore.resolve_phases(parsed)
        keys = [(stage, group, len(rows)) for stage, group, rows in resolved]
        self.assertEqual(
            keys,
            [
                ("regular", None, 12),
                ("playoffs", "Title Play-offs", 6),
                ("playoffs", "Relegation Play-offs", 6),
            ],
        )

    def test_fm_ph_2_besta_deild_spelling_and_three_way_split(self):
        """Besta deild ('Relegation Playoffs' spelling) and 3-way splits resolve deterministically from promo_name."""
        def make_row(pos, team, p, pts, promo=""):
            return {
                "pos": pos, "team": team, "p": p, "w": pts // 3, "d": pts % 3,
                "l": p - (pts // 3) - (pts % 3), "gf": p, "ga": p // 2, "pts": pts,
                "promo_name": promo,
            }

        payload = {
            "sport": "football",
            "competition_slug": "iceland-besta-deild-karla",
            "tables": [
                {
                    "group": "",
                    "rows": [
                        make_row(1, "Alpha", 22, 50, "Title Play-offs"),
                        make_row(2, "Beta", 22, 46, "Title Play-offs"),
                        make_row(3, "Gamma", 22, 40, "Europe Play-offs"),
                        make_row(4, "Delta", 22, 36, "Europe Play-offs"),
                        make_row(5, "Epsilon", 22, 24, "Relegation Playoffs"),
                        make_row(6, "Zeta", 22, 18, "Relegation Playoffs"),
                    ],
                },
                {
                    "group": "",
                    "rows": [
                        make_row(1, "Alpha", 27, 62, "UEFA qualifying"),
                        make_row(2, "Beta", 27, 55, "UEFA ECL"),
                    ],
                },
                {
                    "group": "",
                    "rows": [
                        make_row(1, "Gamma", 27, 48, "UEFA ECL play-offs"),
                        make_row(2, "Delta", 27, 44, ""),
                    ],
                },
                {
                    "group": "",
                    "rows": [
                        make_row(1, "Epsilon", 27, 30, ""),
                        make_row(2, "Zeta", 27, 22, "Relegation"),
                    ],
                },
            ],
        }
        resolved = sportscore.resolve_phases(sportscore.parse(payload, "iceland-besta-deild-karla"))
        self.assertEqual(
            [(stage, group, len(rows)) for stage, group, rows in resolved],
            [
                ("regular", None, 6),
                ("playoffs", "Title Play-offs", 2),
                ("playoffs", "Europe Play-offs", 2),
                ("playoffs", "Relegation Play-offs", 2),
            ],
        )

    def test_fm_ph_5_unprovable_unnamed_tables_still_refused_with_duplicate_group(self):
        """Unnamed multi-table payloads without valid promo_name partition MUST STILL fail with DUPLICATE_GROUP."""
        def row(pos, team, p, pts, promo=""):
            return {"pos": pos, "team": team, "p": p, "w": 1, "d": 0, "l": p - 1, "gf": 2, "ga": 1, "pts": pts, "promo_name": promo}

        # Case A: missing promo_name on table[0]
        no_promo = {
            "sport": "football",
            "competition_slug": "x",
            "tables": [
                {"group": "", "rows": [row(1, "A", 10, 20), row(2, "B", 10, 18), row(3, "C", 10, 12), row(4, "D", 10, 9)]},
                {"group": "", "rows": [row(1, "A", 14, 28), row(2, "B", 14, 24)]},
                {"group": "", "rows": [row(1, "C", 14, 18), row(2, "D", 14, 14)]},
            ],
        }
        with self.assertRaises(SourceError) as caught:
            sportscore.check(sportscore.resolve_phases(sportscore.parse(no_promo, "x")))
        self.assertEqual(caught.exception.code, "DUPLICATE_GROUP")

        # Case B: overlapping clubs between two split groups
        overlap = {
            "sport": "football",
            "competition_slug": "x",
            "tables": [
                {
                    "group": "",
                    "rows": [
                        row(1, "A", 10, 20, "Title Play-offs"),
                        row(2, "B", 10, 18, "Title Play-offs"),
                        row(3, "C", 10, 12, "Relegation Play-offs"),
                        row(4, "D", 10, 9, "Relegation Play-offs"),
                    ],
                },
                {"group": "", "rows": [row(1, "A", 14, 28), row(2, "B", 14, 24)]},
                {"group": "", "rows": [row(1, "B", 14, 20), row(2, "C", 14, 18)]},
            ],
        }
        with self.assertRaises(SourceError) as caught2:
            sportscore.check(sportscore.resolve_phases(sportscore.parse(overlap, "x")))
        self.assertEqual(caught2.exception.code, "DUPLICATE_GROUP")

    def test_fm_ph_19_liga_mx_keeps_its_regular_table_without_the_play_off_totals(self):
        for order in (1, -1):
            answer = {**LIGA_MX_WIDGET, "tables": LIGA_MX_WIDGET["tables"][::order]}
            resolved = sportscore.resolve_phases(sportscore.parse(answer, "mexico-liga-mx"))
            sportscore.check(resolved)
            [(stage, group, rows)] = resolved
            self.assertEqual((stage, group, len(rows), {r["played"] for r in rows}), (None, None, 18, {17}))
            self.assertEqual((rows[0]["name"], rows[0]["points"]), ("Club Deportivo Guadalajara", 33))

    def test_fm_ph_20_other_repeated_tables_are_still_refused(self):
        def places(value):
            return lambda regular, total: [r.update(promo_name=value) for r in regular]

        # Rows by rank: in the total, 1 Cruz Azul (27 conceded before the play-offs), 7 Pachuca (31 scored), 9 to 18 out of them.
        changes = {
            "a club out of the play-offs with one more match": lambda _, total: total[17].update(p=18, l=12),
            "a win without a defeat": lambda _, total: total[0].update(p=24, w=14, pts=45),
            "a goal nobody conceded": lambda _, total: total[0].update(gf=49),
            "points that do not follow": lambda _, total: total[0].update(pts=43),
            "fewer goals than in the regular season": lambda _, total: (total[6].update(gf=30), total[0].update(ga=29)),
            "an unfinished round robin": lambda regular, total: [r.update(p=r["p"] - 1, l=r["l"] - 1) for r in regular + total],
            "another club": lambda _, total: total[17].update(team="Quilmes"),
            "a missing count": lambda _, total: total[0].pop("gf"),
            "no play-off place": places(""),
            "only play-off places": places("Play Offs: Quarter-finals"),
            "the same table twice": lambda regular, total: total.__setitem__(slice(None), [dict(r) for r in regular]),
        }
        for name, change in changes.items():
            with self.subTest(name):
                answer = json.loads(json.dumps(LIGA_MX_WIDGET))
                change(*(table["rows"] for table in answer["tables"]))
                with self.assertRaises(SourceError) as caught:
                    sportscore.check(sportscore.resolve_phases(sportscore.parse(answer, "mexico-liga-mx")))
                self.assertEqual(caught.exception.code, "DUPLICATE_GROUP")


@required(DSN and psycopg and NODE_READY, "requires VEGA_V2_SOURCES_TEST_DSN, psycopg, node and backend/api/node_modules")
class GH440StandingsPhasesDatabaseTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from template_base import fresh
        from vega.store import Store

        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_sources_test":
            raise RuntimeError("dedicated local sources DB required")
        cls.db = fresh(DSN)
        with cls.db.transaction():
            Store(cls.db).season("2025/2026")
            Store(cls.db).season("2026/2027")

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS api,ops,agg,core CASCADE")
        cls.db.close()

    def _cleanup_comp(self, comp_id, cs_ids, team_ids):
        with self.db.transaction():
            for cs in cs_ids:
                self.db.execute("DELETE FROM core.standings_official WHERE competition_season_id = %s", (cs,))
                self.db.execute("DELETE FROM agg.standings WHERE competition_season_id = %s", (cs,))
                self.db.execute("DELETE FROM core.matches WHERE competition_season_id = %s", (cs,))
                self.db.execute("DELETE FROM core.rounds WHERE competition_season_id = %s", (cs,))
                self.db.execute("DELETE FROM core.team_seasons WHERE competition_season_id = %s", (cs,))
                self.db.execute("DELETE FROM ops.resource_versions WHERE resource_id = %s", (cs,))
                self.db.execute("DELETE FROM core.competition_seasons WHERE id = %s", (cs,))
            self.db.execute("DELETE FROM ops.source_runs WHERE source = 'sportscore'")
            self.db.execute("DELETE FROM ops.parse_failures WHERE global_key LIKE 'standings:%%' OR competition_season_id = ANY(%s)", (cs_ids,))
            self.db.execute("DELETE FROM core.provider_ids WHERE entity_type = 'competition' AND entity_id = %s", (comp_id,))
            self.db.execute("DELETE FROM core.competitions WHERE id = %s", (comp_id,))
            for tid in team_ids:
                self.db.execute("DELETE FROM core.entity_names WHERE entity_type = 'team' AND entity_id = %s", (tid,))
                self.db.execute("DELETE FROM core.provider_ids WHERE entity_type = 'team' AND entity_id = %s", (tid,))
                self.db.execute("DELETE FROM core.teams WHERE id = %s", (tid,))

    def test_fm_ph_1_4_7_8_veikkausliiga_e2e_ingestion_transition_and_api(self):
        """E2E: Veikkausliiga transitions from stage IS NULL (22J) -> multi-phase split (regular + playoffs)
        and /api/standings serves playoffs first, then regular, staying authoritative over flat agg.standings."""
        from vega.store import connect_local

        comp_id, cs_id = 94401, 944010
        key = "l_3Ci5Cg"
        reg_rows = VEIKKAUS_WIDGET["tables"][0]["rows"]
        team_ids = [944100 + i for i in range(len(reg_rows))]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('FIN') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Veikkausliiga', 'league', 'FIN')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            for idx, (tid, row) in enumerate(zip(team_ids, reg_rows)):
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'FIN')", (tid, row["team"]))
                self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('team', 'pitchapi', %s, %s, true)", (f"t_vk{idx:04d}", tid))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (cs_id, tid))
            # Seed finished regular matches (22 per club) + post-regular split matches so kicked_off >= 32/27.
            kickoff = datetime(2026, 4, 1, 15, 0, tzinfo=timezone.utc)
            mid = 9440000
            for rnd in range(1, 23):
                for i in range(0, 12, 2):
                    h, a = team_ids[(i + rnd) % 12], team_ids[(i + 1 + rnd) % 12]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 1, 0, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=rnd * 5)).date(), kickoff + timedelta(days=rnd * 5), h, a),
                    )
            # Top 6 play 10 more matches (total 32), bottom 6 play 5 more matches (total 27)
            for rnd in range(1, 11):
                for i in range(0, 6, 2):
                    h, a = team_ids[(i + rnd) % 6], team_ids[(i + 1 + rnd) % 6]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 2, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )
            for rnd in range(1, 6):
                for i in range(0, 6, 2):
                    h, a = team_ids[6 + ((i + rnd) % 6)], team_ids[6 + ((i + 1 + rnd) % 6)]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 1, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )
            # Seed flat agg.standings matching core.table_results (must NOT disqualify multi-phase SportScore!)
            self.db.execute(
                """INSERT INTO agg.standings(competition_season_id, stage, group_name, team_id, position,
                     played, won, drawn, lost, goals_for, goals_against, points, updated_at)
                   SELECT %s, NULL, NULL, r.team_id,
                          row_number() OVER (ORDER BY r.results[2]*3 + r.results[3] DESC, r.team_id),
                          r.results[1], r.results[2], r.results[3], r.results[4], r.results[5], r.results[6],
                          r.results[2]*3 + r.results[3], %s
                   FROM core.table_results(%s) r""",
                (cs_id, NOW, cs_id),
            )

        # Phase A: first collect single-phase regular table (stage IS NULL)
        regular_only = {
            "sport": "football",
            "competition": "Finnish Veikkausliiga",
            "competition_slug": "finnish-veikkausliiga",
            "tables": [VEIKKAUS_WIDGET["tables"][0]],
        }
        t0 = NOW - timedelta(hours=6)
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome0 = sources.run_due(collect, lambda _: json.loads(json.dumps(regular_only)), t0, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome0, "ok")

        # Single-phase API response must NOT emit 'stage' key (FM-PH-8 backwards compatibility!)
        [res0] = http(DSN, [f"/api/standings?competition={key}"])
        self.assertEqual(res0["status"], 200)
        self.assertEqual(res0["body"]["source"], "SportScore")
        self.assertNotIn("stage", res0["body"]["tables"][0])

        # Phase B: now SportScore emits the full 3-table split widget! Transition must succeed cleanly.
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome1 = sources.run_due(collect, lambda _: json.loads(json.dumps(VEIKKAUS_WIDGET)), NOW, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome1, "ok")

        # API must serve SportScore (NOT Agonetic flat agg!), ordered playoffs first, then regular!
        [res1] = http(DSN, [f"/api/standings?competition={key}"])
        self.assertEqual(res1["status"], 200, res1)
        self.assertEqual(res1["body"]["source"], "SportScore")
        tables = res1["body"]["tables"]
        self.assertEqual(
            [(t.get("stage"), t.get("name"), len(t["rows"])) for t in tables],
            [
                ("playoffs", "Title Play-offs", 6),
                ("playoffs", "Relegation Play-offs", 6),
                ("regular", "", 12),
            ],
        )
        # Rank conflicts view must report ZERO conflicts for this cleanly separated multi-phase edition
        conflicts = [r[0] for r in self.db.execute("SELECT competition_season_id FROM api.standings_rank_conflicts() WHERE competition_season_id = %s", (cs_id,))]
        self.assertEqual(conflicts, [])

    def test_fm_ph_3_primera_a_chronological_apertura_clausura_and_groups(self):
        """E2E: Primera A 4-table response (2 full unnamed half-season tables + Group 1 & Group 2) is proven
        chronologically against core.matches -> stage='apertura', 'clausura', 'playoffs' (ordered playoffs->clausura->apertura)."""
        from vega.store import connect_local

        comp_id, cs_id = 94402, 944020
        key = "l_1xXulJ"
        # 4-club synthetic Primera A (3 matches Apertura in H1, 3 matches Clausura in H2, 2-club Group 1 + 2-club Group 2)
        team_names = ["Atlético Nacional", "América de Cali", "Junior Barranquilla", "Millonarios"]
        team_ids = [944200 + i for i in range(4)]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('COL') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Primera A', 'league', 'COL')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            for idx, (tid, tname) in enumerate(zip(team_ids, team_names)):
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'COL')", (tid, tname))
                self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('team', 'pitchapi', %s, %s, true)", (f"t_co{idx:04d}", tid))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (cs_id, tid))

            # H1 Apertura (Feb-Apr): Nacional beats everyone (9 pts), Junior 6 pts, América 3 pts, Millonarios 0 pts
            h1 = [
                (0, 1, 2, 0), (2, 3, 1, 0),
                (0, 2, 1, 0), (1, 3, 2, 1),
                (0, 3, 3, 0), (2, 1, 2, 1),
            ]
            # H2 Clausura (Aug-Oct): Millonarios beats everyone (9 pts), América 6 pts, Nacional 3 pts, Junior 0 pts
            h2 = [
                (3, 0, 2, 0), (1, 2, 2, 0),
                (3, 1, 1, 0), (0, 2, 1, 0),
                (3, 2, 3, 1), (1, 0, 2, 1),
            ]
            # Playoffs Cuadrangulares (Nov): 1 game per group
            po = [(3, 0, 1, 0), (1, 2, 2, 2)]
            mid = 9445000
            for idx, (h, a, sh, sa) in enumerate(h1):
                mid += 1
                dt = datetime(2026, 2, 1, 20, 0, tzinfo=timezone.utc) + timedelta(days=idx * 7)
                self.db.execute(
                    """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                         home_team_id, away_team_id, home_score, away_score, source)
                       VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, %s, %s, 'pitchapi')""",
                    (mid, cs_id, dt.date(), dt, team_ids[h], team_ids[a], sh, sa),
                )
            for idx, (h, a, sh, sa) in enumerate(h2):
                mid += 1
                dt = datetime(2026, 8, 1, 20, 0, tzinfo=timezone.utc) + timedelta(days=idx * 7)
                self.db.execute(
                    """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                         home_team_id, away_team_id, home_score, away_score, source)
                       VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, %s, %s, 'pitchapi')""",
                    (mid, cs_id, dt.date(), dt, team_ids[h], team_ids[a], sh, sa),
                )
            for idx, (h, a, sh, sa) in enumerate(po):
                mid += 1
                dt = datetime(2026, 11, 20, 20, 0, tzinfo=timezone.utc) + timedelta(days=idx)
                self.db.execute(
                    """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                         home_team_id, away_team_id, home_score, away_score, source)
                       VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, %s, %s, 'pitchapi')""",
                    (mid, cs_id, dt.date(), dt, team_ids[h], team_ids[a], sh, sa),
                )

        # Notice we intentionally put Clausura FIRST and Apertura SECOND in payload to prove we match chronologically, NOT by array order!
        payload = {
            "sport": "football",
            "competition": "Primera A",
            "competition_slug": "categoria-primera-a",
            "tables": [
                {
                    "group": "",
                    "rows": [
                        {"pos": 1, "team": "Millonarios", "p": 3, "w": 3, "d": 0, "l": 0, "gf": 6, "ga": 1, "pts": 9, "promo_name": "Post season qualification"},
                        {"pos": 2, "team": "América de Cali", "p": 3, "w": 2, "d": 0, "l": 1, "gf": 4, "ga": 2, "pts": 6, "promo_name": "Post season qualification"},
                        {"pos": 3, "team": "Atlético Nacional", "p": 3, "w": 1, "d": 0, "l": 2, "gf": 2, "ga": 4, "pts": 3, "promo_name": "Post season qualification"},
                        {"pos": 4, "team": "Junior Barranquilla", "p": 3, "w": 0, "d": 0, "l": 3, "gf": 1, "ga": 6, "pts": 0, "promo_name": "Post season qualification"},
                    ],
                },
                {
                    "group": "",
                    "rows": [
                        {"pos": 1, "team": "Atlético Nacional", "p": 3, "w": 3, "d": 0, "l": 0, "gf": 6, "ga": 0, "pts": 9, "promo_name": "Post season qualification"},
                        {"pos": 2, "team": "Junior Barranquilla", "p": 3, "w": 2, "d": 0, "l": 1, "gf": 3, "ga": 2, "pts": 6, "promo_name": "Post season qualification"},
                        {"pos": 3, "team": "América de Cali", "p": 3, "w": 1, "d": 0, "l": 2, "gf": 3, "ga": 5, "pts": 3, "promo_name": "Post season qualification"},
                        {"pos": 4, "team": "Millonarios", "p": 3, "w": 0, "d": 0, "l": 3, "gf": 1, "ga": 6, "pts": 0, "promo_name": "Post season qualification"},
                    ],
                },
                {
                    "group": "Group 1",
                    "rows": [
                        {"pos": 1, "team": "Millonarios", "p": 1, "w": 1, "d": 0, "l": 0, "gf": 1, "ga": 0, "pts": 3, "promo_name": "Finals"},
                        {"pos": 2, "team": "Atlético Nacional", "p": 1, "w": 0, "d": 0, "l": 1, "gf": 0, "ga": 1, "pts": 0, "promo_name": ""},
                    ],
                },
                {
                    "group": "Group 2",
                    "rows": [
                        {"pos": 1, "team": "América de Cali", "p": 1, "w": 0, "d": 1, "l": 0, "gf": 2, "ga": 2, "pts": 1, "promo_name": "Finals"},
                        {"pos": 2, "team": "Junior Barranquilla", "p": 1, "w": 0, "d": 1, "l": 0, "gf": 2, "ga": 2, "pts": 1, "promo_name": ""},
                    ],
                },
            ],
        }
        # Codex P2 (PRRT_kwDOVectBM7ATngB): seed an existing single-phase Apertura (stage IS NULL)
        # observation first, then transition cleanly to multi-phase Apertura + Clausura + Playoffs.
        apertura_only = {
            "sport": "football",
            "competition": "Primera A",
            "competition_slug": "categoria-primera-a",
            "tables": [payload["tables"][1]],
        }
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome0 = sources.run_due(collect, lambda _: json.loads(json.dumps(apertura_only)), NOW - timedelta(hours=6), names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome0, "ok")

        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome = sources.run_due(collect, lambda _: json.loads(json.dumps(payload)), NOW, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome, "ok")

        [res] = http(DSN, [f"/api/standings?competition={key}"])
        self.assertEqual(res["status"], 200, res)
        self.assertEqual(res["body"]["source"], "SportScore")
        tables = res["body"]["tables"]
        self.assertEqual(
            [(t.get("stage"), t.get("name"), t["rows"][0]["name"]) for t in tables],
            [
                ("playoffs", "Group 1", "Millonarios"),
                ("playoffs", "Group 2", "América de Cali"),
                ("clausura", "", "Millonarios"),
                ("apertura", "", "Atlético Nacional"),
            ],
        )

    def test_fm_ph_19_liga_mx_refresh_survives_the_play_offs_and_the_clausura(self):
        """E2E: the regular table alone, then with the play-off totals, then with the Clausura's own table."""
        from vega.store import connect_local

        comp, edition, key = 94403, 944030, "l_3v84VE"
        names = ["Cruz Azul", "Toluca", "Atlas", "Pachuca"]
        ids = [944300 + i for i in range(4)]
        self.addCleanup(self._cleanup_comp, comp, [edition], ids)
        apertura = [(0, 1, 2, 0), (2, 3, 1, 0), (0, 2, 1, 1), (1, 3, 2, 1), (0, 3, 3, 0), (1, 2, 2, 1)]
        final = [(1, 0, 1, 0), (0, 1, 2, 2)]
        clausura = [(3, 0, 2, 0), (1, 2, 0, 0), (3, 1, 1, 0), (2, 0, 1, 0), (3, 2, 3, 1), (0, 1, 2, 1)]

        def rows(*games, places=""):
            out = {i: dict(team=names[i], p=0, w=0, d=0, l=0, gf=0, ga=0, pts=0) for i in range(4)}
            for home, away, scored, conceded in (g for part in games for g in part):
                for club, gf, ga in ((home, scored, conceded), (away, conceded, scored)):
                    result, points = ("w", 3) if gf > ga else ("d", 1) if gf == ga else ("l", 0)
                    out[club]["p"] += 1
                    out[club][result] += 1
                    out[club]["gf"] += gf
                    out[club]["ga"] += ga
                    out[club]["pts"] += points
            ranked = sorted(out.values(), key=lambda r: (-r["pts"], r["ga"] - r["gf"], r["team"]))
            return {"group": "", "rows": [{**r, "pos": i, "promo_name": places if i <= 2 else ""} for i, r in enumerate(ranked, 1)]}

        def play(games, start, stage, number):
            round_id = self.db.execute("INSERT INTO core.rounds(competition_season_id,name,stage) VALUES (%s,%s,%s) RETURNING id",
                                       (edition, number, stage)).fetchone()[0]
            for i, (home, away, scored, conceded) in enumerate(games):
                at = start + timedelta(days=i)
                self.db.execute("""INSERT INTO core.matches(competition_season_id,season_id,round_id,match_date,kickoff_at,status,
                                     home_team_id,away_team_id,home_score,away_score,source)
                                   VALUES (%s,2026,%s,%s,%s,'finished',%s,%s,%s,%s,'pitchapi')""",
                                (edition, round_id, at.date(), at, ids[home], ids[away], scored, conceded))

        def observe(tables, at):
            answer = {"sport": "football", "competition": "Mexico Liga MX", "competition_slug": "mexico-liga-mx", "tables": tables}
            with connect_local(DSN) as collect:
                collect.execute("SET ROLE vega_collect")
                with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                    return sources.run_due(collect, lambda _: json.loads(json.dumps(answer)), at, names={"sportscore"})[("sportscore", f"standings:{key}")]

        def stored():
            return self.db.execute("""SELECT coalesce(stage,''),group_name,team_id,position,played,points FROM core.standings_official
                                      WHERE competition_season_id=%s ORDER BY 1,4""", (edition,)).fetchall()

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('MEX') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id,name,kind,country_code) VALUES (%s,'Liga MX','league','MEX')", (comp,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current) VALUES ('competition','pitchapi',%s,%s,true)", (key, comp))
            self.db.execute("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) VALUES (%s,%s,2026,'2026/2027',true)", (edition, comp))
            for i, team in enumerate(ids):
                self.db.execute("INSERT INTO core.teams(id,name,country_code) VALUES (%s,%s,'MEX')", (team, names[i]))
                self.db.execute("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current) VALUES ('team','pitchapi',%s,%s,true)", (f"t_mx{i:04d}", team))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s)", (edition, team))
            play(apertura, datetime(2026, 9, 1, 20, tzinfo=timezone.utc), "regular", "1")
        regular, places = rows(apertura, places="Play Offs: Final"), "Play Offs: Final"
        self.assertEqual(observe([regular], NOW), "ok")
        accepted = stored()
        self.assertEqual([(stage, played) for stage, _, _, _, played, _ in accepted], [("", 3)] * 4)

        play(final, datetime(2026, 11, 10, 20, tzinfo=timezone.utc), "playoff", "Apertura - Final")
        total = rows(apertura, final, places=places)
        self.assertEqual({r["p"] for r in total["rows"]}, {3, 5})
        for hours, tables in ((3, [regular, total]), (6, [total, regular])):
            self.assertEqual(observe(tables, NOW + timedelta(hours=hours)), "ok")
            self.assertEqual(stored(), accepted)
        [served] = http(DSN, [f"/api/standings?competition={key}"])
        [table] = served["body"]["tables"]
        self.assertNotIn("stage", table)
        self.assertEqual([(r["name"], r["played"]) for r in table["rows"]], [(r["team"], 3) for r in regular["rows"]])

        play(clausura, datetime(2026, 11, 20, 20, tzinfo=timezone.utc), "regular", "2")
        self.assertEqual(observe([regular, total, rows(clausura)], NOW + timedelta(hours=9)), "ok")
        self.assertEqual([(stage, played) for stage, _, _, _, played, _ in stored()], [("apertura", 3)] * 4 + [("clausura", 3)] * 4)

    def test_fm_ph_9_argentina_repeated_groups_need_independent_results(self):
        from vega.store import connect_local

        comp, edition, key = 94409, 944090, "l_45VZuL"
        ids = list(range(944900, 944930))
        names = [f"Club {i:02}" for i in range(30)]
        reviewed = [
            ("t_0rGDE4", "Club de Gimnasia y Esgrima La Plata", "Gimnasia La Plata"),
            ("t_1g5yTJ", "CA Gimnasia y Esgrima de Mendoza", "Gimnasia y Esgrima de Mendoza"),
            ("t_1dhmUh", "AA Estudiantes de Río Cuarto", "Estudiantes Rio Cuarto"),
            ("t_1HsET8", "Club Estudiantes de La Plata", "Estudiantes La Plata"),
        ]
        # Two extra registrations, absent from all fixtures, must not break
        # the reviewed roster. Even an unplayed game for one is a conflict.
        extras = [944930, 944931]
        self.addCleanup(self._cleanup_comp, comp, [edition], ids + extras)
        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('ARG') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id,name,kind,country_code) VALUES (%s,'Liga Profesional','league','ARG')", (comp,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current) "
                            "VALUES ('competition','pitchapi',%s,%s,true)", (key, comp))
            self.db.execute("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current) "
                            "VALUES (%s,%s,2026,'2026',true)", (edition, comp))
            for i, (tid, name) in enumerate(zip(ids, names)):
                if i < len(reviewed):
                    provider_key, name, names[i] = reviewed[i]
                    self.db.execute("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current) "
                                    "VALUES ('team','pitchapi',%s,%s,true)", (provider_key, tid))
                self.db.execute("INSERT INTO core.teams(id,name,country_code) VALUES (%s,%s,'ARG')", (tid, name))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s)", (edition, tid))
            fixtures = []
            # 14 opponents inside each group plus two inter-zone fixtures. Reverse the venues for the second half.
            pairs = [(base + i, base + (i + step) % 15)
                     for base in (0, 15) for i in range(15) for step in range(1, 8)]
            pairs += [(i, i + 15) for i in range(15)] + [(i + 15, (i + 1) % 15) for i in range(15)]
            for month, goals in [(2, 1), (8, 2)]:
                for j, (h, a) in enumerate(pairs + [(0, 1)]):  # extra knockout
                    if month == 8:
                        h, a = a, h
                    kickoff = datetime(2026, month, 1 + j // 15, 20, tzinfo=timezone.utc)
                    fixtures.append((9450000 + len(fixtures), edition, kickoff.date(), kickoff, ids[h], ids[a], goals))
            self.db.cursor().executemany(
                """INSERT INTO core.matches(id,competition_season_id,season_id,match_date,kickoff_at,status,
                     home_team_id,away_team_id,home_score,away_score,source)
                   VALUES (%s,%s,2026,%s,%s,'finished',%s,%s,%s,0,'pitchapi')""", fixtures)

        def table(group, goals):
            clubs = names if not group else names[:15] if group == "Group 1" else names[15:]
            games = 16 if group else 32
            return {"group": group, "rows": [
                dict(team=name, pos=i, p=games, w=games // 2, l=games // 2, d=0,
                     gf=goals, ga=goals, pts=3 * games // 2) for i, name in enumerate(clubs, 1)
            ]}

        tables = [table("Group 2", 16), table("Group 1", 8), table("", 24),
                  table("Group 1", 16), table("Group 2", 8)]

        def run(body, observed_at=NOW):
            with connect_local(DSN) as collect, collect.transaction():
                collect.execute("SET LOCAL ROLE vega_collect")
                return sportscore.run(collect, lambda _: dict(sport="football",
                    competition_slug=sportscore.LEAGUES[key], tables=body), f"standings:{key}", observed_at)

        # A previous cross-club spelling must never be reassigned to fix a table.
        # Supply reviewed identities for this entire synthetic edition.
        with self.db.transaction():
            for i in range(len(reviewed), len(ids)):
                self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                                   VALUES ('team','pitchapi',%s,%s)""", (f"t_AS{i:04}", ids[i]))
            self.db.execute("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                               VALUES ('team',%s,%s,%s,'source_spelling','sportscore')""",
                            (ids[1], names[0], sources.normalize(names[0])))
        approved = {k: label for k, _, label in reviewed}
        approved.update({f"t_AS{i:04}": names[i] for i in range(len(reviewed), len(ids))})
        with patch.object(sportscore, "ARGENTINA_CLUBS", approved):
            for tid in extras:
                self.db.execute("INSERT INTO core.teams(id,name) VALUES (%s,%s)", (tid, f"Extra {tid}"))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s)", (edition,tid))
            for status in ("postponed", "canceled", "not_started"):
                with self.subTest(status=status):
                    self.db.execute("""INSERT INTO core.matches(competition_season_id,season_id,match_date,status,
                                       home_team_id,away_team_id,source) VALUES (%s,2026,'2026-12-01',%s,%s,%s,'pitchapi')""",
                                    (edition, status, extras[0], ids[0]))
                    with self.assertRaises(SourceError):
                        run(tables)
                    self.db.execute("DELETE FROM core.matches WHERE competition_season_id=%s AND home_team_id=%s",
                                    (edition, extras[0]))
            self.db.execute("UPDATE core.provider_ids SET is_current=false WHERE entity_type='team' AND entity_id=%s", (ids[-1],))
            with self.assertRaises(SourceError):
                run(tables)
            self.db.execute("UPDATE core.provider_ids SET is_current=true WHERE entity_type='team' AND entity_id=%s", (ids[-1],))
            with patch.dict(approved, {next(iter(approved)): names[-1]}):
                with self.assertRaises(SourceError):
                    run(tables)
            with self.assertRaises(SourceError):
                run(tables[:2] + [table("", 25)] + tables[3:])
            self.assertEqual(run(tables), (90, 0))
            self.assertEqual(run(tables), (0, 0))
            self.assertEqual(self.db.execute("SELECT count(*) FROM core.team_seasons WHERE competition_season_id=%s",
                                             (edition,)).fetchone()[0], 32)
            self.assertEqual(self.db.execute("""SELECT entity_id,name FROM core.entity_names
                WHERE entity_type='team' AND entity_id=ANY(%s)""", (ids,)).fetchall(), [(ids[1], names[0])])
        self.db.execute("DELETE FROM core.entity_names WHERE entity_type='team' AND entity_id=%s", (ids[1],))
        [answer] = http(DSN, [f"/api/standings?competition={key}"])
        self.assertEqual(answer["status"], 200)
        self.assertEqual([(t["stage"], t["name"], len(t["rows"]), t["rows"][0]["goalsFor"])
                          for t in answer["body"]["tables"]],
                         [("clausura", "Group 1", 15, 16), ("clausura", "Group 2", 15, 16),
                          ("regular", "", 30, 24), ("apertura", "Group 1", 15, 8), ("apertura", "Group 2", 15, 8)])
        before = self.db.execute("SELECT xmin::text FROM core.standings_official WHERE competition_season_id=%s ORDER BY 1", (edition,)).fetchall()
        self.assertEqual(run(tables), (0, 0))
        self.assertEqual(before, self.db.execute(
            "SELECT xmin::text FROM core.standings_official WHERE competition_season_id=%s ORDER BY 1", (edition,)).fetchall())
        for invalid in (tables[:2] + [table("", 25)] + tables[3:],
                        [table("Group 2", 8)] + tables[1:], tables[:-1]):
            with self.assertRaises(SourceError):
                run(invalid)
        self.db.execute("UPDATE core.matches SET home_score=4 WHERE id=9450000")
        with self.assertRaises(SourceError):
            run(tables)
        self.assertEqual(before, self.db.execute(
            "SELECT xmin::text FROM core.standings_official WHERE competition_season_id=%s ORDER BY 1", (edition,)).fetchall())
        self.db.execute("UPDATE core.matches SET home_score=1 WHERE id=9450000")
        later = NOW + timedelta(hours=1)
        self.assertEqual(run(tables, later), (0, 0))
        self.assertEqual(self.db.execute(
            "SELECT count(*) FROM core.standings_official WHERE competition_season_id=%s AND as_of=%s",
            (edition, later)).fetchone()[0], 90)

    ARGENTINA = "l_45VZuL"
    PROMOTED = [("t_PRm001", "CA Atlanta", "Atlanta"), ("t_PRm002", "CA San Martín de Tucumán", "San Martin de Tucuman")]

    def _argentine_season(self, year=2027):
        """30 clubs, 16 rounds per half (15 inside the groups with one interzonal match, then a full interzonal
        round), knockouts after each half. Scores differ by club, so an exchanged club never matches."""
        from vega.store import Store

        comp, edition = 94410, 944100
        ids = list(range(945100, 945130))
        self.addCleanup(self._cleanup_comp, comp, [edition], ids)
        kept = sorted(sportscore.ARGENTINA_CLUBS.items())[:28]
        clubs = [(key, f"Registered name {i}", label) for i, (key, label) in enumerate(kept)] + self.PROMOTED
        self.names = [label for _, _, label in clubs]
        with self.db.transaction():
            Store(self.db).season(f"{year}/{year + 1}")
            x = self.db.execute
            x("INSERT INTO core.countries(code) VALUES ('ARG') ON CONFLICT DO NOTHING")
            x("INSERT INTO core.competitions(id,name,kind,country_code) VALUES (%s,'Liga Profesional','league','ARG')", (comp,))
            x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi',%s,%s)",
              (self.ARGENTINA, comp))
            x("""INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current)
                 VALUES (%s,%s,%s,%s,true)""", (edition, comp, year, str(year)))
            for tid, (key, canonical, _) in zip(ids, clubs):
                x("INSERT INTO core.teams(id,name,country_code) VALUES (%s,%s,'ARG')", (tid, canonical))
                x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('team','pitchapi',%s,%s)", (key, tid))
                x("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s)", (edition, tid))
        rounds = [[(base + (r + k) % 15, base + (r - k) % 15) for base in (0, 15) for k in range(1, 8)] + [(r, 15 + r)]
                  for r in range(15)] + [[(i, 15 + (i + 1) % 15) for i in range(15)]]
        self.games = []  # (half, round, kickoff, home, away, home goals, away goals)
        for half, start in enumerate((datetime(year, 1, 22, 20, tzinfo=timezone.utc), datetime(year, 7, 20, 20, tzinfo=timezone.utc))):
            for r, pairs in enumerate([*rounds, [(0, 16), (1, 15)]]):  # the last entry is the knockout
                for h, a in pairs:
                    if half:
                        h, a = a, h
                    self.games.append((half, r, start + timedelta(weeks=r), h, a, (h * 7 + a * 3 + r + half) % 4, (h + a * 5 + 2 * r) % 3))
        self.db.cursor().executemany(
            """INSERT INTO core.matches(id,competition_season_id,season_id,match_date,kickoff_at,status,home_team_id,away_team_id,source)
               VALUES (%s,%s,%s,%s,%s,'not_started',%s,%s,'pitchapi')""",
            [(9460000 + i, edition, year, g[2].date(), g[2], ids[g[3]], ids[g[4]]) for i, g in enumerate(self.games)])
        return edition, ids

    def _play(self, edition, until):
        """Finish every match up to (half, round). Return the instant after it."""
        done = [(g[5], g[6], 9460000 + i) for i, g in enumerate(self.games) if g[:2] <= until]
        self.db.cursor().executemany("UPDATE core.matches SET status='finished',home_score=%s,away_score=%s WHERE id=%s", done)
        return max(g[2] for g in self.games if g[:2] <= until) + timedelta(days=1)

    def _tables(self, until, *, empty_clausura=False, swap=None):
        """The widget after (half, round): no knockout, both groups of each started half, the annual table."""
        def rows(clubs, halves):
            out = []
            for c in clubs:
                w = d = l = gf = ga = 0
                for half, r, _, h, a, hs, as_ in self.games:
                    if r > 15 or half not in halves or (half, r) > until or c not in (h, a):
                        continue
                    f, g = (hs, as_) if c == h else (as_, hs)
                    w, d, l, gf, ga = w + (f > g), d + (f == g), l + (f < g), gf + f, ga + g
                out.append(dict(team=self.names[c], p=w + d + l, w=w, d=d, l=l, gf=gf, ga=ga, pts=3 * w + d))
            out.sort(key=lambda row: (-row["pts"], row["ga"] - row["gf"], -row["gf"], row["team"]))
            return [dict(row, pos=i) for i, row in enumerate(out, 1)]

        groups = [list(range(15)), list(range(15, 30))]
        if swap is not None:
            groups[0][swap], groups[1][swap] = groups[1][swap], groups[0][swap]
        halves = [1, 0] if until[0] or empty_clausura else [0]
        tables = [{"group": f"Group {g}", "rows": rows(clubs, {half})} for half in halves for g, clubs in enumerate(groups, 1)]
        return tables + [{"group": "", "rows": rows(range(30), {0, 1})}]

    def _observe(self, tables, at, key=None):
        from vega.store import connect_local

        key = key or self.ARGENTINA
        with connect_local(DSN) as collect, collect.transaction():
            collect.execute("SET LOCAL ROLE vega_collect")
            return sportscore.run(collect, lambda _: dict(sport="football", competition_slug=sportscore.LEAGUES[key], tables=tables),
                                  f"standings:{key}", at)

    def _stages(self, edition):
        return self.db.execute("""SELECT stage::text, coalesce(group_name,''), count(*), max(played) FROM core.standings_official
                                  WHERE competition_season_id=%s GROUP BY 1,2 ORDER BY 1,2""", (edition,)).fetchall()

    def test_fm_ph_14_a_new_argentine_season_needs_no_code_change(self):
        edition, ids = self._argentine_season()
        now = self._play(edition, (1, 16))
        tables = self._tables((1, 15))
        self.assertEqual(self._observe(tables, now), (90, 0))
        self.assertEqual(self._stages(edition), [("apertura", "Group 1", 15, 16), ("apertura", "Group 2", 15, 16),
                                                 ("clausura", "Group 1", 15, 16), ("clausura", "Group 2", 15, 16), ("regular", "", 30, 32)])
        owners = dict(self.db.execute("SELECT team_id, points FROM core.standings_official WHERE competition_season_id=%s AND stage='regular'",
                                      (edition,)).fetchall())
        self.assertEqual(owners, {ids[self.names.index(r["team"])]: r["pts"] for r in tables[-1]["rows"]})
        before = self.db.execute("SELECT xmin::text FROM core.standings_official WHERE competition_season_id=%s ORDER BY 1", (edition,)).fetchall()
        # A promoted club whose name designates no registered club.
        self.names[29] = "Quilmes"
        with self.assertRaises(SourceError) as refused:
            self._observe(self._tables((1, 15)), now + timedelta(hours=3))
        self.assertEqual(refused.exception.code, "UNMATCHED_TEAMS")
        self.assertIn("Quilmes", refused.exception.detail)
        self.names[29] = self.PROMOTED[1][2]
        # A reviewed name whose own club left the edition goes to nobody else.
        self.db.execute("UPDATE core.provider_ids SET is_current=false WHERE entity_type='team' AND entity_id=%s", (ids[0],))
        self.db.execute("UPDATE core.teams SET name=%s WHERE id=%s", (self.names[0], ids[29]))
        with self.assertRaises(SourceError):
            self._observe(self._tables((1, 15)), now + timedelta(hours=6))
        self.assertEqual(before, self.db.execute(
            "SELECT xmin::text FROM core.standings_official WHERE competition_season_id=%s ORDER BY 1", (edition,)).fetchall())

    def test_fm_ph_15_argentine_groups_follow_the_whole_season(self):
        edition, _ = self._argentine_season()
        half = [("apertura", "Group 1", 15), ("apertura", "Group 2", 15), ("regular", "", 30)]
        both = half[:2] + [("clausura", "Group 1", 15), ("clausura", "Group 2", 15)] + half[2:]
        at = self._play(edition, (0, 1))
        with self.assertRaises(SourceError):  # two matches cannot show the groups
            self._observe(self._tables((0, 1)), at)
        self.assertEqual(self._stages(edition), [])
        for label, played, shown, expected in (
            ("early Apertura", (0, 5), (0, 5), half),
            ("the table is one round behind", (0, 9), (0, 8), half),
            ("after the knockouts", (0, 16), (0, 15), half),
            ("empty Clausura", (0, 16), "empty", both),
            ("first Clausura round", (1, 0), (1, 0), both),
            ("mid Clausura", (1, 7), (1, 7), both),
            ("end", (1, 16), (1, 15), both),
        ):
            with self.subTest(label):
                at = self._play(edition, played) + timedelta(hours=3 if shown == "empty" else 0)
                tables = self._tables((0, 15), empty_clausura=True) if shown == "empty" else self._tables(shown)
                self._observe(tables, at)
                self.assertEqual([row[:3] for row in self._stages(edition)], expected)
        with self.assertRaises(SourceError):
            self._play(edition, (1, 16))
            self.db.execute("UPDATE core.matches SET status='not_started',home_score=NULL,away_score=NULL WHERE id=%s",
                            (9460000 + next(i for i, g in enumerate(self.games) if g[:2] == (1, 15)),))
            self._observe(self._tables((1, 15)), at + timedelta(hours=3))

    def test_fm_ph_16_17_results_and_fixtures_expose_an_exchanged_club(self):
        edition, ids = self._argentine_season()
        now = self._play(edition, (1, 16))
        with self.assertRaises(SourceError) as refused:
            self._observe(self._tables((1, 15), swap=3), now)
        self.assertEqual(refused.exception.code, "DUPLICATE_GROUP")
        a, b = [self.db.execute("SELECT provider_key FROM core.provider_ids WHERE entity_type='team' AND entity_id=%s", (t,)).fetchone()[0]
                for t in ids[:2]]
        for key, owner in (("t_swap00", ids[0]), (a, ids[1]), (b, ids[0])):
            self.db.execute("UPDATE core.provider_ids SET provider_key=%s WHERE entity_type='team' AND entity_id=%s", (key, owner))
        with self.assertRaises(SourceError) as refused:
            self._observe(self._tables((1, 15)), now)
        self.assertEqual(refused.exception.code, "DUPLICATE_GROUP")
        self.assertEqual(self._stages(edition), [])

    def test_fm_ph_18_uefa_league_phase_is_admitted_by_its_own_schedule(self):
        from vega.store import Store

        for n, (key, steps, admitted) in enumerate((("l_0bfbkO", 4, True), ("l_2WZ2tt", 3, True), ("l_38d9HA", 3, False))):
            comp, edition, ids = 94420 + n, 944200 + n, list(range(945200 + 40 * n, 945236 + 40 * n))
            self.addCleanup(self._cleanup_comp, comp, [edition], ids)
            with self.subTest(key), self.db.transaction():
                Store(self.db).season("2027/2028")
                x = self.db.execute
                x("INSERT INTO core.countries(code) VALUES ('INT-2') ON CONFLICT DO NOTHING")
                x("INSERT INTO core.competitions(id,name,kind,country_code) VALUES (%s,%s,'cup','INT-2')", (comp, f"UEFA {n}"))
                x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi',%s,%s)", (key, comp))
                x("""INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label,is_current)
                     VALUES (%s,%s,2027,'2027/2028',true)""", (edition, comp))
                for i, tid in enumerate(ids):
                    x("INSERT INTO core.teams(id,name) VALUES (%s,%s)", (tid, f"Side{i:02} Town"))
                    x("INSERT INTO core.team_seasons(competition_season_id,team_id) VALUES (%s,%s)", (edition, tid))
                for i, tid in enumerate(ids):
                    for step in range(1, steps + 1):
                        day = datetime(2027, 9, 1, 20, tzinfo=timezone.utc) + timedelta(weeks=2 * step)
                        x("""INSERT INTO core.matches(competition_season_id,season_id,match_date,kickoff_at,status,home_team_id,away_team_id,
                               home_score,away_score,source) VALUES (%s,2027,%s,%s,%s,%s,%s,%s,%s,'pitchapi')""",
                          (edition, day.date(), day, "finished" if step == 1 else "not_started", tid, ids[(i + step) % 36],
                           *((1, 0) if step == 1 else (None, None))))
            tables = [{"group": "", "rows": [dict(team=f"Side{i:02} Town", pos=i + 1, p=2, w=1, d=0, l=1, gf=1, ga=1, pts=3) for i in range(36)]}]
            with self.subTest(key):
                if admitted:
                    self.assertEqual(self._observe(tables, datetime(2027, 9, 17, tzinfo=timezone.utc), key), (36, 0))
                else:
                    with self.assertRaises(SourceError) as refused:
                        self._observe(tables, datetime(2027, 9, 17, tzinfo=timezone.utc), key)
                    self.assertEqual(refused.exception.code, "UNVERIFIED_TABLE")

    def test_fm_ph_6_rank_conflict_inside_stage_withheld(self):
        """A rank conflict inside ONE (stage, group_name) must still be withheld by api.standings_rank_conflicts()."""
        comp_id, cs_id = 94403, 944030
        key = "l_1TTHxD"
        team_ids = [944301, 944302]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('ISL') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Besta deild', 'league', 'ISL')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            for tid, name in [(944301, "Vikingur"), (944302, "Fram")]:
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'ISL')", (tid, name))
            # Conflicting pos=1 with different points inside stage='playoffs', group='Title Play-offs'
            self.db.execute(
                """INSERT INTO core.standings_official(competition_season_id, stage, group_name, team_id, position,
                     played, won, drawn, lost, goals_for, goals_against, points, source, as_of)
                   VALUES (%s, 'playoffs', 'Title Play-offs', 944301, 1, 27, 19, 7, 1, 79, 28, 64, 'sportscore', %s),
                          (%s, 'playoffs', 'Title Play-offs', 944302, 1, 27, 15, 5, 7, 50, 30, 50, 'sportscore', %s)""",
                (cs_id, NOW, cs_id, NOW),
            )

        conflicts = [r[0] for r in self.db.execute("SELECT competition_season_id FROM api.standings_rank_conflicts() WHERE competition_season_id = %s", (cs_id,))]
        self.assertEqual(conflicts, [cs_id])
        [res] = http(DSN, [f"/api/standings?competition={key}"])
        self.assertEqual(res["status"], 404)

    def test_adv_3_and_6_clausura_verification_and_zero_played_support(self):
        """Adversarial #3 & #6: Path B rejects fabricated second unnamed full-roster table (DUPLICATE_GROUP),
        while accepting a valid pre-MD1 Clausura (all played == 0)."""
        from vega.store import connect_local

        comp_id, cs_id = 94404, 944040
        key = "l_1xXulJ"
        team_names = ["Club Alpha", "Club Beta", "Club Gamma", "Club Delta"]
        team_ids = [944400 + i for i in range(4)]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('COL') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Primera A', 'league', 'COL')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            for idx, (tid, tname) in enumerate(zip(team_ids, team_names)):
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'COL')", (tid, tname))
                self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('team', 'pitchapi', %s, %s, true)", (f"t_ca{idx:04d}", tid))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (cs_id, tid))
            # Only Apertura H1 finished (3 games each): Alpha 9, Beta 6, Gamma 3, Delta 0
            h1 = [(0, 1, 2, 0), (2, 3, 1, 0), (0, 2, 1, 0), (1, 3, 2, 0), (0, 3, 3, 0), (1, 2, 2, 1)]
            mid = 9448000
            for idx, (h, a, sh, sa) in enumerate(h1):
                mid += 1
                dt = datetime(2026, 2, 1, 20, 0, tzinfo=timezone.utc) + timedelta(days=idx * 7)
                self.db.execute(
                    """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                         home_team_id, away_team_id, home_score, away_score, source)
                       VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, %s, %s, 'pitchapi')""",
                    (mid, cs_id, dt.date(), dt, team_ids[h], team_ids[a], sh, sa),
                )

        ap_rows = [
            {"pos": 1, "team": "Club Alpha", "p": 3, "w": 3, "d": 0, "l": 0, "gf": 6, "ga": 0, "pts": 9},
            {"pos": 2, "team": "Club Beta", "p": 3, "w": 2, "d": 0, "l": 1, "gf": 4, "ga": 3, "pts": 6},
            {"pos": 3, "team": "Club Gamma", "p": 3, "w": 1, "d": 0, "l": 2, "gf": 2, "ga": 3, "pts": 3},
            {"pos": 4, "team": "Club Delta", "p": 3, "w": 0, "d": 0, "l": 3, "gf": 0, "ga": 6, "pts": 0},
        ]
        # Adversarial #3: fabricated second full-roster table (played=2, no H2 matches exist) MUST be refused!
        bogus_clausura = [
            {"pos": 1, "team": "Club Delta", "p": 2, "w": 2, "d": 0, "l": 0, "gf": 5, "ga": 0, "pts": 6},
            {"pos": 2, "team": "Club Gamma", "p": 2, "w": 1, "d": 0, "l": 1, "gf": 2, "ga": 2, "pts": 3},
            {"pos": 3, "team": "Club Beta", "p": 2, "w": 1, "d": 0, "l": 1, "gf": 2, "ga": 2, "pts": 3},
            {"pos": 4, "team": "Club Alpha", "p": 2, "w": 0, "d": 0, "l": 2, "gf": 0, "ga": 5, "pts": 0},
        ]
        bogus_payload = {
            "sport": "football",
            "competition": "Primera A",
            "competition_slug": "categoria-primera-a",
            "tables": [{"group": "", "rows": ap_rows}, {"group": "", "rows": bogus_clausura}],
        }
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome_bad = sources.run_due(collect, lambda _: json.loads(json.dumps(bogus_payload)), NOW - timedelta(hours=6), names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome_bad, "DUPLICATE_GROUP")
        self.assertEqual(
            self.db.execute("SELECT COUNT(*) FROM core.standings_official WHERE competition_season_id = %s", (cs_id,)).fetchone()[0],
            0,
        )

        # Adversarial #6: valid pre-MD1 Clausura (all played == 0) MUST succeed!
        zero_clausura = [
            {"pos": i + 1, "team": name, "p": 0, "w": 0, "d": 0, "l": 0, "gf": 0, "ga": 0, "pts": 0}
            for i, name in enumerate(team_names)
        ]
        zero_payload = {
            "sport": "football",
            "competition": "Primera A",
            "competition_slug": "categoria-primera-a",
            "tables": [{"group": "", "rows": ap_rows}, {"group": "", "rows": zero_clausura}],
        }
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome_ok = sources.run_due(collect, lambda _: json.loads(json.dumps(zero_payload)), NOW, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome_ok, "ok")

    def test_adv_4_and_5_playoff_and_group_rounds_on_first_observation(self):
        """Adversarial #4 & #5: Split editions whose split matches live in core.rounds(stage='playoff' or 'group')
        must qualify and pass _first_observation without WRONG_EDITION or UNVERIFIED_TABLE."""
        from vega.store import connect_local

        comp_id, cs_id = 94405, 944050
        key = "l_3Ci5Cg"
        reg_rows = VEIKKAUS_WIDGET["tables"][0]["rows"]
        team_ids = [944500 + i for i in range(len(reg_rows))]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('FIN') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Veikkausliiga', 'league', 'FIN')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            self.db.execute("INSERT INTO core.rounds(id, competition_season_id, name, stage) VALUES (94451, %s, 'Regular', 'regular'), (94452, %s, 'Title', 'playoff'), (94453, %s, 'Relegation', 'group')", (cs_id, cs_id, cs_id))
            for idx, (tid, row) in enumerate(zip(team_ids, reg_rows)):
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'FIN')", (tid, row["team"]))
                self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('team', 'pitchapi', %s, %s, true)", (f"t_v5{idx:04d}", tid))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (cs_id, tid))
            kickoff = datetime(2026, 4, 1, 15, 0, tzinfo=timezone.utc)
            mid = 9449000
            for rnd in range(1, 23):
                for i in range(0, 12, 2):
                    h, a = team_ids[(i + rnd) % 12], team_ids[(i + 1 + rnd) % 12]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, round_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, 94451, %s, %s, 'finished', %s, %s, 1, 0, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=rnd * 5)).date(), kickoff + timedelta(days=rnd * 5), h, a),
                    )
            for rnd in range(1, 11):
                for i in range(0, 6, 2):
                    h, a = team_ids[(i + rnd) % 6], team_ids[(i + 1 + rnd) % 6]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, round_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, 94452, %s, %s, 'finished', %s, %s, 2, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )
            for rnd in range(1, 6):
                for i in range(0, 6, 2):
                    h, a = team_ids[6 + ((i + rnd) % 6)], team_ids[6 + ((i + 1 + rnd) % 6)]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, round_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, 94453, %s, %s, 'finished', %s, %s, 1, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )

        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome = sources.run_due(collect, lambda _: json.loads(json.dumps(VEIKKAUS_WIDGET)), NOW, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome, "ok")

    def test_adv_7_legacy_rank_conflict_self_heals_and_healthy_decrease_rejected(self):
        """Adversarial #7: Pre-159 corrupted rank-conflicted prod Veikkausliiga rows (stage IS NULL, mixed played=32/27/22)
        self-heal on multi-phase poll; a subsequent decrease on healthy regular rows is STILL refused with PLAYED_DECREASED."""
        from vega.store import connect_local

        comp_id, cs_id = 94406, 944060
        key = "l_3Ci5Cg"
        reg_rows = VEIKKAUS_WIDGET["tables"][0]["rows"]
        team_ids = [944600 + i for i in range(len(reg_rows))]
        self.addCleanup(self._cleanup_comp, comp_id, [cs_id], team_ids)

        with self.db.transaction():
            self.db.execute("INSERT INTO core.countries(code) VALUES ('FIN') ON CONFLICT DO NOTHING")
            self.db.execute("INSERT INTO core.competitions(id, name, kind, country_code) VALUES (%s, 'Veikkausliiga', 'league', 'FIN')", (comp_id,))
            self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('competition', 'pitchapi', %s, %s, true)", (key, comp_id))
            self.db.execute("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label, is_current) VALUES (%s, %s, 2026, '2026', true)", (cs_id, comp_id))
            for idx, (tid, row) in enumerate(zip(team_ids, reg_rows)):
                self.db.execute("INSERT INTO core.teams(id, name, country_code) VALUES (%s, %s, 'FIN')", (tid, row["team"]))
                self.db.execute("INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id, is_current) VALUES ('team', 'pitchapi', %s, %s, true)", (f"t_v6{idx:04d}", tid))
                self.db.execute("INSERT INTO core.team_seasons(competition_season_id, team_id) VALUES (%s, %s)", (cs_id, tid))
            kickoff = datetime(2026, 4, 1, 15, 0, tzinfo=timezone.utc)
            mid = 9449500
            for rnd in range(1, 23):
                for i in range(0, 12, 2):
                    h, a = team_ids[(i + rnd) % 12], team_ids[(i + 1 + rnd) % 12]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 1, 0, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=rnd * 5)).date(), kickoff + timedelta(days=rnd * 5), h, a),
                    )
            for rnd in range(1, 11):
                for i in range(0, 6, 2):
                    h, a = team_ids[(i + rnd) % 6], team_ids[(i + 1 + rnd) % 6]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 2, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )
            for rnd in range(1, 6):
                for i in range(0, 6, 2):
                    h, a = team_ids[6 + ((i + rnd) % 6)], team_ids[6 + ((i + 1 + rnd) % 6)]
                    mid += 1
                    self.db.execute(
                        """INSERT INTO core.matches(id, competition_season_id, season_id, match_date, kickoff_at, status,
                             home_team_id, away_team_id, home_score, away_score, source)
                           VALUES (%s, %s, 2026, %s, %s, 'finished', %s, %s, 1, 1, 'pitchapi')""",
                        (mid, cs_id, (kickoff + timedelta(days=140 + rnd * 4)).date(), kickoff + timedelta(days=140 + rnd * 4), h, a),
                    )
            # Seed legacy pre-159 rank-conflicted prod rows under stage IS NULL (played=32 for top 6, played=27 for bottom 6, duplicate position=1!)
            for idx, tid in enumerate(team_ids):
                pos = (idx % 6) + 1
                played = 32 if idx < 6 else 27
                pts = 60 - idx * 3
                self.db.execute(
                    """INSERT INTO core.standings_official(competition_season_id, stage, group_name, team_id, position,
                         played, won, drawn, lost, goals_for, goals_against, points, source, as_of)
                       VALUES (%s, NULL, NULL, %s, %s, %s, 10, 5, 5, 30, 20, %s, 'sportscore', %s)""",
                    (cs_id, tid, pos, played, pts, NOW - timedelta(days=1)),
                )

        # Poll 1: self-heals legacy corrupted rows cleanly!
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome_heal = sources.run_due(collect, lambda _: json.loads(json.dumps(VEIKKAUS_WIDGET)), NOW - timedelta(hours=4), names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome_heal, "ok")

        # Poll 2: a regressed played count (22 -> 20) on healthy stored regular rows MUST still fail with PLAYED_DECREASED!
        regressed = json.loads(json.dumps(VEIKKAUS_WIDGET))
        regressed["tables"][0]["rows"][0]["p"] = 20
        regressed["tables"][0]["rows"][0]["l"] = max(0, regressed["tables"][0]["rows"][0]["l"] - 2)
        with connect_local(DSN) as collect:
            collect.execute("SET ROLE vega_collect")
            with patch.object(sportscore, "scopes", lambda _: {f"standings:{key}": sportscore.PERIOD}):
                outcome_reg = sources.run_due(collect, lambda _: regressed, NOW, names={"sportscore"})[("sportscore", f"standings:{key}")]
        self.assertEqual(outcome_reg, "PLAYED_DECREASED")
        # Healthy stored regular row for the 1st club must still have played=22 (untouched!)
        stored_p = self.db.execute(
            "SELECT played FROM core.standings_official WHERE competition_season_id = %s AND stage = 'regular' AND position = 1",
            (cs_id,),
        ).fetchone()[0]
        self.assertEqual(stored_p, 22)


if __name__ == "__main__":
    unittest.main()
