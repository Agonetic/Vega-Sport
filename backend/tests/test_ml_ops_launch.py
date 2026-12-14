"""Launch rehearsal on disposable PG18, with real role grants and a private UDS.

Negative controls precede activation. An unsigned, changed or stale reply, a
withdrawn XI, a retired alias, changed history, or a partial upload must never
authorize issuance. Kill after native fsync and again after staging. Check both
cold restart paths, record hashes, immutable rows, plans and bounded summaries.
"""

from datetime import date, datetime, timedelta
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

from test_ml_ops_runtime_cef import (
    CH,
    DAY,
    EVIDENCE,
    FIXTURE,
    HASH,
    INC,
    MeasuredCursor,
    RuntimeFixture,
    UTC,
    WIRE,
    xi,
)
from test_ml_ops_infra_abd import BUCKET, ENTRY, S3
from vega import ml_archive, ml_feature_prep as prep, ml_grid, ml_ledger, ml_runtime, ml_scheduler
from vega import ml_matchnet_v51 as mn


class Launch(RuntimeFixture):
    def setUp(self):
        super().setUp()
        self.s3 = S3()
        self.kw["archive"] = self.archive = ml_archive.S3ReceiptArchive(
            BUCKET, secret=self.secret, key_id="cef", client=self.s3
        )
        self.socket_key = os.urandom(32)
        self.evaluator_key = os.urandom(32)

    def serve(self, task, ledger):
        from vega import ml_matchnet_wire as wire

        spec = importlib.util.spec_from_file_location("entrypoint", ENTRY)
        entry = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(entry)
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
        self.assertTrue(str(sock).endswith("/work/matchnet.sock"))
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
            self.assertEqual(len([k for k in self.s3.objects if k.startswith("matchnet/staging/")]), 2 * i)
            if i:
                durable = self.directory / "brand-new-disk"
            self.serve(f"new{i}", durable)
            with patch.object(ml_scheduler, "_now", return_value=ko - timedelta(hours=47)):
                self.assertEqual(self.tick()["reconciled"], 1)
            key = next(k for k in self.s3.objects if f"/2026-{mid}/J2/{CH}." in k)
            mirrored = ml_ledger.reconcile_archived_receipt_to_ledger(
                self.receipt_verifier, archive=self.archive, receipt_key=key
            )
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
        from vega import ml_exporter as export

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
        self.assertEqual(got.provenance["public_info_cutoff"], "2026-09-15")
        self.assertFalse(got.provenance["injury_feed_active"])
        # A self-consistent set of published objects cannot nominate a
        # different independent Panna source calendar.
        pointer = f"exports/{self.exp}/pins/{limit}.json"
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
