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

Approved corrections (written before the implementation):
- An operator retires, removes or moves a wrong Opta key with the supported commands. The next
  imports must continue, on every later run, without editing the sealed baseline.
- The approval covers the exact owner and status that the command wrote. Any later change without
  a command must stop the import again. So must the same change made without a command.
- A dry run or a rolled back command approves nothing. No role can write an approval by hand.
- A removed wrong key must not come back through the import. The Opta file still lists it, so the
  import must skip it instead of failing on the refused link. An operator links it to its real owner.
- A key that this import added can be corrected the same way.
- Another job may later merge the approved owner. The key follows the merge.
"""
import json
import os
import unittest

import psycopg
from template_base import fresh, is_disposable_local_dsn
from vega.panna import identity_guard as guard
from vega.panna.identity_cli import manage_entity_alias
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

    def test_routine_calendar_updates_do_not_stop_native_identity_imports(self):
        # A public calendar file names a match by its date and teams. Moving or
        # withdrawing a fixture is the normal daily job, so the seal must stay
        # valid. Losing an Opta or PitchAPI match key is still reported.
        from datetime import datetime, timezone
        from vega.sources import open_matchday

        def publish(*fixtures):
            now = datetime(2026, 12, 21, 12, tzinfo=timezone.utc)
            with self.db.transaction():
                open_matchday.save(self.db, "POR_2_segunda-liga", "Segunda Liga", "2026/2027", [], [
                    dict(date=day, home=home, away=away, gw="15") for day, home, away in fixtures], now)

        shared = ("2026-12-20", "Shared", "Match")
        stays = ("2026-12-23", "Gamma", "Delta")
        find = "SELECT entity_id FROM core.provider_ids WHERE provider='open_matchday' AND provider_key LIKE %s"
        publish(shared, ("2026-12-22", "Alpha", "Beta"), stays)
        match, = self.x(find, ("%2026-12-22|Alpha|Beta",)).fetchone()
        # The writer refuses to move a match that another provider also names.
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  SELECT 'match',p::core.provider,'private_'||p,id FROM unnest(ARRAY['opta','pitchapi']) p,
                  LATERAL (SELECT entity_id id FROM core.provider_ids WHERE provider_key LIKE '%|Shared|Match') m""")
        sealed = baseline_report(self.db, create=True)
        self.assertTrue(sealed["ok"])

        publish(shared, ("2027-02-10", "Alpha", "Beta"), stays)
        self.assertEqual(self.x(find, ("%2027-02-10|Alpha|Beta",)).fetchone(), (match,))
        moved = baseline_report(self.db)
        self.assertEqual((moved["ok"], moved["missing"]), (True, 0))
        publish(shared, ("2027-02-10", "Alpha", "Beta"))
        # The sealed copy of its key must not keep a withdrawn fixture on the site.
        self.assertEqual(self.x("SELECT count(*) FROM core.matches WHERE home_team_name='Gamma'").fetchone(), (0,))
        self.assertIsNone(self.x(find, ("%|Gamma|Delta",)).fetchone())
        withdrawn = baseline_report(self.db)
        self.assertEqual((withdrawn["ok"], withdrawn["missing"]), (True, 0))
        self.assertEqual(withdrawn["baseline_keys"], sealed["baseline_keys"] - 1)
        require_preserved(self.db)
        self.x("SELECT set_config('vega.native_identity_batch','',false)")

        for key in ("private_opta", "private_pitchapi"):
            with self.subTest(key=key), self.db.transaction(force_rollback=True):
                self.x("DELETE FROM core.provider_ids WHERE provider_key=%s", (key,))
                self.assertEqual(self.x(guard._KEYS).fetchone()[2], 1)

    def test_import_continues_after_other_jobs_and_stops_on_opta_loss(self):
        # One moved fixture, Wikidata change, Transfermarkt dispute or merge used
        # to stop every later import: the one-time seal has no supported renewal.
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','wikidata','Q1',71001)""")
        baseline_report(self.db, create=True)

        def after(sql):
            with self.db.transaction(force_rollback=True):
                self.x(sql)
                keys = dict(zip(guard._FIELDS, self.x(guard._KEYS).fetchone(), strict=True))
                return keys, keys["opta_keys_lost"]

        for name, sql in dict(
            wikidata="UPDATE core.provider_ids SET is_current=false WHERE provider_key='Q1'",
            dispute="UPDATE ops.provider_links SET quarantined_at=now() WHERE entity_id=71002",
            opta_owner_dispute="""INSERT INTO ops.provider_link_conflicts(entity_type,provider,provider_key,entity_id,reason)
                                  VALUES ('player','transfermarkt','private_other',71001,'conflict')""",
            merge="""UPDATE core.players SET merged_into=71003 WHERE id=71001;
                     UPDATE core.provider_ids SET entity_id=71003 WHERE entity_id=71001""",
        ).items():
            with self.subTest(ordinary=name):
                self.assertEqual(after(sql)[1], 0)
        for name, sql in dict(
            deleted="DELETE FROM core.provider_ids WHERE provider_key='private_current'",
            moved="UPDATE core.provider_ids SET entity_id=71003 WHERE provider_key='private_current'",
            retired="UPDATE core.provider_ids SET is_current=false WHERE provider_key='private_current'",
        ).items():
            with self.subTest(loss=name):
                self.assertEqual(after(sql)[1], 1)

        # The same rule through the real entry point, on committed changes.
        self.x("UPDATE core.provider_ids SET is_current=false WHERE provider_key='Q1'")
        report = require_preserved(self.db)
        self.assertEqual((report["ok"], report["drift"], report["demoted"]), (False, True, 1))
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','opta','private_added',71003)""")
        with psycopg.connect(DSN, autocommit=True) as other:
            other.execute("UPDATE core.provider_ids SET entity_id=71002 WHERE provider_key='private_added'")
        with self.assertRaises(RuntimeError) as stopped:
            require_preserved(self.db)
        self.assertEqual(stopped.exception.report["batch_keys_lost"], 1)

    def alias(self, target, **changes):
        return manage_entity_alias(self.db, entity_type="player", target_id=target, **changes)

    def lost(self):
        return dict(zip(guard._FIELDS, self.x(guard._KEYS).fetchone(), strict=True))["opta_keys_lost"]

    def test_an_approved_correction_is_the_new_expected_state(self):
        baseline_report(self.db, create=True)
        self.alias(71001, set_provider_ids=["opta:private_new"], dry_run=True)
        self.assertEqual(self.x("SELECT count(*) FROM ops.identity_corrections").fetchone()[0], 0)
        self.alias(71001, set_provider_ids=["opta:private_new"])
        self.assertEqual(self.x("""SELECT provider_key,entity_id,is_current,actor FROM ops.identity_corrections
                                   ORDER BY id""").fetchall(),
                         [("private_current", 71001, False, "entity-alias"), ("private_new", 71001, True, "entity-alias")])
        for _ in range(2):
            report = require_preserved(self.db)
            self.assertEqual((report["opta_keys_lost"], report["demoted"], report["corrected"]), (0, 0, 1))
            self.x("RESET vega.native_identity_batch")
        self.assertNotIn("private_", json.dumps(report))
        for name, sql in dict(
            reactivated="""UPDATE core.provider_ids SET is_current=false WHERE provider_key='private_new';
                           UPDATE core.provider_ids SET is_current=true WHERE provider_key='private_current'""",
            moved="UPDATE core.provider_ids SET entity_id=71003 WHERE provider_key='private_current'",
            deleted="DELETE FROM core.provider_ids WHERE provider_key='private_current'",
        ).items():
            with self.subTest(unapproved=name), self.db.transaction(force_rollback=True):
                self.x(sql)
                # The sealed state itself is no longer the approved one.
                self.assertEqual(self.lost(), 1)

    def test_a_removed_wrong_key_can_move_to_its_real_owner_and_follow_a_merge(self):
        baseline_report(self.db, create=True)
        self.alias(71001, replace_wrong_keys=["opta:private_current"])
        report = require_preserved(self.db)
        self.assertEqual((report["opta_keys_lost"], report["missing"], report["corrected"]), (0, 0, 1))
        with self.assertRaises(psycopg.errors.CheckViolation):
            self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                      VALUES ('player','opta','private_current',71001)""")
        self.x("RESET vega.native_identity_batch")
        self.alias(71002, set_provider_ids=["opta:private_current"])
        report = require_preserved(self.db)
        self.assertEqual((report["opta_keys_lost"], report["reassigned"], report["corrected"]), (0, 0, 1))
        self.x("RESET vega.native_identity_batch")
        self.x("""UPDATE core.players SET merged_into=71003 WHERE id=71002;
                  UPDATE core.provider_ids SET entity_id=71003 WHERE entity_id=71002""")
        self.assertEqual(self.lost(), 0)
        self.x("UPDATE core.provider_ids SET entity_id=71001 WHERE provider_key='private_current'")
        self.assertEqual(self.lost(), 1)

    def test_the_import_skips_a_removed_key_that_the_file_still_lists(self):
        from vega.panna.native_identity import native_claims, native_holds

        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','pitchapi','p_AAAAAA',71001),('player','pitchapi','p_BBBBBB',71003)""")
        baseline_report(self.db, create=True)
        self.alias(71001, replace_wrong_keys=["opta:private_current"])
        require_preserved(self.db)
        self.assertTrue(native_holds(self.db, "player").blocked("private_current", 71001))
        claimed = native_claims(self.db, "player", [("private_current", 71001, 3), ("private_right", 71003, 3)])
        self.assertEqual(claimed, {"private_right": 71003})
        self.x("RESET vega.native_identity_batch")
        self.assertEqual(require_preserved(self.db)["opta_keys_lost"], 0)

    def test_a_key_added_by_the_import_can_be_corrected(self):
        baseline_report(self.db, create=True)
        require_preserved(self.db)
        self.x("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                  VALUES ('player','opta','private_added',71003)""")
        self.x("RESET vega.native_identity_batch")
        with self.db.transaction(force_rollback=True):
            self.x("UPDATE core.provider_ids SET is_current=false WHERE provider_key='private_added'")
            self.assertEqual(self.x(guard._BATCH_KEYS).fetchone()[0], 1)
        self.alias(71003, set_provider_ids=["opta:private_right"])
        self.assertEqual(self.x(guard._BATCH_KEYS).fetchone()[0], 0)
        self.assertEqual(require_preserved(self.db)["batch_keys_lost"], 0)

    def test_an_approval_cannot_be_written_by_hand_or_survive_a_rollback(self):
        baseline_report(self.db, create=True)
        for sql in (
            """INSERT INTO ops.identity_corrections(entity_type,provider,provider_key,entity_id,is_current,actor)
               VALUES ('player','opta','private_current',71003,true,'me')""",
            "DELETE FROM ops.identity_corrections",
            "UPDATE ops.identity_corrections SET entity_id=71003",
        ):
            with self.subTest(sql=sql[:6]), self.assertRaises(psycopg.errors.InsufficientPrivilege):
                self.x(sql)
        with self.db.transaction(force_rollback=True):
            self.alias(71001, set_provider_ids=["opta:private_new"])
        self.assertEqual(self.x("SELECT count(*) FROM ops.identity_corrections").fetchone()[0], 0)
        # The approval ends with the command's transaction.
        self.alias(71001, set_provider_ids=["opta:private_new"])
        self.x("UPDATE core.provider_ids SET entity_id=71003 WHERE provider_key='private_current'")
        self.assertEqual(self.x("SELECT count(*) FROM ops.identity_corrections").fetchone()[0], 2)
        with self.assertRaises(RuntimeError):
            require_preserved(self.db)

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
                        # The audit reports it. The key itself is intact, so the
                        # import continues and withholds only this entity.
                        kept = require_preserved(self.db)
                        self.assertEqual((kept["batch_keys_lost"], kept["drift"]), (0, True))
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
