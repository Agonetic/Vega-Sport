"""Verification tests for GitHub #467 Lot A: rewiring Score Agonetic role readers from agg.player_power to agg.player_level.

Covers:
1. Offline registration & static cleanliness (migration 243 registered in open_matchday_restore and test_deploy_migrations,
   offline lock_timeout contract, zero remaining agg.player_power references in the 5 rewired worker modules).
2. PostgreSQL 18 DB verification:
   - All 7 rewired api.* views/functions work cleanly as vega_read when agg.player_power is completely empty.
   - Bidirectional EXCEPT ALL parity against the former agg.player_power queries when both tables agree.
   - ops.data_sources tracks agg.player_level (and no longer agg.player_power) for all 7 api.* objects.
   - All 5 rewired worker modules (probable, actions, team_fit, embedding, returns) read agg.player_level with empty
     agg.player_power, and probable._facts_digest() changes on agg.player_level.position edits.
   - EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) confirms 0 Temp Written Blocks and Index / Index-Only Scan usage of
     agg.player_level(player_id, season_id DESC) INCLUDE (position) (player_level_player_season).
"""

from __future__ import annotations

from datetime import datetime, timezone
import os
from pathlib import Path
import re
import sys
import unittest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "tests"))

from prerequisites import required  # noqa: E402
from template_base import fresh  # noqa: E402

try:
    import psycopg
except ImportError:
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN") or os.environ.get("VEGA_V2_TEST_DSN")
MIGRATION = "243_score_vega_role_readers.sql"
REWIRED_API_RELATIONS = (
    "api.player_season_roles",
    "api.player_embedding_people",
    "api.team_absence_players",
    "api.match_absence_players",
    "api.player_physical_matches",
    "api.competition_physical_peers",
    "api.player_pass_share",
)


def _walk_plan(node):
    yield node
    for child in node.get("Plans") or ():
        yield from _walk_plan(child)


def _max_temp_written(plan):
    return max((int(n.get("Temp Written Blocks") or 0) for n in _walk_plan(plan)), default=0)


class OfflineScoreVegaRoleReadersTest(unittest.TestCase):
    def test_migration_243_registered_and_offline_locked(self):
        path = ROOT / "backend" / "sql" / MIGRATION
        self.assertTrue(path.is_file(), f"missing {path}")
        sql = path.read_text(encoding="utf-8")
        self.assertIsNone(
            re.search(r"^\s*--\s*vega:online\b", sql, re.M),
            "migration creates an index on pre-existing agg.player_level",
        )
        self.assertIn("SET LOCAL lock_timeout = '3s';", sql)
        self.assertIn("player_level_player_season", sql)
        restore_src = (ROOT / "backend" / "vega" / "open_matchday_restore.py").read_text(encoding="utf-8")
        self.assertIn(f'"{MIGRATION}"', restore_src)
        if psycopg is not None:
            from vega import open_matchday_restore

            self.assertIn(MIGRATION, open_matchday_restore.REVIEWED_SCHEMAS)
        deploy_src = (ROOT / "backend" / "tests" / "test_deploy_migrations.py").read_text(encoding="utf-8")
        self.assertIn(f'"{MIGRATION}"', deploy_src)

    def test_rewired_worker_modules_do_not_reference_player_power(self):
        for rel in ("probable.py", "actions.py", "team_fit.py", "embedding.py", "returns.py"):
            src = (ROOT / "backend" / "vega" / rel).read_text(encoding="utf-8")
            with self.subTest(module=rel):
                self.assertNotIn("agg.player_power", src)
        for rel in ("probable.py", "actions.py"):
            src = (ROOT / "backend" / "vega" / rel).read_text(encoding="utf-8")
            with self.subTest(module=rel):
                self.assertNotIn("agg.power_runs", src)


