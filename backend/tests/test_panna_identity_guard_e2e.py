"""Registry preservation across capture, native matching, independent writes and replay.

Equal totals can conceal a reassignment. Historical keys must not be reactivated,
a conflict on a different provider must not hide an accepted key, rejected
proposals must leave the registry unchanged, and retry must not move the baseline.
Only new batch claims may be retired by an administrator. A missing baseline or
a concurrent change must stop promotion without printing provider IDs.
"""
import json
import os
import unittest

import psycopg
from template_base import fresh, is_disposable_local_dsn
from vega.panna.identity_guard import baseline_report, require_preserved

DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")


@unittest.skipUnless(DSN, "local PostgreSQL 18 required")
class Preservation(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        self.x = self.db.execute
        self.x("SET ROLE vega_collect")
        self.x("""
            INSERT INTO core.players(id,name) VALUES (71001,'First'), (71002,'Second'), (71003,'Other');
            INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current) VALUES
              ('player','opta','private_old',71001,false), ('player','opta','private_current',71001,true),
              ('player','transfermarkt','71002',71002,true);
            INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
              VALUES ('player',71001,'Previous','previous','historical','opta');
            INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
              VALUES ('player','transfermarkt','71002',71002,'reep_bridge');
            INSERT INTO ops.reep_links(entity_type,target_provider,target_key,entity_id,reep_id,release_stamp,
              release_sha256,direction,anchor_tier,anchor_provider,anchor_key)
              VALUES ('player','transfermarkt','71002',71002,'private_reep','s',repeat('1',64),'forward','tier0a','opta','private_input');
            INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
              VALUES ('player','opta','private_hold','N','AMBIGUOUS','ignored')
        """)

    def test_require_snapshot_before_write_and_check_the_original_on_every_run(self):
        self.assertFalse(baseline_report(self.db, create=False)["ok"])
        with self.assertRaises(RuntimeError):
            require_preserved(self.db)
        initial = baseline_report(self.db, create=True)
        self.assertTrue(initial["ok"])
        self.assertGreaterEqual(initial["baseline_keys"], 3)
        for sql in ("DELETE FROM ops.identity_baseline_keys", "UPDATE ops.identity_baseline SET sealed_at=now()"):
            with self.assertRaises(psycopg.errors.InsufficientPrivilege):
                self.x(sql)
        self.x("UPDATE core.provider_ids SET entity_id=71003 WHERE provider_key='private_current'")
        changed = baseline_report(self.db, create=True)
        self.assertEqual(changed["baseline_id"], initial["baseline_id"])
        self.assertEqual(changed["reassigned"], 1)
        self.assertNotIn("private_", json.dumps(changed))
        self.assertFalse(changed["ok"])
        with self.assertRaises(RuntimeError):
            require_preserved(self.db)

    def test_unrelated_connection_can_change_state_and_audit_detects_every_loss(self):
        baseline_report(self.db, create=True)
        with psycopg.connect(DSN, autocommit=True) as concurrent:
            concurrent.execute("""
                DELETE FROM core.provider_ids WHERE provider_key='private_current';
                UPDATE core.provider_ids SET is_current=true WHERE provider_key='private_old';
                UPDATE ops.provider_links SET quarantined_at=now() WHERE entity_id=71002;
                UPDATE ops.reep_links SET status='quarantined' WHERE entity_id=71002;
                DELETE FROM ops.identity_review WHERE provider_key='private_hold';
                DELETE FROM core.entity_names WHERE entity_id=71001;
                INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','opta','private_concurrent',71003)
            """)
        check = baseline_report(self.db, create=False)
        self.assertFalse(check["ok"])
        for field in ("missing", "reactivated", "hidden", "concurrent_additions", "names_lost"):
            self.assertEqual(check[field], 1, field)
        self.assertGreaterEqual(check["decisions_changed"], 3)
        self.assertEqual(check["duplicates"], 0)

    def test_guard_rejects_rewrites_preserves_batch_and_never_promotes_conflicts(self):
        baseline_report(self.db, create=True)
        require_preserved(self.db)
        batch = self.x("SHOW vega.native_identity_batch").fetchone()[0]
        for sql in (
            "UPDATE core.provider_ids SET is_current=false WHERE provider_key='private_current'",
            "DELETE FROM core.provider_ids WHERE provider_key='private_old'",
            "UPDATE core.players SET merged_into=71003 WHERE id=71001",
            "UPDATE ops.reep_links SET status='superseded' WHERE entity_id=71002",
            "UPDATE ops.provider_links SET quarantined_at=now() WHERE entity_id=71002",
            "DELETE FROM ops.identity_review WHERE provider_key='private_hold'",
            "DELETE FROM core.entity_names WHERE entity_id=71001",
            "INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','opta','private_hold',71003)",
        ):
            with self.subTest(sql=sql), self.assertRaises(psycopg.errors.CheckViolation):
                self.x(sql)
        self.x("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,candidate_entity_ids)
                  VALUES ('player','opta','private_conflict','N','AMBIGUOUS',ARRAY[71001])""")
        self.assertEqual(self.x("SELECT count(*) FROM ops.native_identity_conflicts").fetchone()[0], 1)
        claim = """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('player','opta','private_added',71003) ON CONFLICT DO NOTHING"""
        self.x(claim)
        self.x(claim)
        now = baseline_report(self.db, create=False)
        self.assertTrue(now["ok"])
        self.assertEqual(now["batch_additions"], 1)
        self.assertEqual(now["concurrent_additions"], 0)
        self.x("RESET vega.native_identity_batch")
        with self.assertRaises(psycopg.errors.InsufficientPrivilege):
            self.x("SELECT ops.retire_native_batch(%s)", (batch,))
        self.x("RESET ROLE")
        self.assertEqual(self.x("SELECT ops.retire_native_batch(%s)", (batch,)).fetchone()[0], 1)
        self.assertEqual(self.x("SELECT ops.retire_native_batch(%s)", (batch,)).fetchone()[0], 0)
        self.assertEqual(self.x("SELECT is_current FROM core.provider_ids WHERE provider_key='private_added'").fetchone(), (False,))
        self.assertTrue(baseline_report(self.db, create=False)["ok"])

    def test_new_cross_provider_conflict_hides_a_previously_usable_key(self):
        baseline_report(self.db, create=True)
        self.x("""INSERT INTO ops.provider_link_conflicts(entity_type,provider,provider_key,entity_id,reason)
                  VALUES ('player','transfermarkt','private_other',71001,'conflict')""")
        report = baseline_report(self.db, create=False)
        self.assertEqual(report["hidden"], 1)
        self.assertFalse(report["ok"])

    def test_timezone_and_refreshed_review_text_are_not_decisions(self):
        # A new upstream spelling or note can arrive before a human changes the decision.
        self.x("SET TIME ZONE 'America/New_York'")
        baseline_report(self.db, create=True)
        self.x("SET TIME ZONE 'Europe/Paris'")
        self.x("UPDATE ops.identity_review SET context='new observation',provider_name='new spelling'")
        self.assertTrue(baseline_report(self.db)["ok"])
        self.x("UPDATE ops.identity_review SET status='pending'")
        self.assertFalse(baseline_report(self.db)["ok"])

    def test_merge_of_a_historical_only_owner_changes_public_identity_even_if_already_held(self):
        self.x("DELETE FROM core.provider_ids WHERE provider_key='private_current'")
        self.x("UPDATE ops.identity_review SET provider_key='private_old'")
        baseline_report(self.db, create=True)
        self.x("UPDATE core.players SET merged_into=71003 WHERE id=71001")
        self.assertFalse(baseline_report(self.db)["ok"])

    def test_batch_rollback_refuses_later_independent_conflict_or_reep_decision(self):
        baseline_report(self.db, create=True)
        batch = require_preserved(self.db)["batch"]
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','opta','private_new',71003)""")
        self.x("RESET vega.native_identity_batch")
        self.x("RESET ROLE")
        for extra in (
            """INSERT INTO ops.provider_link_conflicts(entity_type,provider,provider_key,entity_id,reason)
               VALUES ('player','opta','private_new',71002,'conflict')""",
            """INSERT INTO ops.reep_links(entity_type,target_provider,target_key,entity_id,reep_id,release_stamp,
               release_sha256,direction,anchor_tier,anchor_provider,anchor_key)
               VALUES ('player','opta','private_new',71003,'r2','s',repeat('1',64),'forward','tier0a','opta','input')"""
        ):
            with self.subTest(extra=extra), self.db.transaction(force_rollback=True):
                self.x(extra)
                with self.assertRaises(psycopg.errors.RaiseException), self.db.transaction():
                    self.x("SELECT ops.retire_native_batch(%s)", (batch,))

    def test_registry_checks_stream_under_collector_memory_limit(self):
        # Force batches on a naive hash join. The two sides have matching primary keys.
        from vega.panna.identity_guard import _KEYS, _DECISIONS, _NAMES
        self.x("RESET ROLE")
        self.x("SET work_mem='2MB'")
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  SELECT 'player','opta','key-'||i,i FROM generate_series(80001,160000) i;
                  INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                  SELECT 'player',i,'Name','name','alias','opta' FROM generate_series(80001,160000) i;
                  INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
                  SELECT 'player','opta','key-'||i,i,'accepted' FROM generate_series(80001,100000) i""")
        self.assertTrue(baseline_report(self.db, create=True)["ok"])
        for table in ('core.entity_names','core.provider_ids','ops.provider_links',
                      'ops.identity_baseline_keys','ops.identity_baseline_names','ops.identity_baseline_decisions'):
            self.x('ANALYZE ' + table)
        self.x("SET ROLE vega_collect")
        for statement in (_KEYS, _DECISIONS, _NAMES):
            with self.subTest(query=statement[:42]):
                plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement).fetchone()[0][0]["Plan"]
                self.assertEqual(plan["Temp Written Blocks"], 0)
