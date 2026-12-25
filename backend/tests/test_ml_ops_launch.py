"""Launch rehearsal on disposable PG18, with real role grants and a private UDS.

Negative controls precede activation. An unsigned, changed or stale reply, a
withdrawn XI, a retired alias, changed history, or a partial upload must never
authorize issuance. Kill after native fsync and again after staging. Check both
cold restart paths, record hashes, immutable rows, plans and bounded summaries.
Also interrupt the private candidate before/after sync, and destroy or tear the
visible record. An uncertain stage is never absence. A cold partner must reuse
the original cutoff, even one microsecond later. Midnight fixtures must retain
the released lag and cannot borrow future observations or synthetic empty days.

Race an independent XI withdrawal against signed T60 publication. SQL must
see a revision committed during its lock wait, but never a later revision.
Neither replay nor a cold restart may replace a rejected receipt, suppress
its partner, forget J2 evidence or turn a verifier outage into a miss.
"""

from concurrent.futures import Future, ThreadPoolExecutor
from datetime import date, datetime, timedelta
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import resource
import sys
import threading
import time
from unittest.mock import patch

import test_ml_matchnet_v51
from test_ml_ops_runtime_cef import (
    CH,
    DAY,
    EVIDENCE,
    FIXTURE,
    HASH,
    INC,
    MODEL,
    MeasuredCursor,
    RuntimeFixture,
    UTC,
    WIRE,
    xi,
)
from test_ml_ops_infra_abd import BUCKET, ENTRY, S3
from vega import ml_archive, ml_feature_prep as prep, ml_grid, ml_ledger, ml_runtime, ml_scheduler
from vega import ml_matchnet_v51 as mn
from vega import forecast, ml_exporter as export, ml_matchnet_inputs as schema, ml_opta_history, ml_registry, ml_settlement, xg


