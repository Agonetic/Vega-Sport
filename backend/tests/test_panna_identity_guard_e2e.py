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
