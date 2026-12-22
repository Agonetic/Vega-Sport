"""Registry preservation across capture, native matching, independent writes and replay.

Equal totals can conceal a reassignment. Historical keys must not be reactivated,
a conflict on a different provider must not hide an accepted key, rejected
proposals must leave the registry unchanged, and retry must not move the baseline.
Only new batch claims may be retired by an administrator. A missing baseline or
a concurrent change must stop promotion without printing provider IDs.
An active native addition can retain its current provider key and owner yet
disappear behind a later review, quarantine or redirect. Count each lost key
once, including when its owner had no baseline key. An ignored sibling alias
is key-specific. A deliberately retired addition must not trigger a loss.
Repeated checks must not rewrite registry or batch rows, or scan the registry
a second time just to verify a small set of native additions.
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

    def test_missing_key_inventory_distinguishes_renames_without_exporting_owners(self):
        # A missing key alone cannot be counted a second time as a new redirect.
        # Classify a replacement on a surviving owner separately from orphaned keys.
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','transfermarkt','private_orphan',87009)""")
        self.assertTrue(baseline_report(self.db, create=True)["ok"])
        self.x("DELETE FROM core.provider_ids WHERE provider_key='private_orphan'")
        self.x("UPDATE core.provider_ids SET provider_key='private_changed' WHERE provider_key='private_current'")
        report = baseline_report(self.db)
        self.assertFalse(report["ok"])
        self.assertEqual((report["missing"], report["redirects_changed"]), (2, 0))
        self.assertNotIn("private_", json.dumps(report))
        self.assertNotIn("71001", json.dumps(report["missing_inventory"]))
        self.assertEqual(report["missing_inventory"], [
            dict(kind="player", provider="opta", current=True, owner_exists=True, replacement=True, count=1),
            dict(kind="player", provider="transfermarkt", current=True, owner_exists=False, replacement=False, count=1),
        ])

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

    def test_native_addition_stays_usable_until_retired(self):
        from vega.panna.native_identity import native_claims

        baseline_report(self.db, create=True)
        # A player first observed after sealing has no key in the original snapshot.
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','pitchapi','private_pitch',71003)""")
        batch = require_preserved(self.db)["batch"]
        claim = [("private_added", 71003, 2)]
        self.assertEqual(native_claims(self.db, "player", claim), {"private_added": 71003})

        def versions():
            return self.x("""SELECT a.xmin::text,a.recorded_at,p.xmin::text,p.updated_at
                             FROM ops.native_identity_additions a JOIN core.provider_ids p
                             USING(entity_type,provider,provider_key)""").fetchall()

        original = versions()
        self.assertEqual(len(original), 1)
        # A new session must distinguish its own writes from the cumulative
        # registry. Neither the batch UUID nor a provider key belongs in inventory.
        check = baseline_report(self.db)
        self.assertEqual(check["native_inventory"], [
            {"kind": "player", "provider": "opta", "added": 1, "retired": 0}])
        self.assertNotIn(batch, json.dumps(check))
        self.assertNotIn("private_", json.dumps(check))
        with psycopg.connect(DSN, autocommit=True) as concurrent:
            later = require_preserved(concurrent)
            self.assertEqual((later["batch_additions"], later["run_additions"]), (1, 0))
        for _ in range(2):
            report = require_preserved(self.db)
            self.assertEqual((report["batch"], report["batch_losses"]), (batch, 0))
            self.assertEqual(report["run_additions"], 1)
        self.assertEqual(versions(), original)
        with psycopg.connect(DSN, autocommit=True) as other:
            other.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
                             VALUES ('player','opta','private_sibling',71003,false);
                             INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                             VALUES ('player','opta','private_sibling','N','AMBIGUOUS','ignored')""")
            self.assertTrue(baseline_report(self.db)["ok"])
            hold = """INSERT INTO ops.provider_link_conflicts(entity_type,provider,provider_key,entity_id,reason)
                      VALUES ('player','transfermarkt','private_dispute',71003,'conflict')"""
            for reason, apply, undo in (
                ("quarantine", hold, "DELETE FROM ops.provider_link_conflicts WHERE entity_id=71003"),
                ("ignored", """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                               VALUES ('player','opta','private_added','N','AMBIGUOUS','ignored')""",
                 "DELETE FROM ops.identity_review WHERE provider_key='private_added'"),
                ("pending", """INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,candidate_entity_ids)
                               VALUES ('player','opta','private_question','N','AMBIGUOUS',ARRAY[71003])""",
                 "DELETE FROM ops.identity_review WHERE provider_key='private_question'"),
                ("redirect", "UPDATE core.players SET merged_into=71001 WHERE id=71003",
                 "UPDATE core.players SET merged_into=NULL WHERE id=71003"),
            ):
                with self.subTest(reason=reason):
                    other.execute(apply)
                    try:
                        check = baseline_report(self.db)
                        self.assertEqual((check["hidden"], check["batch_losses"], check["ok"]), (0, 1, False))
                        with self.assertRaises(RuntimeError):
                            require_preserved(self.db)
                    finally:
                        other.execute(undo)
                    self.assertTrue(baseline_report(self.db)["ok"])
            self.assertEqual(other.execute("SELECT ops.retire_native_batch(%s)", (batch,)).fetchone()[0], 1)
            other.execute(hold)
            retired = baseline_report(self.db)
            self.assertEqual((retired["retired"], retired["batch_losses"], retired["ok"]), (1, 0, True))
            self.assertEqual(retired["native_inventory"], [
                {"kind": "player", "provider": "opta", "added": 1, "retired": 1}])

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
        from vega.panna.identity_guard import _BATCH, _KEYS, _DECISIONS, _NAMES
        self.x("RESET ROLE")
        self.x("SET work_mem='2MB'")
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  SELECT 'player','opta','key-'||i,i FROM generate_series(80001,160000) i;
                  INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                  SELECT 'player',i,'Name','name','alias','opta' FROM generate_series(80001,160000) i;
                  INSERT INTO ops.provider_links(entity_type,provider,provider_key,entity_id,rule)
                  SELECT 'player','opta','key-'||i,i,'accepted' FROM generate_series(80001,100000) i""")
        self.assertTrue(baseline_report(self.db, create=True)["ok"])
        require_preserved(self.db)
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  SELECT 'player','opta','after-'||i,i FROM generate_series(170001,170128) i""")
        for table in ('core.entity_names','core.provider_ids','ops.provider_links',
                      'ops.native_identity_additions','ops.identity_baseline_keys',
                      'ops.identity_baseline_names','ops.identity_baseline_decisions'):
            self.x('ANALYZE ' + table)
        self.x("SET ROLE vega_collect")
        previous = """SELECT count(*) FILTER(WHERE a.retired_at IS NULL AND
                         (p.entity_id IS DISTINCT FROM a.entity_id OR NOT p.is_current)),
                         count(*) FILTER(WHERE a.retired_at IS NOT NULL AND p.is_current),
                         count(*) FILTER(WHERE a.retired_at IS NOT NULL),count(DISTINCT a.batch)
                      FROM ops.native_identity_additions a LEFT JOIN core.provider_ids p
                      USING(entity_type,provider,provider_key)"""
        diff = self.x(f"""WITH a AS ({_BATCH}), b AS ({previous})
                          (TABLE a EXCEPT ALL TABLE b) UNION ALL (TABLE b EXCEPT ALL TABLE a)""")
        self.assertEqual(diff.fetchall(), [])
        for statement in (_KEYS, _DECISIONS, _NAMES, _BATCH):
            with self.subTest(query=statement[:42]):
                plan = self.x("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + statement).fetchone()[0][0]["Plan"]
                self.assertEqual(plan["Temp Written Blocks"], 0)
                if statement == _BATCH:
                    def scans(node):
                        if node.get("Relation Name") == "provider_ids":
                            yield (node["Actual Rows"] + node.get("Rows Removed by Filter", 0)) * node["Actual Loops"]
                        for child in node.get("Plans", []):
                            yield from scans(child)
                    self.assertLessEqual(sum(scans(plan)), 256)