class Launch(RuntimeFixture):
    def setUp(self):
        super().setUp()
        # The independent verifier serializes timestamptz through to_jsonb.
        # Match the canonical receipt timezone even on local non-UTC clusters.
        self.db.execute("SET TIME ZONE 'UTC'")
        self.s3 = S3()
        self.kw["archive"] = self.archive = ml_archive.S3ReceiptArchive(
            BUCKET, secret=self.secret, key_id="cef", client=self.s3
        )
        self.socket_key = os.urandom(32)
        self.evaluator_key = os.urandom(32)
        self.db.execute("TRUNCATE ops.opta_source_calendars")
        self.config = dict(competition_ids=[61], public_info_cutoff="2026-09-15", geometric_xg={})

    def serve(self, task, ledger):
        from vega import ml_matchnet_wire as wire

        spec = importlib.util.spec_from_file_location("entrypoint", ENTRY)
        entry = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(entry)
        self.entry = entry
        entry.MANIFEST_SHA256 = self.digest

        # The real socket server, protocol, pins, native files and snapshots.
        # Only the numerical CLI and child interpreter are substituted.
        def dispatch(root, command, folder, path):
            entry.check_files(root)
            if command == "settle":
                return {"settled": len(json.loads(path.read_bytes()))}
            return self.verified.cli(command, folder, path, 10)

        entry.dispatch = dispatch
        entry.feature_digest = lambda *args: "7a" * 32
        work = self.directory / task / "work"
        work.mkdir(parents=True)
        self.assertFalse(any(work.iterdir()))
        sock = work / "matchnet.sock"
        server = self.enterContext(
            entry.server(self.release, ledger, sock, secret=self.socket_key, evaluator_secret=self.evaluator_key)
        )
        t = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.02}, daemon=True)
        t.start()
        self.addCleanup(t.join, 3)
        self.addCleanup(server.shutdown)
        with patch.object(
            wire, "RUNNER_SHA256", self.verified.file_hashes["programs/p02_vega_matchnet/v5_1/shadow.py"]
        ):
            client = ml_runtime.SocketAdapter(sock, secret=self.socket_key, timeout_seconds=4)
        self.kw.update(adapter=client, ledger=ledger)
        self.assertEqual(client.healthcheck()["verified"], self.digest)
        return server

    def test_native_task_loss_before_reply_then_empty_disk_with_only_s3(self):
        for i in range(2):
            mid = 8200 + i
            ko = self.start + timedelta(hours=48, minutes=3)
            self.schedule(mid, ko)
            durable = self.directory / f"efs{i}"
            first = self.serve(f"old{i}", durable)
            adapter = self.kw["adapter"]
            if i == 0:
                # The child has fsynced a receipt. No runner reply or S3 stage yet.
                original = adapter.issue

                def lost_response(*args, **kwargs):
                    original(*args, **kwargs)
                    raise ConnectionResetError

                stop = patch.object(adapter, "issue", side_effect=lost_response)
            else:
                stop = patch.object(mn, "_publish_native", side_effect=ConnectionResetError)
            with stop:
                self.assertTrue(self.tick()["errors"])
            first.shutdown()
            raw = next((durable / "records").glob("*.json")).read_bytes()
            record = json.loads(raw)["record"]
            grid_sha = ml_grid.encode_score_grid(record["grid"], expected_size=17)[1]
            # Even loss of the reply to the scheduler's caller is now after
            # the signed precommit, before the final Sport publication.
            self.assertEqual(len([k for k in self.s3.objects if k.startswith("matchnet/staging/")]), i + 1)
            if i:
                durable = self.directory / "brand-new-disk"
            self.serve(f"new{i}", durable)
            with patch.object(ml_scheduler, "_now", return_value=ko - timedelta(hours=47)):
                self.assertEqual(self.tick()["reconciled"], 1)
            key = next(k for k in self.s3.objects if f"/2026-{mid}/J2/{CH}." in k)
            mirrored = ml_ledger.reconcile_archived_receipt_to_ledger(
                self.receipt_verifier, archive=self.archive, receipt_key=key
            )
            # Recompute under apply_forecast_scope's serialization settings,
            # independent of the test cluster's local time zone.
            with self.db.transaction():
                self.db.execute("SET LOCAL TimeZone='UTC'; SET LOCAL bytea_output='hex'; SET LOCAL extra_float_digits=3")
                db = self.db.execute(
                    """SELECT issued_at,grid_sha256,record_sha256,
                    sha256(convert_to((to_jsonb(i)-'record_sha256')::text,'UTF8'))
                    FROM ml_shadow.forecast_issues i WHERE issue_id=%s""",
                    (mirrored["issue_id"],),
                ).fetchone()
            self.assertEqual(db[:3], (datetime.fromisoformat(record["issued"]), grid_sha, db[3]))
            self.assertEqual(mirrored["record_sha256"], db[2])
            self.assertEqual(self.calls.count("issue"), i + 1)
            self.assertEqual(next((durable / "records").glob("*.json")).read_bytes(), raw)
            self.assertEqual(
                mn.replay_and_verify_matchnet_issue(
                    self.evaluator, adapter=self.kw["adapter"], archive=self.archive, issue_id=mirrored["issue_id"]
                )["cells"],
                289,
            )
            schedule = [
                dict(
                    match_id=str(mid), kickoff=ko.isoformat(), goals=[0, 0], fallback_J2=False, fallback_T60=False
                )
            ]
            with self.assertRaises(PermissionError):
                self.kw["adapter"].settle(ledger=durable, schedule=schedule)
            self.kw["adapter"].evaluator_secret = self.evaluator_key
            self.assertEqual(self.kw["adapter"].settle(ledger=durable, schedule=schedule), {"settled": 1})
            self.proof(
                f"recovery-{i}",
                dict(
                    issued_at=db[0].isoformat(),
                    grid_sha256=db[1].hex(),
                    record_sha256=db[2].hex(),
                    native_sha256=HASH(record).hex(),
                    issued=self.calls.count("issue"),
                ),
            )

    def proof(self, name, data):
        if EVIDENCE:
            dest = Path(EVIDENCE)
            dest.mkdir(exist_ok=True, parents=True)
            (dest / (name + ".json")).write_bytes(WIRE(data))

    def _withdrawal_fixture(self, mid):
        # J2 and T60 are 47 hours apart. As in Runtime.seed_second_block,
        # owner-load only the historical controls from a real published pair.
        # Do not backdate the verifier, collector or any T60 database row.
        self.schedule(mid - 1, self.start + timedelta(hours=48, minutes=1))
        self.assertEqual(self.tick()["published"], 2)
        deadline = self.start + timedelta(minutes=3)
        self.seed_ids(mid, deadline + timedelta(hours=1))
        self.observe(mid)
        self.tick_registration()
        j2 = self.opportunity(mid, "J2")
        previous = self.db.execute("""
            INSERT INTO ml_shadow.forecast_issues
            SELECT f.* FROM ml_shadow.forecast_issues i
            JOIN ml_shadow.forecast_opportunities j ON j.opportunity_id=%s
            CROSS JOIN LATERAL jsonb_populate_record(i, jsonb_build_object(
                'issue_id',gen_random_uuid(),'opportunity_id',j.opportunity_id,'idempotency_key',gen_random_uuid(),
                'issued_at',j.target_issue_at,'recorded_at',j.target_issue_at,'computed_at',j.target_issue_at,
                'latest_observation_at',j.target_issue_at,'latest_available_at',j.target_issue_at)) f
            WHERE i.opportunity_id=%s RETURNING system_id,issue_id,record_sha256
        """, (j2, self.opportunity(mid - 1, "J2"))).fetchall()
        self.assertEqual(len(previous), 2)
        return self.opportunity(mid, "T60"), deadline, {s: (iid, sha) for s, iid, sha in previous}

    def _race_withdrawal(self, mid, oid, delta, *, cold):
        # Anchor the test publisher's clock to 233's *actual* insertion
        # timestamp. Use a second session to hold the real F9 transaction through the S3
        # create, then release it only once the real verifier is waiting.
        started, stamp = threading.Event(), Future()

        class PublisherClock:
            @staticmethod
            def now(tz):
                started.set()
                return stamp.result(timeout=10)

        def publish(bound, *, archive):
            return ml_ledger._publish(bound, archive, PublisherClock.now(UTC))

        # In a cold restart both uploads precede SQL. For live publication
        # the incumbent wins first and only the challenger races the revision.
        if cold:
            clock = patch.object(ml_ledger, "publish_external_forecast", publish)
            self.receipt_verifier.execute("SET default_transaction_isolation='repeatable read'")
        else:
            clock = patch.object(test_ml_matchnet_v51, "datetime", PublisherClock)
        collector = self.observation_collector
        with clock, ThreadPoolExecutor(1) as pool, collector.transaction():
            running = pool.submit(self.tick)
            self.assertTrue(started.wait(10))
            if cold:
                self.observe(mid, status="withdrawn")
            else:
                self.assertFalse(self.feed(mid, confirmed=False)["confirmed"])
            withdrawn = collector.execute("""
                SELECT min(db_recorded_at) FROM ml_shadow.lineup_observations
                WHERE season_id=2026 AND match_id=%s AND confirmation_status='withdrawn'
            """, (mid,)).fetchone()[0]
            issued = withdrawn.astimezone(UTC) - delta
            self.db.execute("SELECT pg_sleep_until(%s)", (issued,))
            stamp.set_result(issued)
            if cold:
                # The isolation guard also raises 23514, before taking the
                # lock. Neither receipt has a permanent verdict at this point.
                self.assertEqual(running.result(timeout=10)["mirror_pending"], 2)
            else:
                end = time.monotonic() + 10
                while not collector.execute("SELECT pg_backend_pid()=ANY(pg_blocking_pids(%s))",
                                            (self.receipt_verifier.info.backend_pid,)).fetchone()[0]:
                    self.assertLess(time.monotonic(), end)
                    time.sleep(.005)
        if cold:
            self.receipt_verifier.execute("RESET default_transaction_isolation")
        return running.result(), withdrawn

    def _check_withdrawal(self, delta, *, cold=False):
        mid = 8601 + int(cold)*10 + (delta // timedelta(microseconds=1) if abs(delta) < timedelta(seconds=1) else 3)
        oid, deadline, prior = self._withdrawal_fixture(mid)
        initial, withdrawn = self._race_withdrawal(mid, oid, delta, cold=cold)
        keys = {s: f"receipts/{self.exp}/2026-{mid}/T60/{s}.json" for s in (CH, INC)}
        versions = {s: self.s3.objects[key].copy() for s, key in keys.items()}
        signed = {s: ml_archive.read_receipt(self.archive, key)[0] for s, key in keys.items()}
        self.assertEqual(withdrawn - schema.timestamp(signed[INC if cold else CH]["issued_at"]), delta)
        rejected = {INC, CH} if cold else {CH} if delta < timedelta(0) else set()
        if not cold:
            self.assertEqual(initial["mirror_pending"], 0, initial)
            self.assertEqual(initial["published"], 2 - len(rejected))
        self.assertEqual(self.calls.count("issue"), 2)

        def events():
            return self.db.execute("""
                SELECT system_id,event_type,reason_code,evidence_sha256,xmin
                FROM ml_shadow.forecast_opportunity_events
                WHERE opportunity_id=%s AND event_type<>'registered' ORDER BY event_id
            """, (oid,)).fetchall()

        def attempts():
            return self.db.execute("""
                SELECT system_id,error_code,xmin FROM ml_shadow.forecast_attempts
                WHERE opportunity_id=%s AND outcome='failed' AND starts_with(error_code,'RECEIPT_REJECTED:')
                ORDER BY system_id
            """, (oid,)).fetchall()

        def retry(offset):
            self.kw["sources"] = prep.Sources(self.root)
            with patch.object(ml_scheduler, "_now", return_value=deadline + offset):
                result = self.tick()
            self.assertEqual(result["mirror_pending"], 0, result)
            return result

        self.assertEqual(events(), [])
        us = timedelta(microseconds=1)
        for offset in (-us, timedelta(0)):
            before = retry(offset)
            self.assertFalse(before["fallbacks"])
            self.assertEqual(events(), [])
            for system in (CH, INC):
                self.assertEqual(before["systems"][system]["due"], int(system in rejected))
                self.assertEqual(before["systems"][system]["operational_fallback"], 0)
        failures = attempts()
        self.assertCountEqual([(s, code) for s, code, _ in failures], [
            (s, "RECEIPT_REJECTED:23514:XI_CHANGED:" + hashlib.sha256(versions[s]["data"]).hexdigest())
            for s in rejected
        ])
        params = dict(oid=oid, systems=list(ml_scheduler.SYSTEMS), prefix=ml_ledger.ReceiptRejected.PREFIX)
        parity = f"""
            WITH original AS (SELECT to_jsonb(s) FROM ({ml_scheduler.STATUS}) s),
                 recovery AS (SELECT to_jsonb(r)-'rejection' FROM ({ml_scheduler.RECOVERY_STATUS}) r)
            (TABLE original EXCEPT ALL TABLE recovery) UNION ALL (TABLE recovery EXCEPT ALL TABLE original)
        """
        self.assertEqual(self.writer.execute(parity, params).fetchall(), [])
        plans = {}
        with patch.object(MeasuredCursor, "plans", plans):
            status = ml_scheduler._status(self.writer, dict(opportunity_id=oid))
        self.assertEqual({s: r["rejection"] for s, r in status.items() if r["rejection"]},
                         {s: code for s, code, _ in failures})
        self.assertEqual(len(plans), 1)
        self.proof(f"withdrawal-{delta // us}-cold-{cold}-plans", plans)
        results = []
        for offset in (us, timedelta(minutes=10), DAY):
            result = retry(offset)
            self.assertEqual(result["closed"], int(offset == us))
            self.assertEqual(result["reconciled"], 0)
            self.assertEqual(attempts(), failures)
            self.assertEqual({s: self.s3.objects[k] for s, k in keys.items()}, versions)
            self.assertTrue(all(self.s3.puts.count(k) == 1 for k in keys.values()))
            self.assertEqual(self.calls.count("issue"), 2)
            self.assertCountEqual([(f["system"], f["issue_id"]) for f in result["fallbacks"]],
                                  [(s, str(prior[s][0])) for s in rejected])
            if offset == us:
                terminal = events()
                self.assertEqual([e[1] for e in terminal], ["missed"] * len(rejected) + ["closed"])
                self.assertCountEqual([(s, reason, sha) for s, _, reason, sha, _ in terminal[:-1]],
                                      [(s, "MISSING_CONFIRMED_XI", prior[s][1]) for s in rejected])
                self.assertEqual(len({e[-1] for e in terminal}), 1)
            self.assertEqual(events(), terminal)
            results.append(dict(offset=str(offset), pending=result["mirror_pending"], closed=result["closed"]))
        issues = self.db.execute("""
            SELECT system_id,issued_at,receipt_sha256 FROM ml_shadow.forecast_issues
            JOIN ml_shadow.forecast_receipt_mirrors USING(issue_id) WHERE opportunity_id=%s
        """, (oid,)).fetchall()
        self.assertCountEqual(issues, [(s, schema.timestamp(signed[s]["issued_at"]),
                                       hashlib.sha256(versions[s]["data"]).digest()) for s in keys if s not in rejected])
        ml_ledger.record_match_outcome(
            self.evaluator, season_id=2026, match_id=mid, source="regulation", status="finished",
            home_goals_90=2, away_goals_90=1, regulation_complete=True, observed_at=deadline + timedelta(hours=4))
        settlement = ml_settlement._horizon(self.evaluator, self.exp, "T60", deadline + DAY, 1)
        self.assertEqual(settlement["paired"]["jointly_evaluated"], int(not rejected))
        for system in (CH, INC):
            cohort = settlement["cohorts"][system]
            self.assertEqual(cohort["operational_fallback"]["n"], int(system in rejected))
            self.assertEqual(cohort["confirmed_xi_t60"]["n"], int(system not in rejected))
        self.proof(f"withdrawal-{delta // us}-cold-{cold}", dict(
            withdrawn=withdrawn.isoformat(), stamps={s: doc["issued_at"] for s, doc in signed.items()},
            errors=[code for _, code, _ in failures], retries=results, cohorts=settlement["cohorts"]))

    def test_replacement_after_both_receipts_rejected(self):
        # The old signed bytes, staging proof and EFS record all survive.
        # A new opportunity must issue, replay, expire and seal exactly once.
        mid = 8591
        self.schedule(mid, self.start + timedelta(minutes=63))
        self.observe(mid)
        self.tick_registration()
        old = self.opportunity(mid, "T60")
        self._race_withdrawal(mid, old, -timedelta(microseconds=1), cold=True)
        self.assertEqual(self.tick()["mirror_pending"], 0)
        self.assertEqual(self.db.execute("""
            SELECT count(*) FROM ml_shadow.forecast_attempts
            WHERE opportunity_id=%s AND starts_with(error_code,'RECEIPT_REJECTED:')
        """, (old,)).fetchone()[0], 2)
        versions = {k: v.copy() for k, v in self.s3.objects.items()}
        original = mn._record_path(self.native, str(mid), "T60")
        raw = original.read_bytes()
        self.serve("revision", self.native)
        self.schedule(mid, self.start + timedelta(minutes=64))
        self.observe(mid)
        self.tick_registration()
        new = self.opportunity(mid, "T60")
        self.assertNotEqual(old, new)
        result = self.tick()
        self.assertEqual((result["mirror_pending"], result["published"]), (0, 2), result)
        self.assertEqual(original.read_bytes(), raw)
        self.assertTrue(all(self.s3.objects[k] == v for k, v in versions.items()))
        rows = self.db.execute("""SELECT issue_id,system_id FROM ml_shadow.forecast_issues
            WHERE opportunity_id=%s AND is_canonical_primary""", (new,)).fetchall()
        self.assertCountEqual([s for i,s in rows], [INC, CH])
        iid = next(i for i,s in rows if s == CH)
        replay = mn.replay_and_verify_matchnet_issue(
            self.evaluator, adapter=self.kw["adapter"], archive=self.archive, issue_id=iid)
        self.assertTrue(replay["verified"])
        with patch.object(ml_scheduler, "_now", return_value=self.start + DAY):
            self.assertEqual(self.tick()["mirror_pending"], 0)
        sealed = ml_ledger.seal_daily_digest(self.evaluator, self.archive, self.start.date(), self.start + 2*DAY)
        self.assertEqual(sealed["issue_count"], 2)
        self.proof("replacement", dict(old=str(old), new=str(new), sealed=sealed["issue_count"]))

    def test_withdrawal_one_microsecond_after_publication(self):
        self._check_withdrawal(timedelta(microseconds=1))

    def test_withdrawal_one_microsecond_before_publication(self):
        self._check_withdrawal(timedelta(microseconds=-1))

    def test_withdrawal_one_second_before_publication(self):
        self._check_withdrawal(timedelta(seconds=-1))

    def test_withdrawal_cold_recovery_both_systems(self):
        self._check_withdrawal(timedelta(microseconds=-1), cold=True)

    def test_incumbent_withdrawal_does_not_consume_challenger_slot(self):
        mid = 8583
        oid, deadline, prior = self._withdrawal_fixture(mid)
        original = ml_ledger.publish_external_forecast

        def withdraw(bound, *, archive):
            self.observe(mid, status="withdrawn")
            return original(bound, archive=archive)

        with patch.object(ml_ledger, "publish_external_forecast", withdraw):
            first = self.tick()
        self.assertEqual((first["published"], first["mirror_pending"]), (0, 0), first)
        self.assertEqual(first["fallbacks"], [])
        self.observe(mid)  # A genuinely new XI, still before the deadline.
        self.assertEqual(self.tick()["published"], 1)
        with patch.object(ml_scheduler, "_now", return_value=deadline + DAY):
            result = self.tick()
        self.assertEqual(result["fallbacks"], [
            dict(system=INC, issue_id=str(prior[INC][0]), opportunity_id=str(oid))
        ])
        self.assertEqual(self.db.execute("SELECT system_id FROM ml_shadow.forecast_issues WHERE opportunity_id=%s",
                                         (oid,)).fetchall(), [(CH,)])

    def test_native_recovery_rejection_after_expiry_keeps_dated_opta_pins(self):
        mid = 8585
        oid, deadline, prior = self._withdrawal_fixture(mid)
        issue = self.adapter.issue

        def withdraw(*args, **kwargs):
            self.observe(mid, status="withdrawn")
            return issue(*args, **kwargs)

        with (patch.object(self.adapter, "issue", withdraw),
              patch.object(mn, "_publish_native", side_effect=ConnectionResetError)):
            self.assertEqual(self.tick()["published"], 1)
        self.kw["ledger"] = self.directory / "cold"
        with patch.object(ml_scheduler, "_now", return_value=deadline + timedelta(microseconds=1)):
            result = self.tick()
        self.assertEqual(result["mirror_pending"], 0, result)
        self.assertEqual(result["fallbacks"], [
            dict(system=CH, issue_id=str(prior[CH][0]), opportunity_id=str(oid))
        ])
        key = f"receipts/{self.exp}/2026-{mid}/T60/{CH}.json"
        doc, _ = ml_archive.read_receipt(self.archive, key)
        self.assertEqual(self.db.execute("""
            SELECT count(*) FROM ml_shadow.opta_identity_mappings
            WHERE identity_map_sha256=%s AND valid_from<=%s AND bound_at<=%s
        """, (bytes.fromhex(doc["identity_map_sha256"]), doc["candidate"]["latest_available_at"],
              doc["issued_at"])).fetchone(), (22,))
        self.assertEqual(self.calls.count("replay"), 1)

    def test_retired_opta_binding_during_inference_rejects_only_the_challenger(self):
        mid = 8586
        oid, deadline, prior = self._withdrawal_fixture(mid)
        issue = self.adapter.issue

        def retire(*args, **kwargs):
            self.db.execute("""UPDATE core.provider_ids SET is_current=false
                WHERE entity_type='player' AND provider='opta' AND entity_id=10100""")
            return issue(*args, **kwargs)

        try:
            with patch.object(self.adapter, "issue", retire):
                result = self.tick()
            self.assertEqual((result["mirror_pending"], result["published"]), (0, 1), result)
            self.assertEqual(result["errors"], [dict(system=CH, opportunity_id=str(oid), reason="XI_IDENTITY")])
        finally:
            self.db.execute("""UPDATE core.provider_ids SET is_current=true
                WHERE entity_type='player' AND provider='opta' AND entity_id=10100""")
        # A later reactivation cannot retroactively validate the rejected bytes.
        with patch.object(ml_scheduler, "_now", return_value=deadline + DAY):
            result = self.tick()
        self.assertEqual((result["mirror_pending"], result["reconciled"]), (0, 0))
        self.assertEqual(self.db.execute("""
            SELECT event_type FROM ml_shadow.forecast_opportunity_events
            WHERE opportunity_id=%s ORDER BY event_id
        """, (oid,)).fetchall(), [("registered",), ("missed",), ("closed",)])
        self.assertEqual(result["fallbacks"], [
            dict(system=CH, issue_id=str(prior[CH][0]), opportunity_id=str(oid))
        ])

    def test_j2_rejected_cutoff_is_not_an_xi_miss_or_an_early_close(self):
        mid = 8587
        deadline = self.start + timedelta(minutes=3)
        self.schedule(mid, deadline + 2 * DAY)
        publish = ml_ledger._publish

        def unequal(bound, *args):
            candidate = bound["candidate"]
            if candidate["system_id"] == CH:
                cutoff = schema.timestamp(candidate["latest_available_at"]) - timedelta(microseconds=1)
                candidate["latest_available_at"] = cutoff.isoformat()
            return publish(bound, *args)

        with patch.object(ml_ledger, "_publish", unequal):
            result = self.tick()
        self.assertEqual((result["mirror_pending"], result["published"]), (0, 1))
        with patch.object(ml_scheduler, "_now", return_value=deadline):
            self.assertEqual(self.tick()["closed"], 0)
        self.assertEqual(self.rows("forecast_opportunity_events", "event_type,system_id"),
                         [("registered", None)] * 2)
        with patch.object(ml_scheduler, "_now", return_value=deadline + timedelta(microseconds=1)):
            result = self.tick()
        self.assertEqual((result["closed"], result["fallbacks"]), (1, []))
        self.assertEqual(result["systems"][CH]["missed_by_reason"], {"UNEQUAL_EVIDENCE_CUTOFFS": 1})
        key = f"receipts/{self.exp}/2026-{mid}/J2/{CH}.json"
        self.assertEqual(self.db.execute("""
            SELECT evidence_sha256 FROM ml_shadow.forecast_opportunity_events
            WHERE opportunity_id=%s AND system_id=%s AND event_type='missed'
        """, (self.opportunity(mid, "J2"), CH)).fetchall(), [(hashlib.sha256(self.archive.read(key)).digest(),)])
        self.assertEqual(self.calls.count("issue"), 1)

    def test_revoked_release_retries_failed_rejection_write_before_closing(self):
        mid = 8588
        deadline = self.start + timedelta(minutes=3)
        self.schedule(mid, deadline + 2 * DAY)
        publish = ml_ledger._publish

        def revoke(bound, *args):
            result = publish(bound, *args)
            if bound["candidate"]["system_id"] == CH:
                ml_registry.transition_release(
                    self.release_admin, release_id=self.rid, scientific_status="revoked", permitted_uses=(),
                    reason="Withdraw permission after upload", evidence_sha256=HASH(["revoked"]))
                self.writer.execute("SET default_transaction_read_only=on")
            return result

        with patch.object(ml_ledger, "_publish", revoke):
            first = self.tick()
        self.assertEqual((first["published"], first["mirror_pending"]), (1, 1), first)
        with patch.object(ml_scheduler, "_now", return_value=deadline + DAY):
            blocked = self.tick()
            self.assertEqual((blocked["mirror_pending"], blocked["closed"]), (1, 0), blocked)
            self.writer.execute("RESET default_transaction_read_only")
            recovered = self.tick()
        self.assertEqual((recovered["mirror_pending"], recovered["closed"]), (0, 1), recovered)
        self.assertEqual(recovered["systems"][CH]["missed_by_reason"], {"INADMISSIBLE_RELEASE": 1})
        self.assertEqual(self.calls.count("issue"), 1)

    def test_expired_signed_timestamp_is_permanent_but_future_clock_is_retryable(self):
        mid = 8590
        deadline = self.now() + timedelta(seconds=3)
        self.schedule(mid, deadline + 2 * DAY)
        publish = ml_ledger._publish

        def late(bound, archive, stamp):
            # Simulate an independent publisher with the wrong deadline.
            if bound["candidate"]["system_id"] == CH:
                stamp = deadline + timedelta(microseconds=1)
                bound = dict(bound, deadline=stamp)
            return publish(bound, archive, stamp)

        with patch.object(ml_ledger, "_publish", late):
            first = self.tick()
        # A future stamp cannot yet be authenticated by 238.
        self.assertEqual((first["published"], first["mirror_pending"]), (1, 1))
        self.assertEqual(self.rows("forecast_opportunity_events", "event_type,system_id"), [("registered", None)] * 2)
        # Once the actual PG clock reaches the signed timestamp, 238 can
        # authenticate the receipt and definitively reject its issuance window.
        self.db.execute("SELECT pg_sleep_until(%s)", (deadline + timedelta(microseconds=1),))
        recovered = self.tick()
        self.assertEqual((recovered["mirror_pending"], recovered["closed"]), (0, 1), recovered)
        self.assertEqual(recovered["systems"][CH]["missed_by_reason"], {"INVALID_SCOPE_OR_WINDOW": 1})
        self.assertEqual(self.calls.count("issue"), 1)

    def test_verifier_isolation_and_lock_timeout_remain_pending_after_deadline(self):
        mid = 8589
        deadline = self.start + timedelta(minutes=3)
        self.schedule(mid, deadline + 2 * DAY)
        verifier = self.receipt_verifier
        verifier.execute("SET default_transaction_isolation='repeatable read'")
        self.assertEqual(self.tick()["mirror_pending"], 2)
        oid = self.opportunity(mid, "J2")
        with patch.object(ml_scheduler, "_now", return_value=deadline + DAY):
            self.assertEqual(self.tick()["mirror_pending"], 2)
            verifier.execute("RESET default_transaction_isolation")
            verifier.execute("SET lock_timeout='50ms'")
            with self.db.transaction():
                self.db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s::text,234))", (oid,))
                pending = self.tick()
                self.assertEqual((pending["mirror_pending"], pending["closed"]), (2, 0))
            verifier.execute("RESET lock_timeout")
            recovered = self.tick()
        self.assertEqual((recovered["reconciled"], recovered["closed"], recovered["mirror_pending"]), (2, 1, 0))
        self.assertEqual(self.calls.count("issue"), 1)

    def test_native_interrupted_writes_and_task_replacement(self):
        results = {}
        for i, fault in enumerate(("absent", "empty", "truncated", "before_sync", "after_sync", "before_stage")):
            with self.subTest(fault=fault):
                mid = 8500 + i
                ko = self.start + timedelta(hours=48, minutes=4)
                self.schedule(mid, ko)
                ledger = self.directory / f"volume{i}"
                server = self.serve(f"task{i}", ledger)
                path = mn._record_path(ledger, str(mid), "J2")
                original = self.entry.dispatch
                captured = []

                def observe(root, command, folder, source):
                    record = original(root, command, folder, source)
                    if command == "issue":
                        native = mn._record_path(folder, str(mid), "J2")
                        if fault == "truncated":
                            # A dense grid, so byte 3,678 genuinely cuts a numerical record.
                            grid = [[1 / 289] * 17 for _ in range(17)]
                            m = ml_grid.derive_grid_markets(grid)
                            fixed = {
                                str(line): mn._fixed_handicap(m["margin_probs"], line)
                                for line in mn._FIXED_AH_LINES
                            }
                            record.update(
                                grid=grid,
                                markets=dict(
                                    result=[m["p_home"], m["p_draw"], m["p_away"]],
                                    over=m["p_over_25"],
                                    btts=m["p_btts"],
                                    fixed=fixed,
                                ),
                            )
                            native.write_bytes(WIRE(dict(record=record, sha256=HASH(record).hex())) + b"\n")
                        captured.append(native.read_bytes())
                        if fault == "before_sync":
                            raise ConnectionResetError
                    return record

                self.entry.dispatch = observe
                if fault == "after_sync":
                    stop = patch.object(self.entry.wire, "seal_candidate", side_effect=ConnectionResetError)
                elif fault in ("before_sync", "before_stage"):
                    stop = patch.object(mn, "_stage", side_effect=ConnectionResetError)
                else:
                    stop = patch.object(mn, "_publish_native", side_effect=ConnectionResetError)
                with stop:
                    self.assertTrue(self.tick()["errors"])
                server.shutdown()
                (raw,) = captured
                record = json.loads(raw)["record"]
                if fault in ("before_sync", "after_sync", "before_stage"):
                    self.assertFalse(path.exists(), "publication before immutable staging")
                    self.assertFalse(
                        any(f"/2026-{mid}/" in k and k.startswith("matchnet/staging/") for k in self.s3.objects)
                    )
                elif fault == "absent":
                    ledger = self.directory / f"new-volume{i}"
                else:
                    # Preserve the exact damaged bytes for independent inspection.
                    torn = b"" if fault == "empty" else raw[:3678]
                    self.assertLess(len(torn), len(raw))
                    path.write_bytes(torn)
                self.serve(f"replacement{i}", ledger)
                with patch.object(ml_scheduler, "_now", return_value=ko - timedelta(hours=47)):
                    recovered = self.tick()
                self.assertEqual((recovered["reconciled"], recovered["mirror_pending"]), (1, 0), recovered)
                if fault in ("empty", "truncated"):
                    self.assertEqual([p.read_bytes() for p in (ledger / "quarantine").iterdir()], [torn])
                self.assertEqual(mn._record_path(ledger, str(mid), "J2").read_bytes(), raw)
                db = self.db.execute(
                    """SELECT issued_at,grid_sha256,record_sha256,
                      sha256(convert_to((to_jsonb(i)-'record_sha256')::text,'UTF8'))
                    FROM ml_shadow.forecast_issues i JOIN ml_shadow.forecast_receipt_mirrors USING(issue_id)
                    WHERE match_id=%s AND system_id=%s""",
                    (mid, CH),
                ).fetchall()
                stamp, grid, sha, check = db[0]
                self.assertEqual(
                    (len(db), stamp, grid, sha),
                    (
                        1,
                        datetime.fromisoformat(record["issued"]),
                        ml_grid.encode_score_grid(record["grid"])[1],
                        check,
                    ),
                )
                self.assertEqual(self.calls.count("issue"), i + 1)
                results[fault] = dict(
                    issued_at=stamp.isoformat(),
                    grid=grid.hex(),
                    record=sha.hex(),
                    pending=recovered["mirror_pending"],
                    native_bytes=len(raw),
                )
        self.proof("interrupted", results)

    def test_torn_without_stage_and_uncertain_archive(self):
        mid = 8571
        ko = self.start + timedelta(hours=48, minutes=4)
        self.schedule(mid, ko)
        self.tick_registration()
        path = mn._record_path(self.native, str(mid), "J2")
        path.parent.mkdir(parents=True)
        path.write_bytes(b'{"record":')
        read = self.archive.read

        def disconnected(key):
            if key.startswith("matchnet/staging/"):
                raise TimeoutError
            return read(key)

        with patch.object(self.archive, "read", side_effect=disconnected):
            self.assertEqual(self.tick()["mirror_pending"], 1)
        self.assertNotIn("issue", self.calls)
        self.assertEqual(self.tick()["published"], 2)
        self.assertEqual(self.calls.count("issue"), 1)
        self.assertEqual([p.read_bytes() for p in (self.native / "quarantine").iterdir()], [b'{"record":'])
        # A truly partial, uncommitted candidate after cutoff has no original
        # timestamp to recover. Record a miss and never backdate a replacement.
        self.schedule(mid + 20, ko)
        self.tick_registration()
        mn._record_path(self.native, str(mid + 20), "J2").write_bytes(b"")
        with patch.object(ml_scheduler, "_now", return_value=ko - timedelta(hours=47)):
            after = self.tick()
        self.assertEqual(after["mirror_pending"], 0)
        self.assertIn(("missed", CH), self.rows("forecast_opportunity_events", "event_type,system_id"))
        self.assertEqual(self.calls.count("issue"), 1)

    def seed_ids(self, mid, ko, *, history=False):
        self.db.execute(
            """INSERT INTO core.matches(id,season_id,competition_season_id,source,status,
            match_date,kickoff_at,home_team_id,away_team_id,is_neutral,home_score,away_score)
            VALUES (%s,2026,91,'opta',%s,%s,%s,101,102,false,%s,%s)""",
            (
                mid,
                "finished" if history else "not_started",
                ko.date(),
                ko,
                1 if history else None,
                0 if history else None,
            ),
        )
        ids = [("match", f"m{mid:023d}", mid), ("competition", FIXTURE["competition"], 61)]
        for team, side in ((101, "home"), (102, "away")):
            ids.append(("team", FIXTURE[side + "_team_id"], team))
            ids.extend(("player", pid, team * 100 + i) for i, (pid, _) in enumerate(xi(side[0])))
        with self.db.cursor() as cur:
            cur.executemany(
                """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,updated_at)
                VALUES (%s,'opta',%s,%s,'2026-12-01') ON CONFLICT DO NOTHING""",
                ids,
            )
        if not history:
            self.schedule(mid, ko)

    def feed(self, mid, **change):
        from vega.panna.ingest import collect_opta_f9

        payload = dict(
            source="opta_f9",
            match_id=f"m{mid:023d}",
            provider_published_at=self.now().isoformat(),
            confirmed=True,
            teams=[],
        )
        for side in ("home", "away"):
            payload["teams"].append(
                dict(
                    side=side,
                    team_id=FIXTURE[side + "_team_id"],
                    players=[dict(player_id=p, position=r, is_starter=True) for p, r in xi(side[0])],
                )
            )
        return collect_opta_f9(self.observation_collector, io.BytesIO(WIRE(payload | change)))

    def pin(self, when, fixtures=()):
        from vega.panna.ingest import pin_opta_calendar

        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_collect")
            pin_opta_calendar(
                self.db,
                fixtures,
                competitions=[FIXTURE["competition"]],
                asset_sha256=HASH([when.isoformat()]),
                published=when,
            )

    def test_cold_live_preparation_one_microsecond_after_incumbent(self):
        mid = 8561
        ko = self.start + timedelta(hours=48, seconds=239.82)
        self.seed_ids(mid, ko)
        self.db.execute("""
            INSERT INTO agg.forecast_models(id,version,matches,home_base,home_slope,away_base,away_slope,
                rho,strength_spread,simulations) VALUES(8561,'forecast-v4',10,.28,.31,.05,.29,-.08,100,10);
            INSERT INTO agg.match_forecasts(match_id,season_id,model_id,home_win,draw,away_win,home_goals,away_goals,
                likely_home,likely_away,home_elo,away_elo) VALUES(8561,2026,8561,.4,.3,.3,1,1,1,1,1530,1500);
            INSERT INTO agg.lineup_models(version,matches,rated,elo_per_unit,elo_per_unit_error)
                VALUES('lineup-v2',20,10,1.5,1)
        """)
        self.pin(self.now())
        export.seal(self.inference, self.archive, self.exp, self.config, through=ko.date() - 3 * DAY)

        def cold():
            return export.LiveSources(self.archive, self.exp, self.config)

        self.kw["sources"] = cold()
        # A failed common precommit must leave both arms retryable, with no
        # forecast or cache entry from the failed snapshot.
        with patch.object(ml_archive, "write_staging", side_effect=TimeoutError):
            unavailable = self.tick()
        self.assertEqual((unavailable["published"], unavailable["error_count"]), (0, 2))
        self.assertFalse(self.kw["sources"].cache.items)
        with patch.object(mn, "issue_matchnet_v51_challenger", side_effect=ConnectionResetError):
            first = self.tick()
        self.assertEqual(first["published"], 1, first)
        ((system, cutoff),) = self.rows("forecast_issues", "system_id,latest_available_at")
        self.assertEqual(system, INC)
        oid = self.opportunity(mid, "J2")
        original = self.kw["sources"].cache.items[oid][1]
        self.assertEqual(cutoff.isoformat(), original.payload["latest"])
        later = cutoff + timedelta(microseconds=1)
        with patch.object(export, "_now", return_value=later):
            # Warm cache, lost cache without a partner hint, lost cache with a partner.
            for sources, hint in ((self.kw["sources"], cutoff), (cold(), cutoff), (cold(), None)):
                restored, _ = prep.ready(self.inference, oid, sources=sources, cutoff=hint)
                self.assertEqual(restored.payload, original.payload)
                self.assertEqual(restored.identity, original.identity)
                self.assertEqual(ml_scheduler._v4(restored, sources), ml_scheduler._v4(original, sources))
            # A signed incumbent from a pre-upgrade worker also archived the
            # exact fixture and dated Forecast-v4 input, but no common pointer.
            legacy = S3()
            legacy.objects.update({k: v for k, v in self.s3.objects.items() if "/preparations/" not in k})
            previous = export.LiveSources(
                ml_archive.S3ReceiptArchive(BUCKET, secret=self.secret, key_id="cef", client=legacy),
                self.exp,
                self.config,
            )
            restored, _ = prep.ready(self.inference, oid, sources=previous, cutoff=cutoff)
            self.assertEqual(restored.payload, original.payload)
            self.assertEqual(restored.identity, original.identity)
            self.kw["sources"] = cold()
            second = self.tick()
        self.assertEqual((second["published"], second["error_count"]), (1, 0), second)
        pairs = self.db.execute(
            """SELECT system_id,latest_available_at,latest_observation_at,
                    lineup_snapshot_sha256,identity_map_sha256 FROM ml_shadow.forecast_issues i
                    JOIN ml_shadow.input_snapshots s ON s.snapshot_id=i.input_snapshot_id
                    WHERE opportunity_id=%s ORDER BY system_id""",
            (oid,),
        ).fetchall()
        self.assertEqual(len(pairs), 2)
        self.assertEqual(pairs[0][1:], pairs[1][1:])
        self.assertEqual(pairs[0][-1], HASH(original.identity))
        with patch.object(ml_settlement, "_now", return_value=ko + DAY):
            report = ml_settlement.run(
                self.evaluator,
                experiment_id=self.exp,
                archive=self.archive,
                evidence=dict(
                    outcomes=[
                        dict(
                            season_id=2026,
                            match_id=mid,
                            status="finished",
                            regulation_complete=True,
                            home_goals_90=2,
                            away_goals_90=1,
                            source="regulation",
                            observed_at=(ko + timedelta(hours=2)).isoformat(),
                        )
                    ]
                ),
            )
        paired = json.loads(self.archive.read(report["archive_key"]))["horizons"]["J2"]["paired"]
        self.assertEqual(paired["jointly_evaluated"], 1)
        self.proof(
            "cold",
            dict(
                first=cutoff.isoformat(),
                retry=later.isoformat(),
                paired=paired,
                remaining=(ko - 2 * DAY - cutoff).total_seconds(),
                identity=pairs[0][-1].hex(),
            ),
        )
        # A bad signature cannot cause recapture, even with no supplied cutoff.
        (key,) = [k for k in self.s3.objects if "/preparations/" in k]
        signed = json.loads(self.archive.read(key))
        self.s3.tamper(key, WIRE(dict(signed, signature="00" * 32)))
        with self.assertRaises((ml_archive.ArchiveIntegrityError, prep.Unavailable)):
            prep.ready(self.inference, oid, sources=cold())

    def test_midnight_calendar_quarter_hour(self):
        mid = 8570
        # Midnight, always more than two days ahead: a date written here would one day be past, and the test red for good.
        ko = (self.start + 4 * DAY).replace(hour=0, minute=0, second=0, microsecond=0)
        self.seed_ids(mid, ko)
        self.observe(mid)
        self.tick_registration()
        self.assertIn(
            "ScheduleExpression: rate(15 minutes)", (ENTRY.parents[1] / "aws/ml_matchnet_shadow.yaml").read_text()
        )
        results = {}
        for horizon, lag in schema.LAG.items():
            target = ko - ml_ledger.HORIZON_OFFSETS[horizon]
            through = ko.date() - lag * DAY
            slot = target - timedelta(minutes=15)
            probe = target - timedelta(minutes=4)
            # The independent list knows about this in-progress fixture. It
            # must not enter the completed history or be treated as a final day.
            self.pin(
                slot - timedelta(minutes=1),
                [
                    dict(
                        match_id="unsettled",
                        competition=FIXTURE["competition"],
                        match_date=through,
                        match_status="Playing",
                        home_team_id=FIXTURE["home_team_id"],
                        away_team_id=FIXTURE["away_team_id"],
                    )
                ],
            )
            with patch.object(export, "_now", return_value=slot):
                pins = export.export_due(self.inference, self.archive, self.exp, self.config)
                self.assertEqual(pins, export.export_due(self.inference, self.archive, self.exp, self.config))
                with self.assertRaises(ValueError):
                    export.seal(self.inference, self.archive, self.exp, self.config, through=through + DAY)
            # Exercise the normal live lookup using a synthetic December clock
            # on a real role-isolated PG snapshot. No future data is observable.
            with (
                patch.object(
                    prep,
                    "SCOPE_SQL",
                    prep.SCOPE_SQL.replace("clock_timestamp()", f"'{probe.isoformat()}'::timestamptz"),
                ),
                patch.object(export, "_now", return_value=probe),
            ):
                sources = export.LiveSources(self.archive, self.exp, self.config)
                got, _ = prep.ready(self.inference, self.opportunity(mid, horizon), sources=sources)
            self.assertEqual(got.payload["history_through"], str(through))
            self.assertIn(str(through), got.coverage["days"])
            self.assertEqual(schema.timestamp(got.coverage["available_at"]), slot)
            self.assertLess(slot, probe)
            self.assertLess(probe, target)
            self.assertLessEqual(target.date(), through + DAY)
            self.assertEqual(got.payload["completed"], [])
            with self.assertRaisesRegex(ValueError, "Future source calendar"):
                future = dict(got.coverage, available_at=target.isoformat())
                schema.validate_matchnet_issue_input(
                    got.payload, coverage=future, expected_coverage_sha256=HASH(future)
                )
            # A *finished* game on the open date cannot go missing. Nor may
            # the previous slot cover a new snapshot with an unknown status.
            for step, status in enumerate(("Played", "unrecognized"), start=1):
                at = slot + step * timedelta(minutes=15)
                if at.date() != through:
                    break
                self.pin(
                    at,
                    [
                        dict(
                            match_id="missing",
                            competition=FIXTURE["competition"],
                            match_date=through,
                            match_status=status,
                            home_team_id=FIXTURE["home_team_id"],
                            away_team_id=FIXTURE["away_team_id"],
                        )
                    ],
                )
                with patch.object(export, "_now", return_value=at), self.assertRaises((ValueError, KeyError)):
                    export.seal(self.inference, self.archive, self.exp, self.config, through=through)
            results[horizon] = dict(
                through=str(through),
                available_at=slot.isoformat(),
                latest=got.payload["latest"],
                deadline=target.isoformat(),
                coverage=got.coverage_sha256.hex(),
            )
        self.proof("midnight", results)

    def test_frozen_v4_effective_rho_and_scales(self):
        mid = 8572
        ko = self.start + timedelta(hours=49)
        self.seed_ids(mid, ko)
        self.db.execute("""
            INSERT INTO agg.forecast_models(id,version,matches,home_base,home_slope,away_base,away_slope,
                rho,strength_spread,simulations) VALUES(8572,'forecast-v4',10,.28,.31,.05,.29,-.08,100,10);
            INSERT INTO agg.match_forecasts(match_id,season_id,model_id,home_win,draw,away_win,home_goals,away_goals,
                likely_home,likely_away,home_elo,away_elo) VALUES(8572,2026,8572,.4,.3,.3,1,1,1,1,1530,1500);
            INSERT INTO agg.lineup_models(version,matches,rated,elo_per_unit,elo_per_unit_error)
                VALUES('lineup-v2',20,10,1.5,1)
        """)
        self.tick_registration()
        prepared = prep.prepare(self.inference, self.opportunity(mid, "J2"), sources=self.sources)

        def project():
            return export._v4(self.inference, prepared.scope, prepared.schedule, prepared.lineup, self.now())

        results = {}
        for mode, scales in (("ordinary", (1.0, 1.0)), ("hybrid", (1.125, 0.875))):
            if mode == "hybrid":
                self.db.execute("""UPDATE agg.forecast_models SET rho=-.05 WHERE id=8572;
                    INSERT INTO agg.match_forecast_terms VALUES(8572,2026,8572,-.08,1.125,.875)""")
            model, state = project()
            self.assertEqual(model, MODEL)
            terms = (model["rho"], state["home_scale"], state["away_scale"])
            self.assertEqual(terms, (-0.08, *scales))
            ref = forecast.forecast_grid_with(MODEL, terms, 1530, 1500)[2]
            got = ml_ledger.compute_frozen_forecast_v4_grid(
                model=model,
                home_elo=state["home_elo"],
                away_elo=state["away_elo"],
                home_scale=state["home_scale"],
                away_scale=state["away_scale"],
            )
            self.assertEqual(ml_grid.encode_score_grid(ref), ml_grid.encode_score_grid(got))
            changes = [
                "UPDATE agg.forecast_models SET home_slope=.33 WHERE id=8572",
                "UPDATE agg.lineup_models SET elo_per_unit=1.6",
                (
                    "UPDATE agg.match_forecast_terms SET rho=-.04 WHERE match_id=8572"
                    if mode == "hybrid"
                    else "UPDATE agg.forecast_models SET rho=-.04 WHERE id=8572"
                ),
            ]
            for sql in changes:
                with self.db.transaction(force_rollback=True):
                    # Check the effective rows from the same transactional snapshot.
                    self.db.execute(sql)
                    with self.assertRaisesRegex(ValueError, "Unadmitted"):
                        export._v4(self.db, prepared.scope, prepared.schedule, prepared.lineup, self.now())
            results[mode] = dict(
                terms=list(terms),
                cells=121,
                rejected=len(changes),
                artifact=HASH(model).hex(),
                grid=ml_grid.encode_score_grid(got)[1].hex(),
            )
        self.proof("coefficients", results)

    def test_historical_assist_only_and_rounded_stint_aggregate(self):
        weights = [0.0] * 12
        weights[10] = 1.0

        def shot(qualifiers):
            return ml_opta_history._shot(dict(x=85, y=50), qualifiers, weights)

        self.assertEqual(shot({"29"}), shot({"154"}))
        self.assertGreater(shot({"154"}), shot(set()))
        self.assertEqual(xg.extract_preshot_qualifiers({"154": "1"}), {})
        # Eight consecutive :01 increments round the independent durations
        # upwards by > .002 minutes. The builder must reconcile the full span.
        squads, actions = [], []
        for s in ("home", "away"):
            for i, (p, role) in enumerate(xi(s[0])):
                squads.append(
                    dict(
                        team=FIXTURE[s + "_team_id"],
                        player=p,
                        opta_player_key=p,
                        position=role,
                        formation_place=i + 1,
                        is_starter=True,
                        sub_on_minute=0,
                    )
                )
        for i in range(1, 9):
            actions.append(
                dict(
                    period_code=1,
                    minute=i * 5,
                    second=i,
                    type_code=17,
                    qualifiers='{"33":1}',
                    team=squads[i]["team"],
                    player=squads[i]["player"],
                )
            )
            # A dismissal from the bench is a real stoppage with no change of active player.
            p = f"b{i:023d}"
            actions[-1]["player"] = p
            squads.append(dict(squads[i], player=p, opta_player_key=p, is_starter=False, formation_place=None))
        actions.extend(dict(period_code=i, minute=45 * i, second=0, type_code=30) for i in (1, 2))
        config = dict(geometric_xg={"2026-H2": dict(trained_through="2026-06-30", coefficients=weights)})
        row, lineage = ml_opta_history.completed(
            dict(FIXTURE, match_id="old", match_date="2026-12-09", home_goals_90=0, away_goals_90=0),
            self.start,
            squads,
            actions,
            config,
        )
        stints = row["match"]["stints"]
        self.assertAlmostEqual(sum(s["dur"] for s in stints), 90.0, places=6)
        self.assertEqual(lineage["design_version"], ml_opta_history.DESIGN_VERSION)

    def test_feed_clocks_retirement_withdrawal_and_no_pitchapi_substitution(self):
        ko = self.start + timedelta(minutes=63)
        self.seed_ids(8210, ko)
        self.observe(8210, source="pitchapi")
        self.tick()
        oid = self.opportunity(8210, "T60")

        def rejected():
            with self.assertRaisesRegex(prep.Unavailable, "MISSING_CONFIRMED_XI"):
                prep.prepare(self.inference, oid, sources=self.sources)

        rejected()
        with self.assertRaises(ValueError):
            self.feed(8210, source="pitchapi")
        # A player repeated across the two teams cannot be resolved as
        # two different starters, even with a genuine publication clock.
        with patch(__name__ + ".xi", return_value=xi("h")):
            self.assertFalse(self.feed(8210)["confirmed"])
        rejected()
        self.assertFalse(self.feed(8210, provider_published_at="2026-11-30T12:00:00Z")["confirmed"])
        rejected()
        self.feed(8210)
        got = prep.prepare(self.inference, oid, sources=self.sources)
        clocks = {}
        for side in ("home", "away"):
            obs = got.lineup[side + "_observation"]
            self.assertEqual(obs["source"], "opta_f9")
            self.assertLessEqual(obs["provider_published_at"], obs["collector_received_at"])
            self.assertLessEqual(obs["collector_received_at"], obs["db_recorded_at"])
            clocks[side] = {
                field: obs[field].isoformat()
                for field in ("provider_published_at", "collector_received_at", "db_recorded_at")
            }
        self.feed(8210, provider_published_at=None)
        rejected()
        self.feed(8210)
        self.db.execute(
            "UPDATE core.provider_ids SET is_current=false WHERE entity_type='player' AND entity_id=10100"
        )
        self.feed(8210)
        rejected()
        self.db.execute(
            "UPDATE core.provider_ids SET is_current=true WHERE entity_type='player' AND entity_id=10100"
        )
        self.feed(8210, confirmed=False)
        rejected()
        self.feed(8210)
        self.assertEqual(self.tick()["published"], 2)
        # A re-read after admission may reuse the same bytes. Changed
        # numerical content or a different kickoff must invalidate them.
        original, _ = prep.ready(self.inference, oid, sources=self.sources)
        self.assertTrue(prep.ready(self.inference, oid, sources=self.sources)[1])
        name = "history/" + original.payload["history_through"]
        rows = self.sources.read(name)
        rows[0]["stint_xg_clean"][0][0] += 0.5
        self.put(name, rows)
        with self.assertRaisesRegex(prep.Unavailable, "INCOMPLETE_HISTORY"):
            prep.ready(self.inference, oid, sources=self.sources)
        self.put(name, original.payload["completed"])
        self.assertFalse(prep.ready(self.inference, oid, sources=self.sources)[1])
        self.schedule(8210, ko + timedelta(minutes=1))
        with self.assertRaisesRegex(prep.Unavailable, "INVALID_SCHEDULE"):
            prep.ready(self.inference, oid, sources=self.sources)
        self.proof(
            "opta",
            dict(
                source="opta_f9",
                clocks=clocks,
                published=2,
                rejected=[
                    "pitchapi",
                    "duplicate_player",
                    "pre_mapping",
                    "missing_publication",
                    "retired",
                    "withdrawn",
                ],
                invalidated=["schedule_revision", "history_content_sha256"],
            ),
        )

    def test_independent_pg_export_xg_content_and_v4(self):
        self.db.execute("SELECT core.ensure_season_partitions(2026::smallint)")
        ko = self.start + timedelta(minutes=63)
        self.seed_ids(8220, ko)
        self.seed_ids(8221, datetime(2026, 12, 9, 13, tzinfo=UTC), history=True)
        self.feed(8220)
        self.db.execute("""
            INSERT INTO core.lineup_players(season_id, match_id, team_id, player_id, is_starter)
            SELECT 2026,8221,entity_id/100,entity_id,true FROM core.provider_ids WHERE entity_type='player';
            INSERT INTO core.opta_lineup_details(season_id,match_id,team_id,player_id,opta_player_key,position,formation_place)
            SELECT 2026,8221,entity_id/100,entity_id,provider_key,
                   CASE WHEN entity_id%100=0 THEN 'Goalkeeper' ELSE 'Defender' END,entity_id%100+1
            FROM core.provider_ids WHERE entity_type='player';
            INSERT INTO core.match_actions(season_id,match_id,ordinal,team_id,type_code,period_code,minute,second,x,y,qualifiers)
            VALUES (2026,8221,1,101,16,1,32,1,85,40,'{"214":1,"15":1}'),
                   (2026,8221,2,101,30,1,46,2,0,0,'{}'),
                   (2026,8221,3,102,13,2,56,1,71,40,'{}'),
                   (2026,8221,4,102,30,2,93,0,0,0,'{}');
            INSERT INTO agg.forecast_models(id,version,matches,home_base,home_slope,away_base,away_slope,
                rho,strength_spread,simulations) VALUES(1,'forecast-v4',10,.28,.31,.05,.29,-.08,100,10);
            INSERT INTO agg.match_forecasts(match_id,season_id,model_id,home_win,draw,away_win,home_goals,away_goals,
                likely_home,likely_away,home_elo,away_elo) VALUES(8220,2026,1,.4,.3,.3,1,1,1,1,1530,1500);
            INSERT INTO agg.match_forecast_terms VALUES(8220,2026,1,-.08,1.1,.94);
            INSERT INTO agg.lineup_models(version,matches,rated,elo_per_unit,elo_per_unit_error)
            VALUES('lineup-v2',20,10,1.5,1);
            INSERT INTO agg.lineup_usuals VALUES (2026,101,8,90),(2026,102,7,78);
            INSERT INTO agg.lineup_usual_runs(season_id,clubs) VALUES (2026,2)
        """)
        config = dict(
            competition_ids=[61],
            public_info_cutoff="2026-09-15",
            geometric_xg={"2026-H2": dict(trained_through="2026-06-30", coefficients=[-0.5] + [0.1] * 11)},
        )
        limit = ko.date() - DAY
        # Only the independently collected Panna calendar can establish
        # empty days. The history worker cannot mint one from missing rows.
        with self.assertRaisesRegex(ValueError, "calendar"):
            export.seal(self.inference, self.archive, self.exp, config, through=limit)
        # A long bootstrap can overlap an EventBridge retry. Only one
        # exporter may read the entire prefix or race to publish the pin.
        with self.db.transaction():
            self.db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s,240))", (str(self.exp),))
            self.assertEqual(
                export.seal(self.inference, self.archive, self.exp, config, through=limit),
                {"status": "already_running"},
            )
        from vega.panna.ingest import pin_opta_calendar

        with self.db.transaction():
            self.db.execute("SET LOCAL ROLE vega_collect")
            pin_opta_calendar(
                self.db,
                [
                    dict(
                        match_id=f"m{8221:023d}",
                        competition=FIXTURE["competition"],
                        match_date=date(2026, 12, 9),
                        match_status="Played",
                        home_team_id=FIXTURE["home_team_id"],
                        away_team_id=FIXTURE["away_team_id"],
                    )
                ],
                asset_sha256="ab" * 32,
                published=self.start,
            )
        plans = {}
        with patch.object(MeasuredCursor, "plans", plans):
            sealed = export.seal(self.inference, self.archive, self.exp, config, through=limit)
            self.assertEqual(sealed, export.seal(self.inference, self.archive, self.exp, config, through=limit))
            self.kw["sources"] = export.LiveSources(self.archive, self.exp, config)
            health = self.tick()
        self.assertEqual(health["published"], 2, health)
        args = dict(sources=export.LiveSources(self.archive, self.exp, config))
        oid = self.opportunity(8220, "T60")
        got = prep.prepare(self.inference, oid, **args)
        self.assertEqual(len(got.payload["completed"]), 1)
        self.assertEqual(got.coverage["history_content_sha256"], HASH(got.payload["completed"]).hex())
        self.assertEqual(sealed["design_version"], ml_opta_history.DESIGN_VERSION)
        lineage = self.archive.read(f"exports/{self.exp}/lineage/{sealed['lineage_sha256']}.json")
        self.assertEqual(json.loads(lineage)[0]["design_version"], sealed["design_version"])
        future = dict(got.payload["completed"][0], available_at=got.payload["latest"])
        changed = dict(got.coverage, history_content_sha256=HASH([future]).hex())
        with self.assertRaisesRegex(ValueError, "Invalid history availability"):
            schema.validate_matchnet_issue_input(
                dict(got.payload, completed=[future]), coverage=changed, expected_coverage_sha256=HASH(changed)
            )
        self.assertEqual(got.provenance["public_info_cutoff"], "2026-09-15")
        self.assertFalse(got.provenance["injury_feed_active"])
        # A self-consistent set of published objects cannot nominate a
        # different independent Panna source calendar.
        # From 22:57 UTC the kickoff is tomorrow and `limit` today, whose calendar is sealed by the quarter hour.
        pointer = export._pin_key(self.exp, limit, schema.timestamp(sealed["slot"]) if "slot" in sealed else None)
        self.s3.tamper(pointer, WIRE(dict(sealed, source_calendar_sha256="00" * 32)))
        with self.assertRaisesRegex(prep.Unavailable, "INCOMPLETE_HISTORY"):
            prep.prepare(self.inference, oid, sources=export.LiveSources(self.archive, self.exp, config))
        self.s3.tamper(pointer, WIRE(sealed))
        key = sealed["history_key"]
        rows = json.loads(self.archive.read(key))
        rows[0]["stint_xg_clean"][0][0] += 0.5
        self.s3.tamper(key, WIRE(rows))
        with self.assertRaisesRegex(prep.Unavailable, "INCOMPLETE_HISTORY"):
            prep.prepare(self.inference, oid, sources=export.LiveSources(self.archive, self.exp, config))
        self.assertFalse(any("match_odds" in q or "bookmaker" in q for q in plans))
        self.proof(
            "export", dict(**sealed, tampered_rejected=True, calendar_rejected=True, provenance=got.provenance)
        )
        self.proof("export-plans", plans)

    def test_dense_kickoffs_preparation_cache_and_fallbacks(self):
        self.serve("dense", self.native)
        # The independent 15-minute exporter can be connected for the entire batch.
        self.enterContext(self.connect("inference"))
        # Both sockets must reach the numerical child together. Neither the
        # caller nor a worker may silently open a third session for a role.
        original = self.entry.dispatch
        barrier = threading.Barrier(2, timeout=2)
        counts = []
        lock = threading.Lock()

        def overlap(root, command, folder, path):
            if command == "issue":
                with lock:
                    check = len(counts) < 2
                    if check:
                        counts.append(
                            dict(
                                self.db.execute("""SELECT usename,count(*) FROM pg_stat_activity
                            WHERE usename LIKE 'vega_v2_ml_%' GROUP BY usename""").fetchall()
                            )
                        )
                if check:
                    barrier.wait()
            return original(root, command, folder, path)

        self.entry.dispatch = overlap
        n = 12
        self.kw["batch_size"] = 8
        self.kw["max_fixtures"] = 32
        j2 = self.start + timedelta(hours=48, minutes=3)
        t60 = self.start + timedelta(minutes=63)
        for i in range(n):
            self.schedule(8300 + i, j2)
            self.schedule(8400 + i, t60)
            self.observe(8400 + i)
        # Simulate just the readiness check before the SQL publication window.
        early = self.start - timedelta(minutes=3)
        self.tick_registration()
        plans = {}
        with patch.object(prep, "prepare", wraps=prep.prepare) as calls:
            with patch.object(ml_scheduler, "_now", return_value=early):
                self.tick()
            first_count = calls.call_count
            self.assertGreaterEqual(first_count, n * 2)
            self.observe(8400)
            start = time.monotonic()
            with patch.object(MeasuredCursor, "plans", plans):
                actual = self.tick()
            elapsed = time.monotonic() - start
            self.assertEqual(actual["published"], n * 4, actual)
            self.assertEqual(len(counts), 2)
            for sample in counts:
                for role in ("writer", "inference", "receipt_verifier"):
                    self.assertEqual(sample["vega_v2_ml_" + role], 2)
            self.assertEqual(actual["cache_hits"], n * 2 - 1)
            self.assertEqual(calls.call_count - first_count, 1)
        before = self.rows("forecast_issues", "o.match_id,system_id,forecast_issues.xmin")
        for i in range(n):
            self.observe(8300 + i, source="pitchapi")
        with patch.object(ml_scheduler, "_now", return_value=j2 - timedelta(minutes=59)):
            for _ in range(3):
                health = self.tick()
        self.assertEqual(health["systems"][CH]["operational_fallback"], n)
        self.assertLessEqual(len(health["fallbacks"]), 8)
        self.assertEqual(self.rows("forecast_issues", "o.match_id,system_id,forecast_issues.xmin"), before)
        rss = resource.getrusage(resource.RUSAGE_SELF).ru_maxrss * (1 if sys.platform == "darwin" else 1024)
        self.assertLess(rss, 1024**3)
        self.proof("dense-plans", plans)
        self.proof(
            "dense",
            dict(
                seconds=elapsed,
                overlapping_children=len(counts),
                sessions=counts,
                issued=len(before),
                peak_rss_bytes=rss,
                queries=len(plans),
                cache_hits=actual["cache_hits"],
                health=health,
            ),
        )
        # Compare the batched status result to the original per-opportunity
        # reads on both horizons, including the exact J2 references.
        now = j2 - timedelta(minutes=59)
        params = dict(
            exp=self.exp,
            now=now,
            upper=now + timedelta(minutes=5),
            systems=list(ml_scheduler.SYSTEMS),
            limit=ml_scheduler.HEALTH_LIMIT + 1,
        )
        reference = (
            """
            SELECT o.opportunity_id,o.horizon,o.match_id,o.season_id,o.target_issue_at,r.*
            FROM ml_shadow.forecast_opportunities o CROSS JOIN LATERAL (
        """
            + ml_scheduler.STATUS.replace("%(oid)s", "o.opportunity_id")
            + """
            ) r WHERE o.experiment_id=%(exp)s AND o.horizon=%(h)s
            AND o.opportunity_kind='primary' AND o.window_open_at<=%(now)s
        """
        )
        diff = f"""WITH expected AS ({reference}), got AS ({ml_scheduler.HEALTH})
                    (TABLE expected EXCEPT ALL TABLE got) UNION ALL
                    (TABLE got EXCEPT ALL TABLE expected)"""
        for horizon in ("J2", "T60"):
            self.assertEqual(self.writer.execute(diff, dict(params, h=horizon)).fetchall(), [])

        # Populate an expired prefix as the owner. Monitoring must stop at
        # the same number of keys regardless of how long the service has run.
        self.db.execute(
            """INSERT INTO ml_shadow.forecast_opportunities
            (opportunity_id,experiment_id,season_id,match_id,competition_id,universe,schedule_revision,
             scheduled_kickoff_at,horizon,target_issue_at,window_open_at,eligibility_rule_sha256,schedule_snapshot_sha256)
            SELECT gen_random_uuid(),experiment_id,season_id,100000+n,competition_id,universe,1,
                scheduled_kickoff_at-n*interval '10 minutes',horizon,target_issue_at-n*interval '10 minutes',
                window_open_at-n*interval '10 minutes',eligibility_rule_sha256,schedule_snapshot_sha256
            FROM ml_shadow.forecast_opportunities CROSS JOIN generate_series(1,5000) g(n)
            WHERE experiment_id=%s AND match_id=8300""",
            (self.exp,),
        )
        self.db.execute("ANALYZE ml_shadow.forecast_opportunities")
        probe, plans = dict(max_mirror_lag_seconds=0.0, fallbacks=[]), {}
        with patch.object(MeasuredCursor, "plans", plans):
            ml_scheduler._monitor(self.writer, params, probe)
        self.assertTrue(probe["monitor"]["truncated"])
        self.assertEqual(probe["systems"][CH]["elapsed"], ml_scheduler.HEALTH_LIMIT * 2)
        self.assertLessEqual(len(probe["fallbacks"]), 8)
        self.assertIn("forecast_opportunities_due_idx", json.dumps(plans))
        self.proof("monitor-plans", plans)
        self.proof("monitor", dict(expired_prefix=10000, except_all_differences=0, health=probe))

    def tick_registration(self):
        with patch.object(ml_scheduler, "_process"):
            self.tick()