@required(DSN and psycopg, "requires a disposable local DB (VEGA_V2_TEST_DSN) and psycopg")
class Pg18ScoreVegaRoleReadersTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.db = fresh(DSN)
        cls._seed()

    @classmethod
    def tearDownClass(cls):
        cls.db.execute("DROP SCHEMA IF EXISTS ml_shadow, api, ops, agg, core CASCADE")
        cls.db.close()

    @classmethod
    def _seed(cls):
        x = cls.db.execute
        x("INSERT INTO core.countries(code) VALUES ('FRA') ON CONFLICT DO NOTHING")
        x("INSERT INTO core.seasons(id, label) VALUES (2024, '2024/2025'), (2025, '2025/2026') ON CONFLICT DO NOTHING")
        x("SELECT core.ensure_season_partitions(2024)")
        x("SELECT core.ensure_season_partitions(2025)")
        x("INSERT INTO core.competitions(id, name, country_code, kind) VALUES (1, 'Ligue 1', 'FRA', 'league')")
        x("INSERT INTO core.competition_seasons(id, competition_id, season_id, native_label) VALUES (1, 1, 2025, '2025/2026')")
        x(
            """INSERT INTO core.teams(id, name, country_code, is_national)
               VALUES (1, 'Olympique Alpha', 'FRA', false),
                      (2, 'Stade Beta', 'FRA', false)"""
        )
        # Team 1 has a PitchAPI key; Team 2 is Agonetic-native (tests t_v* fallback parity in player_embedding_people).
        x(
            """INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id)
               VALUES ('team', 'pitchapi', 't_alpha1', 1),
                      ('team', 'transfermarkt', '583', 1)"""
        )
        # Players 1..40: player 1 has PitchAPI + Transfermarkt keys, player 2 is Agonetic-native on Team 2,
        # player 3 has team_id IS NULL in agg.player_level, player 4 is a goalkeeper.
        x("INSERT INTO core.players(id, name) SELECT g, 'Player ' || g FROM generate_series(1, 40) g")
        x(
            """INSERT INTO core.provider_ids(entity_type, provider, provider_key, entity_id)
               VALUES ('player', 'pitchapi', 'p_play01', 1),
                      ('player', 'transfermarkt', '9101', 1),
                      ('player', 'transfermarkt', '9102', 2)"""
        )
        x(
            """INSERT INTO core.matches(id, competition_season_id, season_id, source, status, home_team_id, away_team_id,
                 home_score, away_score, match_date, kickoff_at)
               VALUES (100, 1, 2025, 'pitchapi', 'finished', 1, 2, 2, 1, '2025-10-10', '2025-10-10T19:00:00Z'),
                      (101, 1, 2025, 'pitchapi', 'finished', 2, 1, 0, 1, '2025-10-17', '2025-10-17T19:00:00Z')"""
        )
        # Elo run + league_levels (for api.player_pass_share and actions.refresh).
        elo_run = x(
            "INSERT INTO agg.power_runs(kind, method_version, status) VALUES ('elo', 'test-elo', 'published') RETURNING id"
        ).fetchone()[0]
        x(
            "INSERT INTO agg.league_levels(competition_id, entry_level, level, teams, links, linked, run_id) VALUES (1, 1600, 1600, 18, 10, true, %s)",
            (elo_run,),
        )
        # Level runs for 2024 and 2025; agg.player_power stays completely empty!
        run_24 = x(
            "INSERT INTO agg.level_runs(season_id, version, status, players, settings) VALUES (2024, 'score-vega-v11.1', 'published', 2, '{}') RETURNING id"
        ).fetchone()[0]
        run_25 = x(
            "INSERT INTO agg.level_runs(season_id, version, status, players, settings) VALUES (2025, 'score-vega-v11.1', 'published', 40, '{}') RETURNING id"
        ).fetchone()[0]
        # Player 1 changed position between 2024 ('winger') and 2025 ('centre_forward') to verify latest-season DESC ordering.
        x(
            """INSERT INTO agg.player_level(season_id, player_id, position, team_id, universe, eligible, linked, minutes,
                 level, own, blocks, starts, club, start_share, club_level, score, rank, position_rank, run_id)
               VALUES (2024, 1, 'winger', 1, 'men', true, true, 1800, 10, 6, 4, 2, 4, 0.8, 0.4, 72.0, 1, 1, %s),
                      (2024, 2, 'full_back', 2, 'men', true, true, 1600, 5, 3, 2, 1, 2, 0.7, 0.2, 61.0, 2, 1, %s)""",
            (run_24, run_24),
        )
        for g in range(1, 41):
            pos = "centre_forward" if g == 1 else "central_midfielder" if g == 2 else "winger" if g == 3 else "goalkeeper" if g == 4 else "centre_back"
            team_id = None if g == 3 else (1 if g % 2 == 1 else 2)
            score = 80.5 - g * 0.5
            x(
                """INSERT INTO agg.player_level(season_id, player_id, position, team_id, universe, eligible, linked, minutes,
                     level, own, blocks, starts, club, start_share, club_level, score, rank, position_rank, run_id)
                   VALUES (2025, %s, %s, %s, 'men', true, true, 1200, 12, 8, 5, 3, 4, 0.8, 0.3, %s, %s, %s, %s)""",
                (g, pos, team_id, score, g, g, run_25),
            )
        # Embeddings for players 1, 2, 3, 5 (player 5 has role, player 3 has NULL team_id).
        x("INSERT INTO agg.embedding_models(season_id, version, players, statistics, variance_kept) VALUES (2025, 'test-v1', 4, 10, 0.9)")
        for pid in (1, 2, 3, 5):
            x(
                """INSERT INTO agg.player_embeddings(season_id, player_id, minutes, women, e1, e2, e3, e4, e5, e6, e7, e8, e9, e10)
                   VALUES (2025, %s, 900, false, 0.1, 0.2, 0, 0, 0, 0, 0, 0, 0, 0)""",
                (pid,),
            )
        # Transfermarkt squad & reads for team_absence_players / match_absence_players.
        x(
            """INSERT INTO core.provider_squads(provider, club_key, season_year, player_key, read_on)
               VALUES ('transfermarkt', '583', 2025, '9101', current_date),
                      ('transfermarkt', '583', 2025, '9102', current_date)"""
        )
        x(
            """INSERT INTO ops.transfermarkt_reads(kind, provider_key, priority, next_due_at, read_at)
               VALUES ('injuries', '9101', 1, now() + interval '1 day', now()),
                      ('suspensions', '9101', 1, now() + interval '1 day', now()),
                      ('injuries', '9102', 1, now() + interval '1 day', now()),
                      ('suspensions', '9102', 1, now() + interval '1 day', now())"""
        )
        # Physical tracking stats & pass network edges for players 1 and 2 on matches 100 and 101.
        for mid in (100, 101):
            x(
                """INSERT INTO core.player_match_stats(season_id, match_id, team_id, player_id, minutes_played,
                     distance_m, running_m, sprinting_m, walking_m, sprints, top_speed_kmh)
                   VALUES (2025, %s, 1, 1, 90, 10500, 1600, 300, 4100, 14, 33.2),
                          (2025, %s, 2, 2, 90, 11200, 1800, 280, 4000, 12, 31.8)""",
                (mid, mid),
            )
            x(
                """INSERT INTO core.pass_network_edges(season_id, match_id, team_id, from_player_id, to_player_id, passes)
                   VALUES (2025, %s, 1, 1, 5, 12),
                          (2025, %s, 1, 5, 1, 9),
                          (2025, %s, 2, 2, 6, 15)""",
                (mid, mid, mid),
            )
        # Season stats for actions.refresh (player 1 outfield, player 4 goalkeeper).
        x(
            """INSERT INTO agg.player_season_stats(player_id, team_id, competition_season_id, season_id, appearances, starts, minutes,
                 adv_vaep_total_sum, adv_vaep_total_min, adv_vaep_offensive_sum, adv_vaep_offensive_min,
                 adv_vaep_defensive_sum, adv_vaep_defensive_min, adv_pv_total_sum, adv_pv_total_min,
                 adv_pv_offensive_sum, adv_pv_offensive_min, adv_pv_defensive_sum, adv_pv_defensive_min,
                 adv_xt_total_sum, adv_xt_total_min)
               VALUES (1, 1, 1, 2025, 10, 10, 900, 4.0, 900, 5.0, 900, -1.0, 900, 3.0, 900, 3.0, 900, 0.0, 900, 2.0, 900),
                      (4, 2, 1, 2025, 10, 10, 900, 8.0, 900, 8.0, 900, 0.0, 900, 6.0, 900, 6.0, 900, 0.0, 900, 4.0, 900)"""
        )

    def test_1_all_seven_api_views_and_functions_work_with_empty_player_power(self):
        x = self.db.execute
        self.assertEqual(x("SELECT count(*) FROM agg.player_power").fetchone()[0], 0)
        x("SET ROLE vega_read")
        try:
            self.assertEqual(
                x("SELECT season_id, player_key, role FROM api.player_season_roles WHERE player_key = 1 ORDER BY season_id").fetchall(),
                [(2024, 1, "winger"), (2025, 1, "centre_forward")],
            )
            emb = x(
                """SELECT player_key, player_id, role, team_id, team, score
                   FROM api.player_embedding_people WHERE season_id = 2025 AND player_key IN (1, 2, 3) ORDER BY player_key"""
            ).fetchall()
            self.assertEqual(
                emb,
                [
                    (1, "p_play01", "centre_forward", "t_alpha1", "Olympique Alpha", 80.0),
                    (2, "p_v0000002", "central_midfielder", "t_v0000002", "Stade Beta", 79.5),
                    (3, "p_v0000003", "winger", None, None, 79.0),
                ],
            )
            self.assertEqual(
                x("SELECT player_key, role FROM api.team_absence_players WHERE team_key = 1 ORDER BY player_key").fetchall(),
                [(1, "centre_forward"), (2, "central_midfielder")],
            )
            self.assertEqual(
                x("SELECT player_key, role FROM api.match_absence_players WHERE match_key = 100 AND side = 'home' ORDER BY player_key").fetchall(),
                [(1, "centre_forward"), (2, "central_midfielder")],
            )
            self.assertEqual(
                x("SELECT match_id, role FROM api.player_physical_matches(2025::smallint, 1) ORDER BY match_id").fetchall(),
                [(100, "centre_forward"), (101, "centre_forward")],
            )
            self.assertEqual(
                x("SELECT player_id, role FROM api.competition_physical_peers(2025::smallint, 1) ORDER BY player_id").fetchall(),
                [(1, "centre_forward"), (2, "central_midfielder")],
            )
            self.assertEqual(
                x("SELECT player_id, role FROM api.player_pass_share(2025::smallint, 1) ORDER BY player_id").fetchall(),
                [(1, "centre_forward"), (2, "central_midfielder"), (5, "centre_back"), (6, "centre_back")],
            )
        finally:
            x("RESET ROLE")

    def test_2_bidirectional_except_all_parity_against_legacy_player_power_queries(self):
        x = self.db.execute
        with self.db.transaction(force_rollback=True):
            # Populate agg.player_power with identical (season, player, position->role, team_id, score) to verify exact SQL parity.
            pr24 = x(
                "INSERT INTO agg.power_runs(kind, season_id, method_version, status) VALUES ('players', 2024, 'parity', 'published') RETURNING id"
            ).fetchone()[0]
            pr25 = x(
                "INSERT INTO agg.power_runs(kind, season_id, method_version, status) VALUES ('players', 2025, 'parity', 'published') RETURNING id"
            ).fetchone()[0]
            x(
                """INSERT INTO agg.player_power(season_id, player_id, role, team_id, matches, minutes, total, rate, eligible, score, run_id)
                   SELECT season_id, player_id, position, team_id, 10, minutes::int, 1, 0.1, true, score,
                          CASE WHEN season_id = 2024 THEN %s ELSE %s END
                   FROM agg.player_level""",
                (pr24, pr25),
            )
            pairs = {
                "api.player_season_roles": (
                    "SELECT season_id, player_key, role FROM api.player_season_roles",
                    "SELECT season_id, player_id AS player_key, role FROM agg.player_power",
                ),
                "api.player_embedding_people": (
                    "SELECT season_id, player_key, player_id, name, image_url, minutes, role, team_id, team, score FROM api.player_embedding_people",
                    """SELECT e.season_id, e.player_id AS player_key, api.public_id('player', e.player_id) AS player_id, p.name,
                         ph.source_url AS image_url, e.minutes, w.role, api.public_id('team', w.team_id) AS team_id, t.name AS team,
                         w.score::numeric::float8 AS score
                       FROM agg.player_embeddings e
                       JOIN core.players p ON p.id = e.player_id
                       LEFT JOIN core.assets ph ON ph.id = p.photo_asset_id
                       LEFT JOIN agg.player_power w ON w.season_id = e.season_id AND w.player_id = e.player_id
                       LEFT JOIN core.teams t ON t.id = w.team_id""",
                ),
                "api.team_absence_players": (
                    "SELECT team_key, player_key, role FROM api.team_absence_players",
                    """SELECT t.team_key, t.player_key,
                         (SELECT w.role FROM agg.player_power w WHERE w.player_id = t.player_key ORDER BY w.season_id DESC LIMIT 1)
                       FROM api.team_absence_players t""",
                ),
                "api.match_absence_players": (
                    "SELECT match_key, side, player_key, role FROM api.match_absence_players",
                    """SELECT m.match_key, m.side, m.player_key,
                         (SELECT w.role FROM agg.player_power w WHERE w.player_id = m.player_key ORDER BY w.season_id DESC LIMIT 1)
                       FROM api.match_absence_players m""",
                ),
                "api.player_physical_matches": (
                    "SELECT * FROM api.player_physical_matches(2025::smallint, 1)",
                    """SELECT s.match_id, cs.competition_id, co.name, m.match_date, o.name, pp.role,
                         s.minutes_played::integer, s.distance_m::float8, s.running_m::float8, s.sprinting_m::float8, s.sprints::integer,
                         CASE WHEN s.top_speed_kmh <= 38 AND s.minutes_played >= 20 THEN s.top_speed_kmh::float8 END,
                         s.walking_m::float8
                       FROM core.player_match_stats s
                       JOIN core.matches m ON m.season_id = s.season_id AND m.id = s.match_id AND m.status = 'finished'
                       JOIN core.competition_seasons cs ON cs.id = m.competition_season_id
                       JOIN core.competitions co ON co.id = cs.competition_id
                       LEFT JOIN core.teams o ON o.id = CASE WHEN m.home_team_id = s.team_id THEN m.away_team_id ELSE m.home_team_id END
                       LEFT JOIN agg.player_power pp ON pp.season_id = s.season_id AND pp.player_id = s.player_id
                       WHERE s.season_id = 2025::smallint AND s.player_id = 1 AND s.distance_m IS NOT NULL AND s.minutes_played > 0""",
                ),
                "api.competition_physical_peers": (
                    "SELECT * FROM api.competition_physical_peers(2025::smallint, 1)",
                    """SELECT p.player_id, pp.role, p.matches, p.minutes, p.distance_m, p.running_m, p.sprinting_m,
                         p.sprints, p.top_speed_kmh, p.tracked, p.finished, p.walking_m
                       FROM api.competition_physical_peers(2025::smallint, 1) p
                       LEFT JOIN agg.player_power pp ON pp.season_id = 2025::smallint AND pp.player_id = p.player_id""",
                ),
                "api.player_pass_share": (
                    "SELECT * FROM api.player_pass_share(2025::smallint, 1)",
                    """SELECT p.competition_name, p.player_id, pp.role, p.networks, p.received, p.total
                       FROM api.player_pass_share(2025::smallint, 1) p
                       LEFT JOIN agg.player_power pp ON pp.season_id = 2025::smallint AND pp.player_id = p.player_id""",
                ),
            }
            for name, (new_q, old_q) in pairs.items():
                with self.subTest(relation=name):
                    diff = x(
                        f"WITH a AS ({new_q}), b AS ({old_q}) (TABLE a EXCEPT ALL TABLE b) UNION ALL (TABLE b EXCEPT ALL TABLE a)"
                    ).fetchall()
                    self.assertEqual(diff, [], f"parity mismatch on {name}: {diff}")

    def test_3_ops_data_sources_tracks_player_level_not_player_power(self):
        rows = self.db.execute(
            "SELECT relation, array_agg(source ORDER BY source) FROM ops.data_sources WHERE relation = ANY(%s) GROUP BY 1",
            (list(REWIRED_API_RELATIONS),),
        ).fetchall()
        sources = dict(rows)
        for rel in REWIRED_API_RELATIONS:
            with self.subTest(relation=rel):
                self.assertIn(rel, sources)
                self.assertIn("agg.player_level", sources[rel])
                self.assertNotIn("agg.player_power", sources[rel])

    def test_4_five_worker_modules_read_player_level_with_empty_player_power(self):
        from vega import actions, embedding, probable, returns, team_fit

        x = self.db.execute
        self.assertEqual(x("SELECT count(*) FROM agg.player_power").fetchone()[0], 0)
        # 1. probable.MAIN_ROLES, read into probable's fingerprint: a changed agg.player_level.position changes it
        self.assertEqual(
            dict(x(probable.MAIN_ROLES, ([1, 2, 4],)).fetchall()),
            {1: "centre_forward", 2: "central_midfielder", 4: "goalkeeper"},
        )
        with self.db.transaction(force_rollback=True):
            def digest():
                now = datetime(2025, 9, 1, tzinfo=timezone.utc)
                scope = probable.Scope([1], [now.date()], [], [], [], [1, 2, 4])
                return probable._facts_digest(probable._facts(self.db, now, [], scope), scope, now.date())

            before = digest()
            self.assertEqual(digest(), before)
            x("UPDATE agg.player_level SET position = 'winger' WHERE season_id = 2025 AND player_id = 1")
            self.assertNotEqual(digest(), before, "a changed agg.player_level.position must change the facts' digest")
        # 2. actions.pending + actions.refresh
        self.assertEqual(actions.pending(self.db), [2025, 2024])
        try:
            self.assertEqual(actions.refresh(self.db, 2025), (1, 0))
            self.assertEqual(
                x("SELECT player_id, role FROM agg.player_action_values WHERE season_id = 2025").fetchall(),
                [(1, "centre_forward")],
            )
            self.assertEqual(actions.pending(self.db), [2024])
        finally:
            x("DELETE FROM agg.player_action_values")
            x("DELETE FROM agg.action_value_runs")
        # 3. team_fit._ROLES
        tf_roles = {pid: (pos, univ) for pid, pos, univ in x(team_fit._ROLES, {"season": 2025}).fetchall()}
        self.assertEqual(tf_roles[1], ("centre_forward", "men"))
        self.assertEqual(tf_roles[4], ("goalkeeper", "men"))
        # 4. embedding.refresh classifies goalkeeper vs outfield subspace strictly from agg.player_level
        with self.db.transaction(force_rollback=True):
            # Mark players 21..32 as goalkeepers (12 GKs) and seed 14 varying stats on players 9..32 (12 outfield + 12 GK).
            x("UPDATE agg.player_level SET position = 'goalkeeper' WHERE season_id = 2025 AND player_id BETWEEN 21 AND 32")
            stat_keys = [
                "goals", "assists", "total_shots", "shots_on_target", "accurate_passes", "touches", "tackles",
                "interceptions", "clearances", "recoveries", "duels_won", "duels_lost", "dribbles_succeeded", "chances_created",
            ]
            cols = ", ".join(f"{k}_sum, {k}_min" for k in stat_keys)
            vals = ", ".join(f"((g * {i + 3}) % 17 + 1), 900" for i in range(len(stat_keys)))
            x(
                f"""INSERT INTO agg.player_season_stats(player_id, team_id, competition_season_id, season_id, appearances, starts, minutes, {cols})
                    SELECT g, 1, 1, 2025, 10, 10, 900, {vals}
                    FROM generate_series(9, 32) g"""
            )
            saved_min = embedding.MIN_PLAYERS
            embedding.MIN_PLAYERS = 10
            try:
                placed = embedding.refresh(self.db, 2025)
            finally:
                embedding.MIN_PLAYERS = saved_min
            self.assertEqual(placed, 24)
            subs = dict(x("SELECT player_id, subspace FROM agg.player_embeddings WHERE season_id = 2025").fetchall())
            self.assertEqual({p for p, s in subs.items() if s == "goalkeeper"}, set(range(21, 33)))
            self.assertEqual({p for p, s in subs.items() if s == "outfield"}, set(range(9, 21)))
        # 5. returns.ROLES picks latest season position
        ret_roles = dict(x(returns.ROLES).fetchall())
        self.assertEqual(ret_roles[1], "centre_forward")
        self.assertEqual(ret_roles[2], "central_midfielder")

    def test_5_explain_analyze_covering_index_and_zero_temp_spill(self):
        from vega import probable, returns

        x = self.db.execute
        idx = x(
            "SELECT indexdef FROM pg_indexes WHERE schemaname = 'agg' AND tablename = 'player_level' AND indexname = 'player_level_player_season'"
        ).fetchone()
        self.assertIsNotNone(idx, "missing covering index agg.player_level_player_season")
        # Ensure visibility map is fresh for Index-Only Scans (VACUUM cannot run inside a transaction block).
        with psycopg.connect(DSN, autocommit=True) as vac:
            vac.execute("VACUUM ANALYZE agg.player_level")

        queries = (
            ("probable.MAIN_ROLES", probable.MAIN_ROLES, ([1, 2, 4],)),
            ("returns.ROLES", returns.ROLES, ()),
            (
                "absence_lateral_lookup",
                "SELECT w.position AS role FROM agg.player_level w WHERE w.player_id = %s ORDER BY w.season_id DESC LIMIT 1",
                (1,),
            ),
        )
        with self.db.transaction(force_rollback=True):
            # On a 42-row fixture table PG would prefer Seq Scan; disable seqscan to prove index eligibility & zero spill.
            x("SET LOCAL enable_seqscan = off")
            for label, sql, params in queries:
                with self.subTest(query=label):
                    plan = x(f"EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) {sql}", params).fetchone()[0][0]["Plan"]
                    self.assertEqual(_max_temp_written(plan), 0, f"{label} spilled to temp disk: {plan}")
                    idx_nodes = [
                        n for n in _walk_plan(plan) if n.get("Index Name") == "player_level_player_season"
                    ]
                    self.assertTrue(idx_nodes, f"{label} did not use player_level_player_season: {plan}")
                    self.assertTrue(
                        any(n.get("Node Type") in ("Index Only Scan", "Index Scan") for n in idx_nodes),
                        f"{label} unexpected scan type: {idx_nodes}",
                    )


if __name__ == "__main__":
    unittest.main()
