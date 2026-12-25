"""Offline guardrail regressions and PostgreSQL 18 schema invariants.

PR 503 failure modes:
* An earlier revoke, an unrelated privilege or a different grantee can mask a later SELECT.
  Check partial and complete revocations across table lists, schema grants and migration files.
* A table-only ACL check can miss a column grant, PUBLIC or a transitive service membership.
  Check the migrated allowlists, inject leaks under rollback and connect as actual logins.
* Membership (including SET without INHERIT) and future default grants can bypass a
  table ACL replay. Test quoted role lists, both migration orders and safe revokes.
* A service login can acquire odds independently of its group. Exercise the exact
  provisioned names, including a direct ACL, a helper and the evaluator group.
* Quoted case and object type matter. A similarly named table or a list of functions must
  have no effect on a protected table's grants.
* A bare name can grant the same table as a qualified name. A reset, a local
  setting, a rolled-back revoke or an ambiguous path must never erase a leak.
* A file-wide exemption can hide new, changed or duplicated SQL under the same worker rule.
* The observation collector must never inherit the registry, core or odds. Identity
  columns need no sequence privileges. Only the two observation tables may be appended.
* A writer may append operational evidence but cannot insert issues or edit experiments.
  Keep the two controlled entry points distinct, including for inherited service logins.
* The receipt verifier must only mirror authenticated archive bytes. Check that it
  has neither the composite admission overload nor access to signing keys or odds.
* Scouting evidence can be read by inference. Observed market context must never
  reach inference, including through column grants or inherited service roles.
"""

from __future__ import annotations

import os
import re
import sys
import tempfile
import unittest
from pathlib import Path
from urllib.parse import urlparse
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "backend" / "ci"))

import db_guardrails  # noqa: E402

try:
    import psycopg
except ImportError:  # pragma: no cover - offline runs without psycopg
    psycopg = None

DSN = os.environ.get("VEGA_V2_AGG_TEST_DSN")

INFERENCE = "vega_ml_inference"
WRITER = "vega_ml_writer"
ADMIN = "vega_ml_release_admin"
EVALUATOR = "vega_ml_evaluator"
COLLECTOR = "vega_ml_observation_collector"
VERIFIER = "vega_ml_receipt_verifier"
ZERO_ODDS_ROLES = (INFERENCE, WRITER, ADMIN, COLLECTOR, VERIFIER)
ODDS = "core.match_odds"
FOOTBALLDATA = "core.footballdata_matches"
MARKET_ODDS = "core.market_odds"
REGISTRY = {
    "ml_shadow.model_releases", "ml_shadow.release_artifacts",
    "ml_shadow.release_gate_results", "ml_shadow.release_events",
}
SNAPSHOTS = {"ml_shadow.input_snapshots", "ml_shadow.snapshot_sources"}
OPTA = {"ml_shadow.current_opta_players", "ml_shadow.opta_identity_mappings"}
OBSERVATIONS = {"ml_shadow.fixture_schedule_revisions", "ml_shadow.lineup_observations"}
EXPERIMENTS = {"ml_shadow.forecast_experiments"}
OPERATIONS = {
    "ml_shadow.forecast_opportunities", "ml_shadow.forecast_attempts", "ml_shadow.forecast_opportunity_events",
}
LEDGER = EXPERIMENTS | OPERATIONS | {"ml_shadow.forecast_issues"}
SETTLEMENT = {
    "ml_shadow.match_outcomes", "ml_shadow.forecast_evaluations",
    "ml_shadow.forecast_benchmark_odds", "ml_shadow.forecast_benchmark_predictions",
}
REFERENCES = {
    "ml_shadow.input_teams", "ml_shadow.input_players", "ml_shadow.input_competitions",
    "ml_shadow.input_competition_seasons", "ml_shadow.input_seasons",
}
OPTA_KEYS = {"ml_shadow.input_opta_ids", "ml_shadow.input_fixtures"}
EXPORT_VIEWS = OPTA_KEYS | {"ml_shadow.input_source_calendars", "ml_shadow.input_opta_actions", "ml_shadow.input_opta_squads",
                           "ml_shadow.input_v4", "ml_shadow.input_rates", "ml_shadow.input_usuals"}
LEM_FACTS = {
    "ml_shadow.shot_predictions", "ml_shadow.ingestion_exclusions", "ml_shadow.goalkeeper_match_evidence",
    "ml_shadow.goalkeeper_profiles", "ml_shadow.player_contributions", "ml_shadow.representation_snapshots",
    "ml_shadow.representation_contributions", "ml_shadow.similarity_neighbors", "ml_shadow.live_probability_checkpoints",
}
LEM = LEM_FACTS | {"ml_shadow.lem_import_runs"}
M3 = {"ml_shadow.decision_reports", "ml_shadow.decision_dimensions", "ml_shadow.repertoire_profiles"}
SCOUTING = {"ml_shadow.scouting_profiles", "ml_shadow.player_ability_candidates"}
MARKET = "ml_shadow.player_market_context"
ATOMIC = "ml_shadow.scouting_atomic_contributions"
ENGINE = "ml_shadow.decision_engine_receipts"
READABLE = {
    INFERENCE: EXPORT_VIEWS | REGISTRY | SNAPSHOTS | REFERENCES | OBSERVATIONS | LEDGER | LEM | M3 | SCOUTING
               | {"ml_shadow.current_opta_players", ENGINE},
    WRITER: REGISTRY | SNAPSHOTS | REFERENCES | OBSERVATIONS | LEDGER | LEM | M3 | SCOUTING | OPTA
            | {MARKET, ATOMIC, ENGINE, "ml_shadow.forecast_receipt_mirrors"},
    COLLECTOR: OBSERVATIONS | OPTA_KEYS,
    VERIFIER: set(),
    ADMIN: REGISTRY | EXPERIMENTS | {ENGINE},
    EVALUATOR: REGISTRY | SNAPSHOTS | REFERENCES | OBSERVATIONS | LEDGER | LEM | SETTLEMENT
               | SCOUTING | {MARKET, ATOMIC, "core.matches", ODDS, FOOTBALLDATA},
    "vega_read": set(),
    "public": set(),
}

# Each script runs both offline and against the migrated PostgreSQL ACLs, starting with no odds grants.
ODDS_CASES = (
    # PG allows adjacent tokens. A missed grant leaks odds, a missed revoke
    # fails a safe migration, and a procedural SET can invalidate a safe path.
    ('SET LOCAL search_path=core; GRANT SELECT ON TABLE"match_odds"TO"vega_ml_writer"', {(WRITER, ODDS)}),
    ('GRANT SELECT ON core.match_odds TO vega_ml_writer; '
     'REVOKE SELECT ON TABLE"core"."match_odds"FROM"vega_ml_writer"', set()),
    ("SET LOCAL search_path=api; DO $$ BEGIN SET LOCAL SCHEMA 'core'; END $$; "
     "GRANT SELECT ON match_odds TO vega_ml_writer", {(WRITER, ODDS)}),
    ("REVOKE INSERT ON core.match_odds FROM vega_ml_inference; "
     "GRANT SELECT ON core.match_odds TO vega_ml_inference;", {(INFERENCE, ODDS)}),
    ("REVOKE ALL ON core.match_odds FROM vega_ml_inference; "
     "GRANT SELECT ON core.match_odds TO vega_ml_inference;", {(INFERENCE, ODDS)}),
    ("GRANT SELECT ON core.match_odds TO vega_ml_inference; "
     "REVOKE INSERT ON core.match_odds FROM vega_ml_inference;", {(INFERENCE, ODDS)}),
    ("GRANT ALL PRIVILEGES ON TABLE core.match_odds TO vega_ml_release_admin; "
     "REVOKE UPDATE, DELETE, REFERENCES, TRUNCATE, TRIGGER ON core.match_odds FROM vega_ml_release_admin;",
     {(ADMIN, ODDS)}),
    ("GRANT INSERT, UPDATE, DELETE, REFERENCES, TRUNCATE, TRIGGER ON core.match_odds TO vega_ml_writer;", set()),
    ("GRANT INSERT, SELECT ON core.match_odds TO vega_ml_writer; "
     "REVOKE UPDATE, SELECT ON TABLE core.match_odds FROM vega_ml_writer;", set()),
    ('GRANT ALL ON "core"."match_odds", core.footballdata_matches TO "vega_ml_writer", vega_ml_release_admin; '
     "REVOKE ALL PRIVILEGES ON TABLE core.match_odds, core.footballdata_matches FROM vega_ml_writer; "
     "REVOKE SELECT ON core.footballdata_matches FROM vega_ml_release_admin RESTRICT;", {(ADMIN, ODDS)}),
    ("GRANT SELECT ON ALL TABLES IN SCHEMA core TO vega_ml_inference; "
     "REVOKE SELECT ON core.match_odds FROM vega_ml_inference;", {(INFERENCE, FOOTBALLDATA), (INFERENCE, MARKET_ODDS)}),
    ("GRANT SELECT ON core.match_odds TO vega_ml_inference, vega_ml_writer GRANTED BY CURRENT_USER; "
     "REVOKE INSERT ON ALL TABLES IN SCHEMA core FROM vega_ml_inference; "
     "REVOKE ALL ON ALL SEQUENCES IN SCHEMA core FROM vega_ml_writer;",
     {(INFERENCE, ODDS), (WRITER, ODDS)}),
    ("GRANT SELECT ON ALL TABLES IN SCHEMA core TO vega_ml_writer; "
     "REVOKE SELECT ON core.match_odds FROM vega_ml_writer; "
     "REVOKE ALL ON core.footballdata_matches, core.market_odds FROM vega_ml_writer;", set()),
    ("GRANT SELECT ON core.match_odds TO vega_ml_release_admin; "
     "REVOKE SELECT ON ALL TABLES IN SCHEMA core FROM vega_ml_release_admin;", set()),
    ("REVOKE ALL ON core.match_odds, core.footballdata_matches FROM vega_ml_release_admin; "
     "GRANT SELECT ON ALL TABLES IN SCHEMA api, core TO vega_ml_release_admin;",
     {(ADMIN, ODDS), (ADMIN, FOOTBALLDATA), (ADMIN, MARKET_ODDS)}),
    ("GRANT SELECT ON core.match_odds TO vega_ml_writer WITH GRANT OPTION; "
     "REVOKE GRANT OPTION FOR SELECT ON core.match_odds FROM vega_ml_writer;", {(WRITER, ODDS)}),
    ("GRANT SELECT ON core.match_odds TO vega_ml_inference; "
     "REVOKE SELECT (home) ON core.match_odds FROM vega_ml_inference;", {(INFERENCE, ODDS)}),
    ("GRANT SELECT (home, away) ON core.match_odds TO vega_ml_writer; "
     "REVOKE SELECT (away) ON core.match_odds FROM vega_ml_writer;", {(WRITER, ODDS)}),
    ("GRANT SELECT (home) ON core.match_odds TO vega_ml_writer; "
     "REVOKE SELECT ON core.match_odds FROM vega_ml_writer;", set()),
    ('SET LOCAL search_path TO "core"; GRANT SELECT (home) ON TABLE "match_odds" TO vega_ml_inference; '
     'REVOKE SELECT (home) ON core.match_odds FROM vega_ml_inference;', set()),
    ("GRANT SELECT ON core.match_odds TO vega_ml_writer; SELECT pg_catalog.set_config('search_path','core',true); "
     "REVOKE SELECT ON match_odds FROM vega_ml_writer;", set()),
    ("SET search_path=core; GRANT SELECT ON match_odds, footballdata_matches TO vega_ml_writer; "
     "REVOKE ALL ON core.match_odds FROM vega_ml_writer;", {(WRITER, FOOTBALLDATA)}),
)


class StaticDbGuardrailsTest(unittest.TestCase):
    """Offline tests covering M1..M6, W1..W6, and A1..A3 against live repo + synthetic regressions."""

    def test_01_live_repository_passes_all_static_guardrails(self):
        violations = db_guardrails.run_all(ROOT)
        self.assertEqual(violations, [], "\n".join(v.format() for v in violations))

    def test_02_ci_workflow_and_agent_docs_wire_db_guardrails(self):
        ci_yml = (ROOT / ".github/workflows/ci.yml").read_text()
        self.assertIn("python3 backend/ci/db_guardrails.py", ci_yml)

    def test_03_m1_migration_requires_positive_bounded_lock_timeout(self):
        for label, bad_sql in (
            ("missing", "ALTER TABLE core.matches ADD COLUMN demo integer;\n"),
            ("after_ddl", "ALTER TABLE core.matches ADD COLUMN demo integer;\nSET LOCAL lock_timeout = '3s';\n"),
            ("zero", "SET LOCAL lock_timeout = '0';\nALTER TABLE core.matches ADD COLUMN demo integer;\n"),
            ("too_high", "SET LOCAL lock_timeout = '30s';\nALTER TABLE core.matches ADD COLUMN demo integer;\n"),
        ):
            with self.subTest(case=label):
                rules = {v.rule for v in db_guardrails.check_migration_text(f"backend/sql/225_{label}.sql", bad_sql)}
                self.assertIn("M1", rules)

        good_sql = "SET LOCAL lock_timeout = '3s';\nALTER TABLE core.matches ADD COLUMN demo integer;\n"
        self.assertEqual(db_guardrails.check_migration_text("backend/sql/225_good.sql", good_sql), [])

    def test_04_m2_online_migration_blocks_existing_table_ddl_but_allows_new_additive_tables(self):
        for label, bad_sql in (
            ("alter_existing", "-- vega:online\nSET LOCAL lock_timeout='3s';\nALTER TABLE core.matches ADD COLUMN x int;\n"),
            ("blocking_index", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE INDEX idx_x ON core.shots(player_id);\n"),
            ("drop_existing_index", "-- vega:online\nSET LOCAL lock_timeout='3s';\nDROP INDEX core.shots_player_id;\n"),
            ("drop_existing_table", "-- vega:online\nSET LOCAL lock_timeout='3s';\nDROP TABLE agg.player_index;\n"),
            ("drop_before_recreate", "-- vega:online\nSET LOCAL lock_timeout='3s';\nDROP TABLE agg.player_index;\nCREATE TABLE agg.player_index (id int);\n"),
            ("truncate_existing", "-- vega:online\nSET LOCAL lock_timeout='3s';\nTRUNCATE agg.player_index;\n"),
            ("fk_onto_existing", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE TABLE agg.child (mid int REFERENCES core.matches(id));\n"),
            ("if_not_exists_then_index", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE TABLE IF NOT EXISTS core.matches (id int);\nCREATE INDEX idx_m ON core.matches(id);\n"),
            ("partition_of_existing", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE TABLE core.shots_2099 PARTITION OF core.shots FOR VALUES IN (2099);\n"),
            ("attach_existing_child", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE TABLE agg.p (id int) PARTITION BY LIST(id);\nALTER TABLE agg.p ATTACH PARTITION core.team_seasons DEFAULT;\n"),
            ("trigger_on_existing", "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE TRIGGER trg_bad BEFORE INSERT ON core.matches FOR EACH ROW EXECUTE FUNCTION core.fn();\n"),
            ("quoted_existing_table", '-- vega:online\nSET LOCAL lock_timeout=\'3s\';\nALTER TABLE "core"."matches" ADD COLUMN x int;\n'),
        ):
            with self.subTest(case=label):
                rules = {v.rule for v in db_guardrails.check_migration_text(f"backend/sql/225_{label}.sql", bad_sql)}
                self.assertIn("M2", rules, f"expected M2 violation for {label}")

        good_additive = """-- vega:online
SET LOCAL lock_timeout = '3s';
CREATE TABLE agg.new_insights (
  competition_season_id integer NOT NULL,
  team_id integer NOT NULL,
  PRIMARY KEY (competition_season_id, team_id)
) PARTITION BY LIST (competition_season_id);
CREATE TABLE agg.new_insights_2099 PARTITION OF agg.new_insights FOR VALUES IN (2099);
CREATE INDEX new_insights_team ON agg.new_insights(team_id);
CREATE TEMP TABLE scratch_tmp (id int);
CREATE INDEX scratch_tmp_idx ON scratch_tmp(id);
CREATE OR REPLACE FUNCTION core.deferred_demo() RETURNS void
LANGUAGE plpgsql AS $$ BEGIN ALTER TABLE core.matches ADD COLUMN unused int; END $$;
"""
        self.assertEqual(db_guardrails.check_migration_text("backend/sql/225_additive.sql", good_additive), [])

        good_offline = "SET LOCAL lock_timeout = '3s';\nCREATE INDEX idx_matches_test ON core.matches(season_id, id);\n"
        self.assertEqual(db_guardrails.check_migration_text("backend/sql/225_offline.sql", good_offline), [])

    def test_04b_m2_brief_lock_takes_only_what_lasts_an_instant(self):
        """docs/audits/2026-12-25/FAILURE_MODES_BRIEF_LOCK.md, BL8 and BL9."""
        head = "-- vega:brief-lock\nSET LOCAL lock_timeout = '3s';\n"

        def rules(sql):
            return {v.rule for v in db_guardrails.check_migration_text("backend/sql/999_brief.sql", sql)}

        for good in (
            "ALTER TABLE agg.team_power ADD COLUMN women boolean NOT NULL DEFAULT false;",
            "ALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "ALTER TABLE agg.level_runs ADD COLUMN IF NOT EXISTS a numeric(6, 2) DEFAULT -1.5, ADD b text NOT NULL DEFAULT 'none'::text;",
            "ALTER TABLE agg.player_season_stats SET (autovacuum_vacuum_max_threshold = 500, vacuum_index_cleanup = on);",
            "ALTER TABLE agg.player_season_stats RESET (vacuum_index_cleanup);",
            "CREATE INDEX IF NOT EXISTS player_role_scores_cohort_2 ON agg.player_role_scores (cohort_id);",
            "DROP INDEX agg.player_match_grades_match_z;",
            "CREATE TRIGGER t AFTER INSERT ON agg.player_level FOR EACH ROW EXECUTE FUNCTION ops.f();",
            "CREATE TABLE agg.child (match_id integer PRIMARY KEY REFERENCES core.matches(id));",
            "CREATE TABLE agg.fresh (id integer);\nALTER TABLE agg.fresh ADD CONSTRAINT fresh_id CHECK (id > 0);\n"
            "CREATE UNIQUE INDEX fresh_u ON agg.fresh (id);\nINSERT INTO agg.fresh SELECT 1;\nREVOKE ALL ON agg.fresh FROM vega_collect;",
            "CREATE TABLE agg.fresh (id integer) PARTITION BY LIST (id);\nCREATE TABLE agg.fresh_1 PARTITION OF agg.fresh FOR VALUES IN (1);",
            "ALTER TABLE agg.level_runs ADD COLUMN digest text;\nCREATE FUNCTION ops.f() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN UPDATE agg.level_runs SET digest = NULL; RETURN NULL; END $$;\n"
            "REVOKE ALL ON FUNCTION ops.f() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION ops.f() TO vega_calc;\nCREATE TRIGGER t AFTER INSERT ON agg.player_level FOR EACH STATEMENT EXECUTE FUNCTION ops.f();",
            "DROP INDEX agg.player_match_grades_match_z;\nCREATE INDEX player_match_grades_match_z2 ON agg.player_match_grades (match_id);\nCOMMENT ON TABLE agg.player_match_grades IS 'x';",
            "ALTER TABLE agg.player_season_stats SET (fillfactor = 90);\nALTER TABLE agg.player_list_editions SET (fillfactor = 90);\nCREATE OR REPLACE VIEW api.x AS SELECT 1 AS a;",
        ):
            with self.subTest(good):
                self.assertEqual(rules(head + good), set())
        for bad in (
            "ALTER TABLE agg.team_power DROP COLUMN women;",
            "ALTER TABLE agg.team_power ADD COLUMN a integer, DROP COLUMN women;",
            "ALTER TABLE ops.dirty_editions DROP CONSTRAINT dirty_editions_pkey;",
            "ALTER TABLE ops.transfermarkt_reads ADD CONSTRAINT kind_check CHECK (kind <> '');",
            "ALTER TABLE agg.team_power ALTER COLUMN rank TYPE bigint;",
            "ALTER TABLE agg.team_power ALTER COLUMN rank SET NOT NULL;",
            "ALTER TABLE agg.team_power RENAME COLUMN rank TO place;",
            "ALTER TABLE agg.team_power RENAME TO team_strength;",
            "ALTER TABLE agg.team_power ADD COLUMN a integer NOT NULL;",
            "ALTER TABLE agg.team_power ADD COLUMN a uuid DEFAULT gen_random_uuid();",
            "ALTER TABLE agg.team_power ADD COLUMN a timestamptz DEFAULT clock_timestamp();",
            "ALTER TABLE agg.team_power ADD COLUMN a integer GENERATED ALWAYS AS (rank + 1) STORED;",
            "ALTER TABLE agg.team_power ADD COLUMN a bigserial;",
            "ALTER TABLE agg.team_power ADD COLUMN a integer UNIQUE;",
            "ALTER TABLE agg.team_power ADD COLUMN a integer REFERENCES core.matches(id);",
            "ALTER TABLE agg.team_power ADD COLUMN a integer CHECK (a > 0);",
            "CREATE UNIQUE INDEX u ON agg.team_power (rank);",
            "DROP INDEX agg.dated_player_facts_narrow;",  # unique (257): an ON CONFLICT of the previous code may need it
            "DROP INDEX agg.player_match_grades_match_z, agg.dated_player_facts_narrow;",
            "DROP TRIGGER level_digest_insert ON agg.player_level;",
            "DROP TABLE agg.player_index;",
            "TRUNCATE agg.player_index;",
            "CREATE TABLE core.shots_2099 PARTITION OF core.shots FOR VALUES IN (2099);",
            "SET LOCAL transaction_timeout = 0;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "SELECT set_config('transaction_timeout', '0', true);\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "-- vega:online\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            # What a review of 25 December 2026 passed through a list of refusals: only listed statements are taken now.
            "DROP INDEX agg.dated_player_facts_narrow CASCADE;",
            "DROP INDEX agg.player_match_grades_match_z CASCADE;",
            "COMMIT;\nBEGIN;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "BEGIN;\nALTER TABLE agg.level_runs ADD COLUMN digest text;\nCOMMIT;",
            "ROLLBACK;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "RESET ALL;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "RESET lock_timeout;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "SET LOCAL lock_timeout = '10s';\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "SET LOCAL lock_timeout = 0;\nALTER TABLE agg.level_runs ADD COLUMN digest text;",
            "ALTER TABLE agg.level_runs ADD COLUMN digest text;\nUPDATE agg.level_runs SET digest = 'x';",
            "DELETE FROM core.shots;",
            "INSERT INTO agg.level_runs (id) VALUES (1);",
            "CREATE OR REPLACE TRIGGER level_digest_insert AFTER INSERT ON agg.player_level FOR EACH ROW EXECUTE FUNCTION ops.f();",
            "DROP VIEW api.power_clubs;",
            "DROP FUNCTION ops.f();",
            "DROP SCHEMA agg CASCADE;",
            "ALTER VIEW api.power_clubs RENAME COLUMN rank TO place;",
            "REVOKE SELECT ON agg.team_power FROM vega_calc;",
            "CREATE TABLE agg.fresh (id integer);\nREVOKE ALL ON agg.fresh, agg.team_power FROM vega_calc;",
            "LOCK TABLE core.matches IN ACCESS EXCLUSIVE MODE;",
            "REINDEX TABLE core.matches;",
            "CLUSTER core.matches;",
            "REFRESH MATERIALIZED VIEW agg.m;",
            "DO $$ BEGIN EXECUTE 'DROP TABLE core.matches'; END $$;",
            "CREATE TABLE agg.p (id int) PARTITION BY LIST(id);\nALTER TABLE agg.p ATTACH PARTITION core.team_seasons FOR VALUES IN (1);",
            "ALTER TABLE agg.player_season_stats SET (user_catalog_table = true);",
            # A reader holds one while it waits for the other: PostgreSQL cancels it (40P01).
            "ALTER TABLE agg.team_power ADD COLUMN women boolean NOT NULL DEFAULT false;\nCREATE OR REPLACE VIEW api.power_clubs AS SELECT women FROM agg.team_power;",
            "CREATE OR REPLACE VIEW api.power_clubs AS SELECT 1 AS a;\nDROP INDEX agg.player_match_grades_match_z;",
            "ALTER TABLE agg.team_power ADD COLUMN a integer;\nALTER TABLE agg.level_runs ADD COLUMN a integer;",
            "DROP INDEX agg.a_plain_index, agg.another_plain_index;",
        ):
            with self.subTest(bad):
                self.assertIn("M2", rules(head + bad))
        # The other rules hold for it too.
        self.assertIn("M1", rules("-- vega:brief-lock\nALTER TABLE agg.level_runs ADD COLUMN digest text;"))

    def test_05_m3_security_definer_requires_safe_search_path_revoke_and_grant(self):
        for label, bad_sql in (
            (
                "missing_search_path",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE FUNCTION api.fn_bad() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER AS $$ SELECT 1 $$;\nREVOKE ALL ON FUNCTION api.fn_bad() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION api.fn_bad() TO vega_read;\n",
            ),
            (
                "unsafe_pg_temp_first",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE FUNCTION api.fn_bad() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_temp, pg_catalog AS $$ SELECT 1 $$;\nREVOKE ALL ON FUNCTION api.fn_bad() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION api.fn_bad() TO vega_read;\n",
            ),
            (
                "missing_revoke_public",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE FUNCTION api.fn_bad() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;\nGRANT EXECUTE ON FUNCTION api.fn_bad() TO vega_read;\n",
            ),
            (
                "missing_grant_execute",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE FUNCTION api.fn_bad() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;\nREVOKE ALL ON FUNCTION api.fn_bad() FROM PUBLIC;\n",
            ),
            (
                "api_missing_vega_read",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE FUNCTION api.fn_bad() RETURNS integer LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;\nREVOKE ALL ON FUNCTION api.fn_bad() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION api.fn_bad() TO vega_calc;\n",
            ),
            (
                "single_quoted_body_spoof",
                "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE FUNCTION api.fn_sq() RETURNS text LANGUAGE sql SECURITY DEFINER AS 'SELECT ''SET search_path = pg_catalog''';\nREVOKE ALL ON FUNCTION api.fn_sq() FROM PUBLIC;\nGRANT EXECUTE ON FUNCTION api.fn_sq() TO vega_read;\n",
            ),
        ):
            with self.subTest(case=label):
                self.assertIn("M3", {v.rule for v in db_guardrails.check_migration_text(f"backend/sql/225_{label}.sql", bad_sql)})

        good_all = """-- vega:online
SET LOCAL lock_timeout = '3s';
CREATE OR REPLACE FUNCTION api.fn_good() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION api.fn_good() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION api.fn_good() TO vega_read;
CREATE OR REPLACE FUNCTION api.fn_to() RETURNS integer
LANGUAGE sql STABLE SECURITY DEFINER SET search_path TO 'pg_catalog' AS $$ SELECT 1 $$;
REVOKE ALL ON FUNCTION api.fn_to() FROM PUBLIC;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA api TO vega_read;
CREATE OR REPLACE FUNCTION ops.trg_guard() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$ BEGIN RETURN NEW; END; $$;
REVOKE ALL ON FUNCTION ops.trg_guard() FROM PUBLIC;
"""
        self.assertEqual(db_guardrails.check_migration_text("backend/sql/225_goodfn.sql", good_all), [])

    def test_06_m4_api_view_blocks_materialized_cte_and_m5_blocks_core_grant_to_vega_read(self):
        bad_view = "-- vega:online\nSET LOCAL lock_timeout='3s';\nCREATE OR REPLACE VIEW api.bad_shots AS WITH s AS MATERIALIZED (SELECT season_id FROM core.shots) SELECT * FROM s;\n"
        self.assertIn("M4", {v.rule for v in db_guardrails.check_migration_text("backend/sql/225_mat.sql", bad_view)})

        for label, bad_grant in (
            ("single_table", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON core.shots TO vega_read;\n"),
            ("multi_target", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON api.matches, core.shots TO vega_read;\n"),
            ("multi_schema", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON ALL TABLES IN SCHEMA agg, core TO vega_read;\n"),
            ("schema_usage", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT USAGE ON SCHEMA core TO vega_read;\n"),
        ):
            with self.subTest(grant=label):
                self.assertIn("M5", {v.rule for v in db_guardrails.check_migration_text(f"backend/sql/225_{label}.sql", bad_grant)})

        good_fn_grant = "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT EXECUTE ON FUNCTION core.tactical_slot(smallint, text, smallint) TO vega_read;\n"
        self.assertEqual(db_guardrails.check_migration_text("backend/sql/225_fn_grant.sql", good_fn_grant), [])

    def test_07_worker_sql_rules_w1_to_w6_catch_regressions(self):
        # W1: unscoped agg view join + agg.match_scoring missing scope predicates
        bad_w1 = 'TEAM_SQL = "SELECT * FROM core.matches m LEFT JOIN agg.team_match_stats_enriched e ON e.match_id = m.id"'
        self.assertIn("W1", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/calculator.py", bad_w1)})
        calc_src = (ROOT / "backend/vega/calculator.py").read_text()
        mutated_calc = calc_src.replace(
            "  WHERE ms.season_id = %(sid)s\n    AND ms.match_id = ANY(ARRAY(SELECT match_id FROM picked_matches))\n",
            "",
        )
        self.assertNotEqual(mutated_calc, calc_src)
        self.assertIn("W1", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/calculator.py", mutated_calc)})

        # W2: upsert without top-level WHERE IS DISTINCT FROM fails; f-string with _distinct_guard passes
        bad_w2 = 'SQL = "INSERT INTO agg.standings(id, pts) VALUES (1, 3) ON CONFLICT (id) DO UPDATE SET pts = EXCLUDED.pts"'
        self.assertIn("W2", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/calculator.py", bad_w2)})
        bad_w2_set = 'SQL = "INSERT INTO agg.example AS t(id, val) VALUES (1, true) ON CONFLICT (id) DO UPDATE SET val = (t.val IS DISTINCT FROM EXCLUDED.val)"'
        self.assertIn("W2", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/calculator.py", bad_w2_set)})
        good_w2 = 'SQL = f"INSERT INTO agg.example(id, val) VALUES (1, 2) ON CONFLICT (id) DO UPDATE SET val = EXCLUDED.val WHERE {_distinct_guard(\'target\', [\'val\'])}"'
        self.assertEqual(db_guardrails.check_calc_sql_text("backend/vega/calculator.py", good_w2), [])

        # W3: partitioned core table without season_id fails (incl. CTE / UNION leak); season-scoped query passes!
        bad_w3 = 'SQL = "SELECT count(*) FROM core.match_actions WHERE match_id = 1"'
        self.assertIn("W3", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/preview_insights.py", bad_w3)})
        bad_w3_union = 'SQL = "SELECT s.match_id FROM core.shots s UNION ALL SELECT s.match_id FROM core.shots s WHERE s.season_id = %(sid)s"'
        self.assertIn("W3", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/calculator.py", bad_w3_union)})
        good_w3_season_only = 'SQL = "SELECT count(*) FROM core.shots WHERE %(sid)s = season_id"'
        self.assertEqual(db_guardrails.check_calc_sql_text("backend/vega/calculator.py", good_w3_season_only), [])

        # W4: GROUP BY in probable._sheets_signature
        bad_w4 = 'def _sheets_signature(conn, first):\n    return conn.execute("SELECT team_id, count(*) FROM core.lineup_players GROUP BY team_id")\n'
        self.assertIn("W4", {v.rule for v in db_guardrails.check_probable_source("backend/vega/probable.py", bad_w4)})
        # W4: the function renamed, its rule would pass for want of a function to read
        self.assertIn("W4", {v.rule for v in db_guardrails.check_probable_source("backend/vega/probable.py", bad_w4.replace("_sheets_signature", "_other"))})
        bad_w4 = 'def _sheets_signature(conn, first):\n    return conn.execute(f"SELECT team_id, count(*) FROM ({SHEETS}) q GROUP BY team_id")\n'
        self.assertIn("W4", {v.rule for v in db_guardrails.check_probable_source("backend/vega/probable.py", bad_w4)})

        # W5: ungated opta_lineup_details
        pi_src = (ROOT / "backend/vega/preview_insights.py").read_text()
        mutated_pi = pi_src.replace(" WHERE match_source = 'opta'", "")
        self.assertIn("W5", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/preview_insights.py", mutated_pi)})

        # W6: unguarded or inverted self._dirty inside _save_matches_once fails
        store_src = (ROOT / "backend/vega/store.py").read_text()
        mutated_store = store_src.replace('or live_status in ("finished", "awarded")', 'or live_status not in ("finished", "awarded")')
        self.assertIn("W6", {v.rule for v in db_guardrails.check_store_source("backend/vega/store.py", mutated_store)})

    def test_08_read_api_rules_a1_to_a3_catch_regressions_without_comment_false_positives(self):
        comment_only = """
// Replaced EXISTS(SELECT 1 FROM api.match_shots) with LATERAL
const sql = `
  SELECT 1 FROM api.matches m -- formerly FROM core.matches
  LEFT JOIN LATERAL (SELECT 1 FROM api.match_shots sh WHERE sh.match_id=m.id LIMIT 1) s ON true
  WHERE m.id = $1
`;
"""
        self.assertEqual(db_guardrails.check_api_route_source("backend/api/src/routes/demo.mjs", comment_only), [])
        self.assertIn("A1", {v.rule for v in db_guardrails.check_api_route_source("backend/api/src/routes/demo.mjs", "const q = `SELECT EXISTS(SELECT 1 FROM api.match_shots s WHERE s.match_id=w.id)`;")})
        self.assertIn("A2", {v.rule for v in db_guardrails.check_api_route_source("backend/api/src/routes/demo.mjs", "const q = `SELECT id FROM core.matches WHERE season_id=$1`;")})
        self.assertIn("A2", {v.rule for v in db_guardrails.check_api_route_source("backend/api/src/routes/demo.mjs", "const q = `SELECT id FROM ml_shadow.forecast_issues WHERE opportunity_id=$1`;")})
        self.assertIn("A3", {v.rule for v in db_guardrails.check_api_route_source("backend/api/src/routes/home.mjs", "async function homeVersion(r) { return 1; }")})

    def test_09_ml_shadow_guardrails_m5_w2_a2_and_worker_auto_discovery(self):
        # M5 protects ml_shadow from vega_read and reserves odds and evaluation data for the ML evaluator.
        for label, bad_sql in (
            ("vega_read_ml_table", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON ml_shadow.model_releases TO vega_read;\n"),
            ("vega_read_ml_schema", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT USAGE ON SCHEMA ml_shadow TO vega_read;\n"),
            ("inference_odds", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON core.match_odds TO vega_ml_inference;\n"),
            ("inference_eval", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON ml_shadow.forecast_benchmark_odds TO vega_ml_inference;\n"),
            ("inference_bulk_core", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON ALL TABLES IN SCHEMA core TO vega_ml_inference;\n"),
            ("inference_bulk_ml", "-- vega:online\nSET LOCAL lock_timeout='3s';\nGRANT SELECT ON ALL TABLES IN SCHEMA ml_shadow TO vega_ml_inference;\n"),
        ):
            with self.subTest(m5=label):
                self.assertIn("M5", {v.rule for v in db_guardrails.check_migration_text(f"backend/sql/240_{label}.sql", bad_sql)})

        # W2 catches unguarded ml_shadow ON CONFLICT DO UPDATE SET, but permits append-only ON CONFLICT DO NOTHING.
        bad_ml_w2 = 'SQL = "INSERT INTO ml_shadow.demo(id, val) VALUES (1, 2) ON CONFLICT (id) DO UPDATE SET val = EXCLUDED.val"'
        self.assertIn("W2", {v.rule for v in db_guardrails.check_calc_sql_text("backend/vega/ml_demo.py", bad_ml_w2)})
        good_ml_append = 'SQL = "INSERT INTO ml_shadow.demo(id, val) VALUES (1, 2) ON CONFLICT (id) DO NOTHING"'
        self.assertEqual(db_guardrails.check_calc_sql_text("backend/vega/ml_demo.py", good_ml_append), [])

        # Worker auto-discovery scans newly created modules under backend/vega/ without manual registration.
        with tempfile.TemporaryDirectory() as tmp:
            tmp_root = Path(tmp)
            ml_file = tmp_root / "backend/vega/ml_brand_new.py"
            ml_file.parent.mkdir(parents=True, exist_ok=True)
            ml_file.write_text(
                'Q1 = "SELECT * FROM core.shots WHERE match_id = 1"\n'
                'Q2 = "INSERT INTO ml_shadow.demo(id, v) VALUES (1, 2) ON CONFLICT (id) DO UPDATE SET v = EXCLUDED.v"\n'
                'Q3 = "SELECT * FROM agg.team_match_stats_enriched"\n',
                encoding="utf-8",
            )
            found_rules = {v.rule for v in db_guardrails.check_worker_files(tmp_root)}
            self.assertEqual(found_rules, {"W1", "W2", "W3"})

        # Legacy allowlist stays frozen: never exempts W1, calculator, preview_insights, or any ml_/shadow module.
        for path, rules in db_guardrails.LEGACY_WORKER_SQL_ALLOWLIST.items():
            self.assertNotIn("W1", rules, f"W1 must never be allowlisted ({path})")
            self.assertFalse(Path(path).name.startswith("ml_"), f"ml_* modules must never be allowlisted ({path})")
            self.assertNotIn("shadow", path, f"shadow modules must never be allowlisted ({path})")
            self.assertNotIn(path, ("backend/vega/calculator.py", "backend/vega/preview_insights.py"))

    def test_10_m5_tracks_select_in_statement_order_per_grantee_and_relation(self):
        for sql, expected in ODDS_CASES:
            with self.subTest(sql=sql):
                violations = db_guardrails.check_migration_text("backend/sql/240_odds.sql", sql)
                self.assertEqual([v.rule for v in violations], ["M5"] * len(expected), violations)
                for role, table in expected:
                    self.assertTrue(any(role in v.message and table in v.message for v in violations), violations)

    def test_11_m5_tracks_migrations_in_number_order_and_reports_the_surviving_grant(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            sql = root / "backend/sql"
            sql.mkdir(parents=True)
            (sql / "241_close.sql").write_text(
                "REVOKE ALL ON core.match_odds, core.footballdata_matches, core.market_odds FROM vega_ml_inference;")
            (sql / "240_bulk.sql").write_text("GRANT SELECT ON ALL TABLES IN SCHEMA core TO vega_ml_inference;")
            self.assertEqual(db_guardrails.check_migrations(root), [])
            (sql / "242_reopen.sql").write_text(
                'GRANT /* reviewed */ SELECT ON TABLE "core"."match_odds" TO vega_ml_inference;')
            (sql / "243_other.sql").write_text(
                "REVOKE INSERT ON core.match_odds FROM vega_ml_inference; "
                "REVOKE ALL ON ALL TABLES IN SCHEMA core FROM vega_ml_writer;")
            violations = db_guardrails.check_migrations(root)
            self.assertEqual([(v.rule, v.path) for v in violations], [("M5", "backend/sql/242_reopen.sql")])
            self.assertIn(ODDS, violations[0].message)

    def test_m6_a_narrow_grant_to_the_collector_needs_a_revoke(self):
        # 017's default privileges hand every new table of core and ops to the collector: the GRANT alone narrows nothing.
        table = "SET LOCAL lock_timeout = '3s'; CREATE TABLE ops.proofs (id integer);"
        narrow = "GRANT SELECT, INSERT ON ops.proofs TO vega_collect;"
        # A file, and what its author must be told: the rights that stay, or those the wrong order takes back.
        for sql, told in (
            (narrow, "REVOKE DELETE, UPDATE ON ops.proofs FROM vega_collect"),
            ("REVOKE ALL ON ops.proofs FROM PUBLIC;" + narrow, "DELETE, UPDATE stays"),
            ("GRANT INSERT (id) ON TABLE ops.proofs TO vega_collect, vega_calc;", "DELETE, INSERT, UPDATE stays"),
            ('GRANT UPDATE (id) ON "ops"."proofs" TO "vega_collect";', "DELETE, INSERT, UPDATE stays"),
            ("GRANT SELECT ON ops.proofs TO GROUP vega_collect WITH GRANT OPTION;", "DELETE, INSERT, UPDATE stays"),
            ("REVOKE DELETE ON ops.proofs FROM vega_collect;" + narrow, "UPDATE stays"),
            ("REVOKE UPDATE, DELETE ON ops.proofs FROM vega_collect; GRANT INSERT (id) ON ops.proofs TO vega_collect;", "INSERT stays"),
            (narrow + "REVOKE ALL ON ops.proofs FROM vega_collect;", "takes INSERT, SELECT back"),
            ("DO $$ BEGIN " + narrow + " END $$;", "DELETE, UPDATE stays"),
            # A block may branch: what it takes back is not proven.
            ("DO $$ BEGIN IF false THEN REVOKE ALL ON ops.proofs FROM vega_collect; END IF; END $$;" + narrow, "DELETE, UPDATE stays"),
        ):
            for made in (table, table.replace("CREATE TABLE", "CREATE UNLOGGED TABLE")):
                with self.subTest(sql=sql, made=made):
                    violations = db_guardrails.check_migration_text("backend/sql/300_proofs.sql", made + sql)
                    self.assertEqual([v.rule for v in violations], ["M6"], violations)
                    self.assertIn("ops.proofs", violations[0].message)
                    self.assertIn(told, violations[0].message)
        for sql in ("REVOKE ALL ON ops.proofs FROM PUBLIC, vega_collect;" + narrow, "REVOKE UPDATE, DELETE ON ops.proofs FROM vega_collect;" + narrow,
                    "REVOKE ALL ON ALL TABLES IN SCHEMA ops FROM vega_collect;" + narrow,
                    "REVOKE ALL ON ops.proofs FROM vega_collect; GRANT SELECT, INSERT (id), UPDATE (id) ON ops.proofs TO vega_collect;",
                    "GRANT SELECT, INSERT ON ops.proofs TO vega_collect; GRANT UPDATE, DELETE ON ops.proofs TO vega_collect;",
                    "GRANT SELECT, INSERT, UPDATE, DELETE ON ops.proofs TO vega_collect;", "GRANT ALL PRIVILEGES ON ops.proofs TO vega_collect;",
                    "GRANT TRUNCATE ON ops.proofs TO vega_collect;", narrow + "DROP TABLE ops.proofs;",
                    "GRANT SELECT ON ops.proofs TO vega_calc;", "GRANT SELECT ON ops.older TO vega_collect;"):
            with self.subTest(sql=sql):
                self.assertEqual(db_guardrails.check_migration_text("backend/sql/300_proofs.sql", table + sql), [])
        # A later migration may take them back; the schemas without that default are not concerned.
        self.assertEqual(db_guardrails._check_migration_series([
            ("300.sql", table + narrow), ("301.sql", "REVOKE UPDATE, DELETE ON ops.proofs FROM vega_collect;")]), [])
        self.assertEqual([v.path for v in db_guardrails._check_migration_series([
            ("300.sql", table + narrow), ("301.sql", "REVOKE UPDATE ON ops.proofs FROM vega_collect;")])], ["300.sql"])
        self.assertEqual(db_guardrails.check_migration_text("300.sql", (table + narrow).replace("ops.", "agg.")), [])

    def test_12_m5_tracks_shadow_bulk_and_individual_grants_without_exempting_public(self):
        for role in ZERO_ODDS_ROLES:
            with self.subTest(role=role):
                sql = (f"GRANT SELECT ON ALL TABLES IN SCHEMA ml_shadow TO {role}; "
                       "REVOKE ALL ON ml_shadow.match_outcomes, ml_shadow.forecast_benchmark_odds, "
                       f"ml_shadow.forecast_benchmark_predictions FROM {role};")
                violations = db_guardrails.check_migration_text("shadow.sql", sql)
                self.assertEqual([v.rule for v in violations], ["M5"])
                self.assertIn("ml_shadow.forecast_evaluations", violations[0].message)
                sql += f"REVOKE SELECT ON ALL TABLES IN SCHEMA ml_shadow FROM {role};"
                self.assertEqual(db_guardrails.check_migration_text("shadow.sql", sql), [])
                sql += f"GRANT SELECT ON ml_shadow.match_outcomes TO {role};"
                self.assertEqual([v.rule for v in db_guardrails.check_migration_text("shadow.sql", sql)], ["M5"])
        self.assertEqual(db_guardrails.check_migration_text(
            "eval.sql", "GRANT SELECT ON core.match_odds, ml_shadow.match_outcomes TO vega_ml_evaluator;"), [])
        for table in (ODDS, "ml_shadow.model_releases"):
            public = f"GRANT SELECT ON {table} TO PUBLIC; REVOKE ALL ON {table} FROM vega_ml_writer;"
            self.assertEqual([v.rule for v in db_guardrails.check_migration_text("public.sql", public)], ["M5"])

    def test_m5_rejects_memberships_even_before_a_helper_gets_odds(self):
        for role in (*ZERO_ODDS_ROLES, "vega_ml_collector", "vega_read", "public"):
            for grant in (f'GRANT vega_ml_evaluator TO "{role}"',
                          f'GRANT other, "helper ON x" TO runner, "{role}" WITH INHERIT FALSE, SET TRUE',
                          f'GRANT "{role}" TO other'):
                with self.subTest(grant=grant):
                    violations = db_guardrails.check_migration_text("membership.sql", grant)
                    self.assertEqual([v.rule for v in violations], ["M5"])
                    self.assertIn(role, violations[0].message)
        edge = ("240_edge.sql", 'GRANT "Odds Helper" TO middle; GRANT middle TO "vega_ml_inference";')
        odds = ("241_odds.sql", 'GRANT SELECT ON "core".match_odds TO "Odds Helper";')
        for first, last in ((edge, odds), (odds, edge)):
            self.assertEqual([(v.rule, v.path) for v in db_guardrails._check_migration_series([first, last])],
                             [("M5", edge[0])])
        for sql in ("GRANT helper TO vega_ml_inference; GRANT SELECT ON core.match_odds TO helper;",
                    "GRANT SELECT ON core.match_odds TO helper; GRANT helper TO vega_ml_inference;"):
            self.assertEqual([v.rule for v in db_guardrails.check_migration_text("helper.sql", sql)], ["M5"])
        self.assertEqual(db_guardrails.check_migration_text("safe.sql", """
            REVOKE vega_ml_evaluator FROM vega_ml_writer CASCADE;
            REVOKE ADMIN OPTION FOR helper FROM vega_read;
            GRANT "vega_ML_inference" TO ordinary;
        """), [])

    def test_m5_default_privileges_cannot_pre_authorize_future_objects(self):
        prefix = "SET LOCAL lock_timeout='3s'; ALTER DEFAULT PRIVILEGES "
        for clause in ('FOR ROLE "future owner" IN SCHEMA "core" GRANT SELECT ON TABLES TO helper',
                       'IN SCHEMA api, "ml_shadow" GRANT EXECUTE ON FUNCTIONS TO helper',
                       'IN SCHEMA api GRANT SELECT ON TABLES TO x, "vega_ml_writer"',
                       'FOR USER owner GRANT ALL ON ROUTINES TO PUBLIC',
                       'GRANT SELECT ON TABLES TO vega_ml_inference',
                       'GRANT SELECT ON TABLES TO helper'):
            with self.subTest(clause=clause):
                self.assertEqual([v.rule for v in db_guardrails.check_migration_text("defaults.sql", prefix + clause)],
                                 ["M5"])
        for clause in ("IN SCHEMA core REVOKE SELECT ON TABLES FROM vega_ml_inference",
                       "REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC", "IN SCHEMA other GRANT SELECT ON TABLES TO helper"):
            self.assertEqual(db_guardrails.check_migration_text("safe.sql", prefix + clause), [])

    def test_m5_service_logins_cannot_acquire_odds_outside_their_groups(self):
        # Provisioning owns the single approved membership. Even the evaluator
        # login must get its table access through the evaluator group alone.
        for suffix in ("inference", "writer", "release_admin", "observation_collector",
                       "collector", "receipt_verifier", "evaluator"):
            login = "vega_v2_ml_" + suffix
            for sql in (f"GRANT SELECT ON core.match_odds TO {login}",
                        f'GRANT SELECT (home) ON core.match_odds TO helper, "{login}"',
                        f"GRANT ALL ON ALL TABLES IN SCHEMA ml_shadow TO {login}",
                        f"GRANT vega_ml_evaluator TO {login}",
                        f'GRANT helper TO "{login}" WITH INHERIT FALSE, SET TRUE',
                        f"GRANT SELECT ON core.match_odds TO helper; GRANT helper TO {login}",
                        f"GRANT helper TO {login}; GRANT SELECT ON core.match_odds TO helper",
                        f"SET LOCAL lock_timeout='3s'; ALTER DEFAULT PRIVILEGES IN SCHEMA api "
                        f"GRANT SELECT ON TABLES TO {login}"):
                with self.subTest(sql=sql):
                    violations = db_guardrails.check_migration_text("services.sql", sql)
                    self.assertTrue(violations)
                    self.assertTrue(all(v.rule == "M5" and login in v.message for v in violations))
            self.assertEqual(db_guardrails.check_migration_text("safe.sql",
                f"GRANT SELECT ON core.match_odds TO {login}; REVOKE SELECT ON core.match_odds FROM {login}"), [])

    def test_m5_unqualified_grants_cover_every_provisioned_login_and_protected_role(self):
        logins = {"vega_v2_ml_" + suffix for suffix in (
            "release_admin", "observation_collector", "inference", "writer", "evaluator", "receipt_verifier")}
        self.assertLessEqual(logins | set(ZERO_ODDS_ROLES), db_guardrails.ZERO_ODDS_ROLES)
        roles = db_guardrails.ZERO_ODDS_ROLES | {"PUBLIC", "vega_read"}
        for role in sorted(roles):
            grantee = role if role == "PUBLIC" else f'"{role}"'
            for setting, obj in (
                ("SET LOCAL search_path = core", "match_odds"),
                ('SET SESSION "search_path" TO "core"', '"footballdata_matches"'),
                ("SET search_path='core'", 'TABLE api.visible, "match_odds"'),
                ("SELECT set_config('search_path','core',true)", "match_odds"),
                ("""SELECT pg_catalog.set_config('search_path','"ml_shadow"',false)""", "forecast_evaluations"),
                ("SET search_path=ml_shadow", "forecast_benchmark_odds"),
                ("SET LOCAL search_path=api,core", "match_odds"),
                ("SET search_path=api; RESET search_path", "match_odds"),
            ):
                sql = f"{setting}; GRANT SELECT ON {obj} TO helper, {grantee}"
                with self.subTest(sql=sql):
                    violations = db_guardrails.check_migration_text("paths.sql", sql)
                    self.assertTrue(any(v.rule == "M5" and role.lower() in v.message for v in violations), violations)
        self.assertEqual(db_guardrails.check_migration_text(
            "eval.sql", "SET LOCAL search_path=core; GRANT SELECT ON match_odds TO vega_ml_evaluator"), [])

    def test_m5_ambiguous_acl_never_cancels_a_known_grant(self):
        for start in ("", "SET search_path TO DEFAULT;", 'SET search_path="$user", public;',
                      "SET search_path=public,core;", "SET search_path=api; RESET ALL;",
                      "SET search_path=api; SELECT set_config('search_path', current_user, true);",
                      "SET search_path=api; SELECT set_config('search_path', 'core, api', false);"):
            for action, prep in (("GRANT", "TO"), ("REVOKE", "FROM")):
                for target, role in (("match_odds", INFERENCE), ("footballdata_matches", EVALUATOR),
                                     ("players", "vega_read"), ("forecast_issues", "PUBLIC")):
                    sql = f"{start} {action} SELECT ON {target} {prep} {role};"
                    with self.subTest(sql=sql):
                        errors = db_guardrails.check_migration_text("ambiguous.sql", sql)
                        self.assertTrue(any(e.rule == "M5" and "search_path" in e.message for e in errors), errors)
        leak = f"GRANT SELECT ON core.match_odds TO {WRITER}; "
        revoke = f"REVOKE ALL ON match_odds FROM {WRITER};"
        for setting in ("RESET search_path", "SET search_path=public,core", "SET search_path=api",
                        'SET search_path="CORE"'):
            errors = db_guardrails.check_migration_text("revoke.sql", leak + setting + "; " + revoke)
            self.assertTrue(any("retains SELECT" in e.message for e in errors))
        for role in ("PUBLIC", "vega_read"):
            for obj in ("SEQUENCE internal_id_seq", "players"):
                self.assertTrue(db_guardrails.check_migration_text(
                    "private.sql", f"SET search_path=core; GRANT ALL ON {obj} TO {role}"))

    def test_m5_adjacent_tokens_and_procedural_schema(self):
        for role in sorted(db_guardrails.ZERO_ODDS_ROLES | {"vega_read", "PUBLIC"}):
            target = role if role == "PUBLIC" else f'"{role}"'
            for prefix, obj in (
                ("SET LOCAL search_path=core", 'TABLE"match_odds"'),
                ("SET LOCAL SCHEMA 'core'", '"match_odds"'),
                ("SET search_path=api; DO $$ BEGIN SET LOCAL SCHEMA 'core'; END $$", "match_odds "),
            ):
                sql = f"{prefix}; GRANT SELECT ON {obj}TO {target}"
                with self.subTest(sql=sql):
                    self.assertTrue(db_guardrails.check_migration_text("adjacent.sql", sql))
        sql = ('SET search_path=core; GRANT SELECT ON match_odds TO vega_ml_writer; '
               'REVOKE SELECT ON TABLE"match_odds"FROM"vega_ml_writer"')
        self.assertEqual(db_guardrails.check_migration_text("revoked.sql", sql), [])

    def test_m5_search_path_scopes_are_local_to_each_migration(self):
        grant = "GRANT SELECT ON match_odds TO vega_ml_writer;"
        revoke = "REVOKE ALL ON match_odds FROM vega_ml_writer;"
        for sql in (
            f"SET search_path=core; BEGIN; SET LOCAL search_path=api; COMMIT; {grant}",
            f"SET search_path=core; BEGIN; SET search_path=api; ROLLBACK; {grant}",
            f"SET search_path=api; BEGIN; SET search_path=core; SET LOCAL search_path=api; END; {grant}",
            f"BEGIN; SET LOCAL search_path=core; {grant} SAVEPOINT s; {revoke} ROLLBACK TO s; COMMIT;",
            f"DO $$ BEGIN SET LOCAL search_path=core; {grant} END $$;",
            f"SET search_path=api; DO $$ BEGIN PERFORM set_config('search_path','core',true); END $$; {grant}",
        ):
            with self.subTest(sql=sql):
                self.assertTrue(any(v.rule == "M5" for v in db_guardrails.check_migration_text("scope.sql", sql)))
        for sql in (
            f"SET search_path=api; BEGIN; SET LOCAL search_path=core; COMMIT; {grant}",
            f"BEGIN; SET LOCAL search_path=core; {grant} ROLLBACK;",
            f"SET search_path=core; {grant} SET search_path=api; REVOKE ALL ON core.match_odds FROM {WRITER};",
            f"SET search_path=core; {grant} {revoke}",
            "SET search_path=core; REVOKE SELECT ON match_odds FROM PUBLIC, vega_read;",
            'SET search_path=core; GRANT SELECT ON "MATCH_ODDS" TO vega_ml_inference;',
            "SET search_path=api; GRANT SELECT ON visible TO vega_read;",
            "GRANT EXECUTE ON FUNCTION check_odds, match_odds TO vega_read;",
        ):
            with self.subTest(sql=sql):
                self.assertEqual(db_guardrails.check_migration_text("safe.sql", sql), [])
        self.assertTrue(db_guardrails._check_migration_series([("a.sql", "SET search_path=api;"), ("b.sql", grant)]))

    def test_13_legacy_exemptions_only_cover_the_original_sql_occurrences(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            worker = root / "backend/vega"
            worker.mkdir(parents=True)
            actions = worker / "actions.py"
            original = (ROOT / actions.relative_to(root)).read_text()
            actions.write_text("# Unrelated line above the original SQL\n" + original)
            self.assertEqual(db_guardrails.check_worker_files(root), [])
            # A different unguarded upsert on the original line and a second copy both fail.
            for source in (original.replace("INSERT INTO agg.action_value_runs", "INSERT INTO ml_shadow.new_runs"),
                           original + "\n" + original):
                actions.write_text(source)
                self.assertEqual([v.rule for v in db_guardrails.check_worker_files(root)], ["W2"])
            actions.write_text(original)
            (worker / "panna").mkdir()
            (worker / "panna/ownership.py").write_text('SQL = "SELECT * FROM core.opta_lineup_details"')
            self.assertCountEqual([v.rule for v in db_guardrails.check_worker_files(root)], ["W3", "W5"])


@unittest.skipUnless(DSN and psycopg, "requires disposable local agg DB and psycopg")
class LiveSchemaGuardrailsTest(unittest.TestCase):
    """Authoritative PG 18 catalog invariants over the full migrated schema."""

    @classmethod
    def setUpClass(cls):
        target = urlparse(DSN)
        if target.hostname not in ("localhost", "127.0.0.1", "::1") or target.path != "/vega_v2_agg_test":
            raise RuntimeError("dedicated local agg DB required")
        from template_base import fresh

        cls.db = fresh(DSN)
        cls.addClassCleanup(cls._drop, cls.db)

    @staticmethod
    def _drop(db):
        db.execute("DROP SCHEMA IF EXISTS ml_shadow,api,ops,agg,core CASCADE")
        db.close()

    def test_1_every_security_definer_function_pins_safe_search_path(self):
        rows = self.db.execute(
            """SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
                      coalesce(p.proconfig, ARRAY[]::text[])
               FROM pg_proc p
               JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname IN ('api', 'agg', 'core', 'ops', 'ml_shadow')
                 AND p.prosecdef IS TRUE
               ORDER BY 1"""
        ).fetchall()
        bad = []
        for fn, cfg in rows:
            sp_entries = [entry.split("=", 1)[1] for entry in cfg if entry.startswith("search_path=")]
            if not sp_entries or not db_guardrails.is_safe_search_path(sp_entries[-1]):
                bad.append((fn, cfg))
        self.assertEqual(bad, [], f"SECURITY DEFINER functions with missing or unsafe search_path: {bad}")

    def test_2_every_api_view_and_fn_is_readable_by_vega_read_and_definer_safe(self):
        views = [
            r[0]
            for r in self.db.execute(
                "SELECT viewname FROM pg_views WHERE schemaname = 'api' ORDER BY viewname"
            ).fetchall()
        ]
        self.assertGreater(len(views), 100, "expected migrated api.* views")

        failures = []
        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_read")
            for vname in views:
                try:
                    self.db.execute(f'SELECT * FROM api."{vname}" LIMIT 0').fetchall()
                except Exception as exc:
                    failures.append(f"api.{vname}: {exc}")
        self.assertEqual(failures, [], "api.* views unreadable by vega_read:\n" + "\n".join(failures))

        view_funcs = self.db.execute(
            """SELECT DISTINCT
                 pn.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS fn,
                 p.provolatile::text,
                 p.prosecdef,
                 has_function_privilege('vega_read', p.oid, 'EXECUTE') AS can_exec,
                 pg_get_functiondef(p.oid) AS def_sql
               FROM pg_class c
               JOIN pg_namespace cn ON cn.oid = c.relnamespace AND cn.nspname = 'api' AND c.relkind = 'v'
               JOIN pg_rewrite rw ON rw.ev_class = c.oid
               JOIN pg_depend d ON d.objid = rw.oid AND d.refclassid = 'pg_proc'::regclass
               JOIN pg_proc p ON p.oid = d.refobjid AND p.prokind = 'f'
               JOIN pg_namespace pn ON pn.oid = p.pronamespace AND pn.nspname IN ('api', 'agg', 'core', 'ops', 'ml_shadow')
               ORDER BY 1"""
        ).fetchall()

        missing_exec = []
        unsafe_invoker = []
        table_read_re = re.compile(r"\b(?:FROM|JOIN|INTO|UPDATE|DELETE\s+FROM)\s+(?:core|agg|ops|ml_shadow)\.[a-z_][a-z0-9_]*\b", re.I)
        for fn, provolatile, prosecdef, can_exec, def_sql in view_funcs:
            if not can_exec:
                missing_exec.append(fn)
            if provolatile != "i" and not prosecdef:
                body = def_sql.split("\nAS ", 1)[1] if "\nAS " in def_sql else def_sql
                if table_read_re.search(db_guardrails.strip_sql_comments(body)):
                    unsafe_invoker.append(fn)

        self.assertEqual(missing_exec, [], f"Functions called by api.* views missing EXECUTE for vega_read: {missing_exec}")
        self.assertEqual(
            unsafe_invoker,
            [],
            f"Non-IMMUTABLE functions called by api.* views reading core/agg/ops without SECURITY DEFINER: {unsafe_invoker}",
        )

        unexecutable_api_fns = [
            r[0]
            for r in self.db.execute(
                """SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')'
                   FROM pg_proc p
                   JOIN pg_namespace n ON n.oid = p.pronamespace
                   JOIN pg_type t ON t.oid = p.prorettype
                   WHERE n.nspname = 'api'
                     AND p.prokind = 'f'
                     AND p.prosecdef IS TRUE
                     AND t.typname NOT IN ('trigger', 'event_trigger')
                     AND NOT has_function_privilege('vega_read', p.oid, 'EXECUTE')
                   ORDER BY 1"""
            ).fetchall()
        ]
        self.assertEqual(
            unexecutable_api_fns,
            [],
            f"api.* SECURITY DEFINER functions missing EXECUTE for vega_read: {unexecutable_api_fns}",
        )

    def test_3_every_partitioned_core_match_table_has_season_match_index(self):
        rows = self.db.execute(
            """SELECT c.relname
               FROM pg_partitioned_table pt
               JOIN pg_class c ON c.oid = pt.partrelid
               JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'core'
               WHERE EXISTS (
                 SELECT 1 FROM pg_attribute a
                 WHERE a.attrelid = c.oid AND a.attname = 'match_id' AND NOT a.attisdropped
               )
               AND EXISTS (
                 SELECT 1 FROM pg_attribute a
                 WHERE a.attrelid = c.oid AND a.attname = 'season_id' AND NOT a.attisdropped
               )
               AND NOT EXISTS (
                 SELECT 1
                 FROM pg_index i
                 JOIN pg_attribute a1 ON a1.attrelid = c.oid AND a1.attnum = i.indkey[0] AND a1.attname = 'season_id'
                 JOIN pg_attribute a2 ON a2.attrelid = c.oid AND a2.attnum = i.indkey[1] AND a2.attname = 'match_id'
                 WHERE i.indrelid = c.oid AND i.indisvalid
               )
               ORDER BY 1"""
        ).fetchall()
        self.assertEqual([r[0] for r in rows], [], f"Partitioned core.* tables missing leading (season_id, match_id) index: {rows}")

    def _readable(self, role):
        # Include column-only grants even when a missing schema USAGE currently prevents access.
        rows = self.db.execute(
            """SELECT n.nspname || '.' || c.relname
               FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
               WHERE n.nspname IN ('core', 'ml_shadow') AND c.relkind IN ('r','p','v','m','f')
                 AND has_any_column_privilege(%s, c.oid, 'SELECT')""", (role,)
        ).fetchall()
        return {name for (name,) in rows}

    def _assert_effective_privileges(self, role, group):
        if group == INFERENCE:
            self.assertFalse(self.db.execute(
                "SELECT has_any_column_privilege(%s, %s, 'SELECT')", (role, MARKET)
            ).fetchone()[0], f"{role} can read market context")
            self.assertEqual(self.db.execute(
                """SELECT attname FROM pg_attribute WHERE attrelid=%s::regclass
                   AND attnum>0 AND has_column_privilege(%s,attrelid,attnum,'SELECT') ORDER BY attname""",
                (ENGINE, role),
            ).fetchall(), [("engine_result_sha256",), ("input_sha256",)], role)
        self.assertEqual(self._readable(role), READABLE[group], role)
        mirror_columns = self.db.execute(
            """SELECT attname FROM pg_attribute WHERE attrelid='ml_shadow.forecast_receipt_mirrors'::regclass
               AND attnum>0 AND has_column_privilege(%s,attrelid,attnum,'SELECT') ORDER BY attname""", (role,)
        ).fetchall()
        self.assertEqual(mirror_columns, [("issue_id",), ("mirrored_at",)] if group == WRITER else [])
        ml = group not in ("vega_read", "public")
        self.assertEqual(self.db.execute(
            """SELECT has_schema_privilege(%s, 'core', 'USAGE'),
                      has_schema_privilege(%s, 'ml_shadow', 'USAGE'),
                      has_schema_privilege(%s, 'ml_shadow', 'CREATE')""", (role,) * 3
        ).fetchone(), (group == EVALUATOR, ml, False), role)
        lineage = {"release_ancestors", "release_evidence", "release_permitted"}
        expected = lineage.copy() if ml and group not in (COLLECTOR, VERIFIER) else set()
        if group == ADMIN:
            expected |= {"register_release", "record_gate_result", "transition_release", "register_forecast_experiment"}
        if group == WRITER:
            expected |= {"bind_opta_players", "begin_lem_import", "finish_lem_import", "account_lem_batch",
                         "m3_numbers", "m3_dimension", "m3_document",
                         "scouting_dimensions_valid", "score_weights_valid"}
        if group in (WRITER, VERIFIER):
            expected.add("admit_forecast_issue")
        for arg, authorized in (("bytea", VERIFIER), ("ml_shadow.forecast_issues", WRITER)):
            self.assertEqual(self.db.execute("SELECT has_function_privilege(%s,%s,'EXECUTE')",
                (role, f"ml_shadow.admit_forecast_issue({arg})")).fetchone(), (group == authorized,))
        for helper in ("valid_forecast_grid", "valid_forecast_support", "require_forecast_releases",
                       "apply_forecast_scope", "check_forecast_opportunity", "check_forecast_event",
                       "check_forecast_evaluation"):
            self.assertEqual(self.db.execute("""SELECT has_function_privilege(%s,oid,'EXECUTE')
                FROM pg_proc WHERE pronamespace='ml_shadow'::regnamespace AND proname=%s""",
                (role, helper)).fetchall(), [(False,)], (role, helper))
        functions = self.db.execute(
            """SELECT proname FROM pg_proc WHERE pronamespace = 'ml_shadow'::regnamespace
               AND has_function_privilege(%s, oid, 'EXECUTE')""", (role,)
        ).fetchall()
        self.assertCountEqual([name for (name,) in functions], expected, role)
        writes = self.db.execute(
            """SELECT 'ml_shadow.' || relname,
                      has_any_column_privilege(%s, oid, 'INSERT'),
                      has_any_column_privilege(%s, oid, 'UPDATE,REFERENCES')
                        OR has_table_privilege(%s, oid, 'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
               FROM pg_class WHERE relnamespace = 'ml_shadow'::regnamespace AND relkind IN ('r','p','v','m','f')""",
            (role,) * 3,
        ).fetchall()
        inserts = {WRITER: SNAPSHOTS | OBSERVATIONS | OPERATIONS | LEM_FACTS | M3 | SCOUTING | {MARKET, ATOMIC}, ADMIN: {ENGINE},
                   COLLECTOR: OBSERVATIONS, EVALUATOR: SETTLEMENT}
        self.assertEqual({name for name, insert, _ in writes if insert}, inserts.get(group, set()), role)
        self.assertEqual([name for name, _, other in writes if other], [], role)
        # Use pg_sequence as the source of OIDs. A relkind predicate can run after the privilege function.
        self.assertEqual(self.db.execute(
            """SELECT c.relname FROM pg_sequence s JOIN pg_class c ON c.oid = s.seqrelid
               WHERE c.relnamespace = 'ml_shadow'::regnamespace
                 AND has_sequence_privilege(%s, s.seqrelid, 'USAGE,SELECT,UPDATE')""", (role,)
        ).fetchall(), [], role)

    def test_4_ml_shadow_role_isolation_and_zero_odds(self):
        self.assertEqual(self.db.execute("""SELECT attname FROM pg_attribute
            WHERE attrelid='ml_shadow.scouting_profiles'::regclass
              AND attname='atomic_receiving_contribution' AND NOT attisdropped""").fetchall(), [])
        self.assertEqual(self.db.execute("""SELECT relrowsecurity FROM pg_class
            WHERE oid='ml_shadow.scouting_atomic_contributions'::regclass""").fetchone(), (True,))
        # The existing ingestion account keeps its own core access, with no ML group membership.
        self.assertEqual({t for t in self._readable("vega_collect") if t.startswith("ml_shadow.")}, OBSERVATIONS)
        self.assertEqual(self.db.execute(
            """SELECT relname FROM pg_class WHERE relnamespace='ml_shadow'::regnamespace
               AND relkind IN ('r','v','p') AND
               (has_any_column_privilege('vega_collect',oid,'UPDATE,REFERENCES')
                OR has_table_privilege('vega_collect',oid,'DELETE,TRUNCATE,TRIGGER,MAINTAIN')
                OR (has_any_column_privilege('vega_collect',oid,'INSERT')
                    AND NOT relname = ANY(%s)))""", ([t.split('.')[1] for t in OBSERVATIONS],)
        ).fetchall(), [])
        views = self.db.execute("SELECT viewname FROM pg_views WHERE schemaname = 'ml_shadow'").fetchall()
        self.assertEqual(
            {"ml_shadow." + name for (name,) in views},
            REFERENCES | {"ml_shadow.current_opta_players"} | EXPORT_VIEWS,
        )
        for role in READABLE:
            with self.subTest(role=role):
                if role != "public":
                    # A NOINHERIT membership can still permit SET ROLE.
                    self.assertEqual(self.db.execute(
                        """SELECT rolcanlogin, rolsuper, rolcreaterole, rolbypassrls,
                                  EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid)
                           FROM pg_roles r WHERE rolname = %s""", (role,)
                    ).fetchone(), (False,) * 5)
                self._assert_effective_privileges(role, role)

    def test_5_odds_grant_sequences_match_postgresql(self):
        for sql, expected in ODDS_CASES:
            with self.subTest(sql=sql), self.db.transaction(force_rollback=True):
                self.db.execute(sql)
                actual = {(role, table) for role in ZERO_ODDS_ROLES
                          for table in self._readable(role) & {ODDS, FOOTBALLDATA, MARKET_ODDS}}
                self.assertEqual(actual, expected)

    def test_6_public_and_transitive_grants_survive_a_direct_revoke(self):
        # Positive controls for the same catalog probe that enforces the migrated allowlists.
        with self.db.transaction(force_rollback=True):
            self.db.execute("GRANT SELECT (home) ON core.match_odds TO PUBLIC")
            self.db.execute("GRANT SELECT ON ml_shadow.model_releases TO PUBLIC")
            self.db.execute("REVOKE ALL ON core.match_odds, ml_shadow.model_releases FROM vega_read")
            for role in ("public", "vega_read", *ZERO_ODDS_ROLES):
                self.assertEqual(self._readable(role), READABLE[role] | {ODDS, "ml_shadow.model_releases"})

        with self.db.transaction(force_rollback=True):
            parent = "guard_parent_" + uuid4().hex
            login = "guard_login_" + uuid4().hex
            self.db.execute(f"CREATE ROLE {parent} NOLOGIN")
            self.db.execute(f"GRANT SELECT ON core.footballdata_matches, ml_shadow.snapshot_sources TO {parent}")
            self.db.execute(f"GRANT {parent} TO vega_ml_release_admin")
            self.db.execute(f"CREATE ROLE {login} LOGIN IN ROLE vega_ml_release_admin")
            self.db.execute(f"REVOKE ALL ON core.footballdata_matches, ml_shadow.snapshot_sources FROM {login}")
            self.assertTrue(self.db.execute("SELECT pg_has_role(%s, %s, 'USAGE')", (login, parent)).fetchone()[0])
            for role in (ADMIN, login):
                self.assertEqual(self._readable(role), READABLE[ADMIN] | {FOOTBALLDATA, "ml_shadow.snapshot_sources"})
        self._assert_effective_privileges(ADMIN, ADMIN)

    def test_7_service_logins_inherit_only_their_groups_access(self):
        # A separate connection exercises session_user and current_user without a privileged SET ROLE.
        for group in (*ZERO_ODDS_ROLES, EVALUATOR, "vega_read"):
            with self.subTest(group=group):
                login = "guard_service_" + uuid4().hex
                password = uuid4().hex
                self.db.execute(psycopg.sql.SQL("CREATE ROLE {} LOGIN IN ROLE {} PASSWORD {}").format(
                    psycopg.sql.Identifier(login), psycopg.sql.Identifier(group), psycopg.sql.Literal(password)))
                try:
                    with psycopg.connect(DSN, user=login, password=password, autocommit=True) as service:
                        self.assertEqual(service.execute(
                            "SELECT session_user, current_user, pg_has_role(current_user, %s, 'USAGE')", (group,)
                        ).fetchone(), (login, login, True))
                        self._assert_effective_privileges(login, group)
                        for relation in sorted(READABLE[EVALUATOR] | M3 | OPTA):
                            query = f"SELECT * FROM {relation} LIMIT 0"
                            if relation in READABLE[group]:
                                service.execute(query)
                            else:
                                with self.assertRaises(psycopg.errors.InsufficientPrivilege, msg=query):
                                    service.execute(query)
                finally:
                    self.db.execute(psycopg.sql.SQL("DROP ROLE {}").format(psycopg.sql.Identifier(login)))

    def test_8_m5_distinguishes_quoted_relations_and_function_lists(self):
        with self.db.transaction(force_rollback=True):
            self.db.execute('CREATE TABLE core."MATCH_ODDS" (id integer)')
            sql = ('GRANT SELECT ON core.match_odds TO vega_ml_inference; '
                   'REVOKE ALL ON core."MATCH_ODDS" FROM vega_ml_inference; '
                   'GRANT EXECUTE ON FUNCTION core.tactical_slot, core.opta_position_id TO vega_read;')
            self.db.execute(sql)
            self.assertEqual(self._readable(INFERENCE), READABLE[INFERENCE] | {ODDS})
            violations = db_guardrails.check_migration_text("objects.sql", sql)
            self.assertEqual([v.rule for v in violations], ["M5"])
            self.assertIn(ODDS, violations[0].message)
            self.assertIn(INFERENCE, violations[0].message)

    def test_set_literal_schema_case_and_conditional_blocks_match_postgres(self):
        # SET quotes a string as one schema name. set_config parses its
        # value as a whole identifier list. A mistaken fold can hide a leak
        # behind a revoke on the wrong physical table.
        with self.db.transaction(force_rollback=True):
            self.db.execute("""CREATE SCHEMA "CORE"; CREATE TABLE "CORE".match_odds (id integer)""")
            for setting, survives in (("SET LOCAL search_path='CORE'", True),
                                      ("SELECT set_config('search_path','CORE',true)", False)):
                sql = ("GRANT SELECT ON core.match_odds TO vega_ml_writer; " + setting
                       + "; REVOKE SELECT ON match_odds FROM vega_ml_writer;")
                with self.subTest(setting=setting), self.db.transaction(force_rollback=True):
                    self.db.execute(sql)
                    self.assertEqual(ODDS in self._readable(WRITER), survives)
                    self.assertEqual(bool(db_guardrails.check_migration_text("literal.sql", sql)), survives)
            for block in ("DO 'BEGIN GRANT SELECT ON match_odds TO vega_ml_writer; END'",
                          "DO $$ BEGIN EXECUTE 'GRANT SELECT ON match_odds TO vega_ml_writer'; END $$"):
                with self.subTest(block=block), self.db.transaction(force_rollback=True):
                    sql = "SET LOCAL search_path=core; " + block
                    self.db.execute(sql)
                    self.assertIn(ODDS, self._readable(WRITER))
                    self.assertTrue(db_guardrails.check_migration_text("block.sql", sql))
            self.db.execute("GRANT SELECT ON core.match_odds TO vega_ml_writer WITH GRANT OPTION")
            revoke = "SET LOCAL search_path=public,core; REVOKE GRANT OPTION FOR SELECT ON match_odds FROM vega_ml_writer"
            self.db.execute(revoke)
            self.assertIn(ODDS, self._readable(WRITER))
            self.assertTrue(db_guardrails.check_migration_text("ambiguous.sql", revoke))

    def test_from_current_promotes_a_local_path_to_the_session(self):
        # A session SET can copy the local value across COMMIT. Use a
        # separate session and roll back just the resulting table grant.
        config = "SET search_path=api; BEGIN; SET LOCAL search_path=core; SET search_path FROM CURRENT; COMMIT;"
        grant = "GRANT SELECT ON match_odds TO vega_ml_writer"
        with psycopg.connect(DSN, autocommit=True) as db:
            db.execute(config)
            self.assertEqual(db.execute("SHOW search_path").fetchone(), ("core",))
            with db.transaction(force_rollback=True):
                db.execute(grant)
                self.assertEqual(db.execute("SELECT has_table_privilege(%s,%s,'SELECT')",
                                            (WRITER, ODDS)).fetchone(), (True,))
        self.assertTrue(db_guardrails.check_migration_text("session.sql", config + grant))

    def test_inference_login_provisioning_refuses_direct_and_inherited_odds(self):
        from vega import migrate

        self.assertLessEqual({"vega_v2_" + name for name in migrate.ML_LOGINS}, db_guardrails.PROTECTED_ROLES)
        login = "vega_v2_ml_inference"
        env = {"V2_ML_INFERENCE_PASSWORD": uuid4().hex}
        self.assertIsNone(self.db.execute("SELECT FROM pg_roles WHERE rolname=%s", (login,)).fetchone())
        # Commit provisioning so its ON COMMIT DROP verifier table is gone
        # before each independent rotation attempt.
        self.assertEqual(migrate.ensure_logins(self.db, env), [login])
        self.addCleanup(self.db.execute, "DROP ROLE vega_v2_ml_inference")
        self.assertNotIn(ODDS, self._readable(login))
        for grant in (f"GRANT SELECT ON core.match_odds TO {login}",
                      f"GRANT vega_ml_evaluator TO {login}",
                      f"ALTER DEFAULT PRIVILEGES IN SCHEMA core GRANT SELECT ON TABLES TO {login}"):
            with self.subTest(grant=grant), self.db.transaction(force_rollback=True):
                self.db.execute(grant)
                if grant.startswith("ALTER"):
                    self.db.execute("CREATE TABLE core.future_odds (price float8)")
                    self.assertTrue(self.db.execute(
                        "SELECT has_table_privilege(%s,'core.future_odds','SELECT')", (login,)).fetchone()[0])
                else:
                    self.assertIn(ODDS, self._readable(login))
                with self.assertRaisesRegex(migrate.LoginsRefused, login):
                    migrate.ensure_logins(self.db, env)
        self.assertNotIn(ODDS, self._readable(login))


if __name__ == "__main__":
    unittest.main()
