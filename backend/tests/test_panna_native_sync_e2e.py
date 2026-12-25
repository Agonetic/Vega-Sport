"""Scheduled and operator native identity sync failure modes.

An unchanged squads file can predate the membership table. Materialize it once
without reimporting settled matches or old Reep checkpoints. An interrupted or
stale snapshot must never clear the identity alarm. Recovery on a later pass
must work even with no new assets. A failed asset or a lock cannot report a
completed run. A manual replay must touch only squads. Operator audits report
the evidence before and after the first snapshot without writes, downloads or
scheduled events. Conflicting identity sources must fail before any DB access.
The protected baseline must exist before writes, survive the full batch and
never leak batch settings to later work. Historical audits require both dates
and a bounded span and must leave the baseline and checkpoints unchanged.
Public corroboration must be explicitly requested for a manual replay. It
must run outside the DB transaction. Absence of evidence is an explicit audit
result. Mismatches and unavailable public endpoints must fail. Before/after guard logs may contain only
aggregate counts and the batch ID. A blocked post-check cannot publish success.
Manual replay must read a verified player file for names without importing
profiles or changing their checkpoint. An absent or corrupt file must abort.
For deferred or legacy fixtures and lineups, retry only identity evaluation
once, with matching stored bytes. Rejections must preserve the pending state.
The identity pass must leave existing bindings, team names, profiles, match
rows and lineup facts intact, even for matches still inside the write window.
Rolling back a native batch retains its keys for audit. Those administrative
retirements must no longer drive legacy imports, profile enrichment, fixture
resolution or new bridge links. Ordinary historical keys on the same player
or club remain usable. Legacy production without migration 247 must still run.
A validation command must verify all three assets before evaluating predictions.
Run validation read-only and fail a mismatch without changing checkpoints or emitting a heartbeat.
A finished match can gain independent lineup evidence after a native checkpoint.
With unchanged bytes or a newer release outside the write window, retry the claim
once, preserve historical facts, and never acknowledge a corrupt recovery file.
A second PitchAPI opponent must also unlock a held club with frozen fixtures.
An unresolved current member may have no candidate row if the match itself
was unbound when the lineup was first imported.
A new independent spelling or removal of a conflicting Transfermarkt owner
must enable a verified identity-only retry without changing lineup bytes.
An unresolved conflict and unchanged successful replay must both be no-ops.
A completed move to a different club before the dated squad or a conflict
between a full appearance and zero independent minutes must block admission
before the first write. Correcting only that evidence must wake the unchanged
file once. Future moves and Opta-sourced minutes cannot decide a claim.
A second, less complete stats file cannot promote a held lineup candidate
or replace independent minutes before a correction.
"""

from contextlib import redirect_stderr, redirect_stdout
from datetime import date
import io
import json
import os
from pathlib import Path
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from template_base import fresh, is_disposable_local_dsn
from test_panna_incremental_sync_e2e import _build_catalog
from test_reep_bridge_e2e import _asset_entry, _write_parquet
from vega.panna import __main__ as cli, catalog, sync


DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")
NATIVE = ["--mode", "sync", "--native-identity"]
SCHEDULED = [*NATIVE, "--report-identity-separately"]
AUDIT = ["--mode", "native-identity-audit"]
REPLAY = ["--mode", "native-identity-replay"]
BASELINE = ["--mode", "identity-baseline"]
VERIFY = ["--mode", "identity-verify"]
HEALTHY = dict(status="ok", schema_ready=True, registry_ready=True, memberships=1, clubs=1,
               linked_players=1, linked_clubs=1, lineup_confirmed=1, tm_confirmed=0,
               candidates=0, conflicts=0, unresolved=0, observed_at="2026-11-28T14:20:00Z")


class NativeOptions(unittest.TestCase):
    def test_public_verification_never_runs_implicitly_in_sync_or_audit(self):
        with patch.object(cli.psycopg, "connect", side_effect=AssertionError("unexpected DB access")), \
                redirect_stderr(io.StringIO()):
            for args in (AUDIT, BASELINE, VERIFY, NATIVE, SCHEDULED, REPLAY, ["--mode", "sync", "--with-reep"]):
                with self.subTest(args=args):
                    self.assertEqual(cli.main([*args, "--verify-public-history"]), 1)

    def test_conflicting_inputs_stop_before_connecting(self):
        with patch.object(cli.psycopg, "connect", side_effect=AssertionError("unexpected DB access")), \
                redirect_stderr(io.StringIO()):
            for args in ([*SCHEDULED, "--with-reep"], [*NATIVE, "--reep-dir", "ignored"],
                         [*NATIVE, "--replay-external"], [*NATIVE, "--no-reverse-tm"],
                         [*SCHEDULED, "--dry-run"], [*SCHEDULED, "--only", "squads"],
                         [*SCHEDULED, "--force"], [*SCHEDULED, "--replay-squads"],
                         ["--mode", "sync", "--replay-squads"], ["--mode", "backfill", "--native-identity"],
                         [*AUDIT, "--report-identity-separately"], [*AUDIT, "--with-reep"],
                         [*BASELINE, "--dry-run"], [*VERIFY, "--native-identity"], REPLAY,
                         [*REPLAY, "--since", "2024-01-01", "--through", "2026-01-01"],
                         [*REPLAY, "--since", "2026-01-02", "--through", "2026-01-01"]):
                with self.subTest(args=args):
                    self.assertEqual(cli.main(args), 1)
            for key, value in (("VEGA_REEP_ENABLED", "true"), ("VEGA_REEP_DIR", "release")):
                with patch.dict(os.environ, {key: value}):
                    self.assertEqual(cli.main(SCHEDULED), 1)


@unittest.skipUnless(DSN, "needs a disposable local PostgreSQL 18 database")
class NativeRollback(unittest.TestCase):
    def test_retired_batch_is_unusable_even_in_legacy_writers(self):
        from vega.panna import ingest, reconcile, reep
        from vega.panna.identity_guard import baseline_report, require_preserved

        if not is_disposable_local_dsn(DSN):
            raise RuntimeError("local disposable database required")
        db = fresh(DSN)
        self.addCleanup(db.close)
        sql = db.execute
        ids = {}
        sql("SET ROLE vega_collect")
        for kind in ("player", "team", "competition", "venue", "referee"):
            ids[kind] = sql(f"INSERT INTO core.{kind}s(name) VALUES ('Historical name') RETURNING id").fetchone()[0]
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id,is_current)
                   VALUES (%s,'opta','ordinary',%s,false)""", (kind, ids[kind]))
        self.assertTrue(baseline_report(db, create=True)["ok"])
        batch = require_preserved(db)["batch"]
        for kind, entity in ids.items():
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES (%s,'opta','withdrawn',%s)""", (kind, entity))
        self.assertEqual(ingest._opta_player_map(db)["withdrawn"], ids["player"])
        self.assertEqual(ingest._opta_team_map(db)["withdrawn"], ids["team"])
        sql("RESET vega.native_identity_batch")
        sql("RESET ROLE")
        self.assertEqual(sql("SELECT ops.retire_native_batch(%s)", (batch,)).fetchone()[0], len(ids))
        sql("SET ROLE vega_collect")
        registry = sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider_key").fetchall()
        with self.subTest("legacy player and team maps"):
            self.assertEqual(ingest._opta_player_map(db), {"ordinary": ids["player"]})
            self.assertEqual(ingest._opta_team_map(db), {"ordinary": ids["team"]})
            self.assertEqual(reconcile._load_opta_player_links(db)[0], {"ordinary": ids["player"]})
        with self.subTest("legacy player enrichments"):
            names, stats = reconcile.reconcile_players_from_bios_chunked(
                db, [{"player_id": "withdrawn", "full_name": "Historical name", "dob": date(1990, 1, 1)}], set())
            self.assertNotIn("withdrawn", names)
            self.assertEqual(stats["enriched"], 0)
            self.assertEqual(sql("SELECT birth_date FROM core.players WHERE id=%s", (ids["player"],)).fetchone(), (None,))
        with self.subTest("legacy fixture matchers"):
            fixtures = [dict(competition="ordinary", match_date=date.today(), home_score=1, away_score=0,
                             home_team_id="withdrawn", away_team_id=None, home_team="Historical name", away_team=None)]
            self.assertEqual(reconcile.reconcile_teams(db, fixtures, set())[0], {"ordinary": ids["team"]})
        with self.subTest("legacy competition and venue aliases"):
            self.assertEqual(reconcile.reconcile_competitions(db, {"ordinary", "withdrawn"}, set()),
                             {"ordinary": ids["competition"]})
            for key, expected in (("ordinary", ids), ("withdrawn", {})):
                self.assertEqual(reconcile._resolve_venue(db, key, "Historical name", None, None, {}), expected.get("venue"))
                self.assertEqual(reconcile._resolve_referee(db, key, "Historical name", {}), expected.get("referee"))
        with self.subTest("bridge excludes only the rejected key"):
            guard = reep._load_entity_guard_state(db, "player")
            self.assertNotIn(ids["player"], guard.blocked_entity_ids)
            self.assertIn(("opta", "withdrawn"), guard.quarantined_keys)
            self.assertNotIn(("opta", "ordinary"), guard.quarantined_keys)
            self.assertFalse(reep.load_quarantined_reep_keys(db, "player", "pitchapi"))
        self.assertEqual(registry, sql("SELECT xmin::text,* FROM core.provider_ids ORDER BY entity_type,provider_key").fetchall())
        self.assertTrue(baseline_report(db)["ok"])
        # A previous migration state has no native ledger and only legacy aliases.
        sql("RESET ROLE")
        with db.transaction(force_rollback=True):
            sql("ALTER TABLE ops.native_identity_additions RENAME TO hidden_for_legacy_schema")
            sql("SET LOCAL ROLE vega_collect")
            self.assertEqual(ingest._opta_player_map(db)["ordinary"], ids["player"])
            self.assertEqual(ingest._opta_team_map(db)["ordinary"], ids["team"])


@unittest.skipUnless(DSN, "needs a disposable local PostgreSQL 18 database")
class NativeSync(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN, exact=("vega_v2_pannadata_e2e",), prefixes=("vega_v2_reep_",)):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.assets = {}
        self.enterContext(patch.dict(os.environ, {"VEGA_REEP_ENABLED": "", "VEGA_REEP_DIR": "",
                                                  "VEGA_PANNA_RECENT_DAYS": "60", "V2_CALC_DATABASE_URL": ""}))
        self.enterContext(patch.object(sync, "verify_and_prepare_reep_dir", side_effect=AssertionError("Reep invoked")))
        for tag, names in (("opta-latest", catalog.OPTA_CORE_ASSETS), ("fbref-latest", catalog.FBREF_ASSETS),
                           ("understat-latest", catalog.UNDERSTAT_ASSETS)):
            for name in names:
                self.assets[name] = _asset_entry(tag, _write_parquet(self.root, name, {"test": [1]}))
        sample = _build_catalog(
            self.root / "sample", include_missing_data=True, updated_attendance=46000, v2_values=False,
            dates_by_match={k: date(2025, 11, 25 + i) for i, k in enumerate(
                ("m_hist_loaded", "m_hist_missing", "m_hist_updated", "m_recent"))},
            updated_at="2025-11-28T00:00:00Z",
        )
        self.assets.update({a["name"]: a for a in sample})
        squad = _write_parquet(self.root, "squads.parquet", {
            "team_id": ["opta_t_psg"], "team": ["Paris Saint-Germain"], "league": ["Ligue_1"],
            "player_id": ["opta_p_1"], "position": ["Striker"], "season": ["2025-2026"], "build_id": ["a"],
        })
        self.assets[squad.name] = _asset_entry("opta-latest", squad)
        for asset in self.assets.values():
            checkpoint = ("complete:reep=legacy" if asset["name"] in ("opta_fixtures.parquet", "opta_lineups.parquet")
                          else "complete:identity_pending")
            sync._set_state(self.db, asset, "ok", checkpoint=checkpoint)
        # A baseline cannot be vacuously satisfied by an empty provider registry.
        team = self.db.execute("INSERT INTO core.teams(name) VALUES ('Fixture club') RETURNING id").fetchone()[0]
        self.db.execute("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                            VALUES ('team','opta','fixture_team',%s)""", (team,))
        if self._testMethodName != "test_missing_baseline_blocks_import":
            self.assertEqual(self.invoke(BASELINE), 0)
            self.assertTrue(self.summary["ok"])
            self.assertEqual(self.markers, [])

    def invoke(self, args=SCHEDULED, *, collect=False):
        buf = io.StringIO()
        dsn = DSN + "?options=-crole%3Dvega_collect" if collect else DSN
        assets = sorted(self.assets.values(), key=catalog.asset_sort_key)
        with patch.object(sync, "discover_github_assets", return_value=assets) as discover, redirect_stdout(buf):
            rc = cli.main([*args, "--database-url", dsn, "--scratch", str(self.root / "scratch")])
        if args[:2] in (AUDIT, VERIFY, BASELINE, REPLAY):
            discover.assert_not_called()
        self.records = records = [json.loads(line) for line in buf.getvalue().splitlines() if line.startswith("{")]
        self.markers = [r for r in records if r.get("event") == "scheduled_sync_complete"]
        self.loaded = [r["asset"] for r in records if r.get("event") == "asset_done"]
        self.summary = next(r for r in reversed(records) if r.get("event") != "scheduled_sync_complete")
        return rc

    def checkpoints(self):
        return dict(self.db.execute("SELECT asset_name,xmin::text FROM ops.panna_sync_state"))

    def test_operator_masks_known_links_without_writes_or_heartbeat(self):
        # A second identity check cannot update checkpoints or clear the scheduled alarm.
        before = self.checkpoints()
        snapshot = object()
        def capture(conn):
            self.assertEqual(conn.execute("SHOW transaction_read_only").fetchone()[0], "on")
            self.assertEqual(conn.execute("SHOW transaction_isolation").fetchone()[0], "repeatable read")
            return snapshot

        def verify(evidence, *, fixtures_path, lineups_path, bio_path):
            self.assertIs(evidence, snapshot)
            self.assertTrue(all(path.is_file() for path in (fixtures_path, lineups_path, bio_path)))
            return {"status": "ok", "ok": True, "teams": {"correct": 5}, "players": {"correct": 20}}

        args = ["--mode", "native-identity-validate"]
        with patch("vega.panna.native_validation.capture_native_validation", side_effect=capture), \
                patch("vega.panna.native_validation.validate_native", side_effect=verify) as run:
            self.assertEqual(self.invoke(args, collect=True), 0)
            run.assert_called_once()
        self.assertEqual(self.summary["event"], "native_identity_validation")
        self.assertTrue(self.summary["read_only"])
        self.assertTrue(self.summary["ok"])
        self.assertEqual(set(self.summary["inputs"]), {"opta_fixtures.parquet", "opta_lineups.parquet", "opta_players.parquet"})
        self.assertEqual((self.loaded, self.markers), ([], []))
        with patch("vega.panna.native_validation.validate_native", return_value={"status": "mismatch", "ok": False}):
            self.assertEqual(self.invoke(args, collect=True), 1)
        self.assertFalse(self.summary["ok"])
        self.assertEqual(self.checkpoints(), before)

    def test_operator_validation_requires_complete_and_verified_inputs(self):
        # Truncation, missing catalog entries or invalid bytes cannot produce a precision score.
        before = self.checkpoints()
        name = "opta_lineups.parquet"
        original = self.assets[name]
        for modified in (None, {**original, "sha256": None}, {**original, "sha256": "0"*64}):
            if modified is None:
                self.assets.pop(name)
            else:
                self.assets[name] = modified
            with patch("vega.panna.native_validation.validate_native") as check:
                self.assertEqual(self.invoke(["--mode", "native-identity-validate"], collect=True), 1)
                check.assert_not_called()
            self.assertFalse(self.summary["ok"])
            self.assertEqual(self.markers, [])
            self.assertNotIn(str(self.root), json.dumps(self.summary))
        self.assertEqual(self.checkpoints(), before)

    def test_missing_baseline_blocks_import(self):
        before = self.checkpoints()
        self.assertEqual(self.invoke(VERIFY), 1)
        self.assertFalse(self.summary["ok"])
        self.assertEqual(self.invoke(), 1)
        self.assertEqual((self.loaded, self.markers), ([], []))
        blocked = next(r for r in self.records if r.get("event") == "native_identity_guard_failed")
        self.assertEqual((blocked["stage"], blocked["reason"]), ("before", "baseline_missing"))
        self.assertEqual(before, self.checkpoints())

    def test_preservation_evidence_uses_batch_and_counts_only(self):
        self.assertEqual(self.invoke(), 0)
        checks = [r for r in self.records if r.get("event") == "native_identity_guard"]
        self.assertEqual([r["stage"] for r in checks], ["before", "after"])
        self.assertTrue(checks[0]["batch"])
        self.assertEqual(checks[0]["batch"], checks[1]["batch"])
        # The global inventory may include other days. This job starts empty.
        self.assertEqual(checks[0]["run_additions"], 0)
        self.assertEqual(checks[1]["run_additions"], checks[1]["batch_additions"] - checks[0]["batch_additions"])
        for check in checks:
            self.assertEqual((check["baseline_keys"], check["missing"], check["reassigned"]), (1, 0, 0))
            self.assertNotIn("baseline_id", check)
            self.assertNotIn("fixture_team", json.dumps(check))

        from vega.panna.identity_guard import require_preserved

        calls = []

        def lose_keys(conn):
            if not calls:
                calls.append("before")
                return require_preserved(conn)
            failure = RuntimeError("sensitive provider key")
            failure.report = {"ok": False, "missing": 1, "provider_key": "sensitive provider key"}
            raise failure

        with patch("vega.panna.identity_guard.require_preserved", side_effect=lose_keys):
            self.assertEqual(self.invoke(), 1)
            self.assertEqual(self.markers, [])
            blocked = next(r for r in self.records if r.get("event") == "native_identity_guard_failed")
            self.assertEqual((blocked["stage"], blocked["missing"]), ("after", 1))
            self.assertNotIn("sensitive provider key", json.dumps(self.records))

    def test_public_history_is_an_explicit_read_only_replay_check(self):
        args = [*REPLAY, "--since", "2026-01-01", "--through", "2026-01-31"]
        before = self.checkpoints()

        def verify(conn, *, since, through):
            self.assertEqual(conn.info.transaction_status.name, "IDLE")
            self.assertTrue(conn.autocommit)
            self.assertEqual((since, through), (date(2026, 1, 1), date(2026, 1, 31)))
            return response

        public = Mock(side_effect=verify)
        with patch.dict(sys.modules, {"vega.panna.public_history": SimpleNamespace(verify_public_history=public)}):
            self.assertEqual(self.invoke(args, collect=True), 0)
            public.assert_not_called()
            for response in ({"ok": False, "status": "failed"}, {"ok": False, "status": "no_evidence"},
                             {"ok": True, "status": "verified"}):
                self.assertEqual(self.invoke([*args, "--verify-public-history"], collect=True),
                                 1 if response["status"] == "failed" else 0)
                self.assertEqual(self.summary["public_history"], response)
                self.assertEqual(self.summary["status"], response["status"])
                self.assertEqual(self.summary["since"], "2026-01-01")
                self.assertEqual(self.summary["through"], "2026-01-31")
                self.assertEqual(self.markers, [])
            self.assertEqual(public.call_count, 3)
        self.assertEqual(before, self.checkpoints())

    def test_native_session_guard_checked_at_both_ends(self):
        from vega.panna.identity_guard import require_preserved

        with patch("vega.panna.identity_guard.require_preserved", wraps=require_preserved) as check, \
                redirect_stdout(io.StringIO()):
            result = sync.run_sync(self.db, native_identity=True, scheduled=True, assets=list(self.assets.values()))
        self.assertEqual(result["status"], "degraded")
        self.assertEqual(check.call_count, 2)
        self.assertFalse(self.db.execute("SELECT current_setting('vega.native_identity_batch',true)").fetchone()[0])
        self.assertEqual(self.invoke(VERIFY, collect=True), 0)
        self.assertTrue(self.summary["ok"])
        self.assertEqual(self.markers, [])

    def load_facts(self):
        self.db.execute("INSERT INTO core.countries(code) VALUES ('FRA') ON CONFLICT DO NOTHING")
        with redirect_stdout(io.StringIO()):
            result = sync.run_sync(self.db, assets=list(self.assets.values()), force=True,
                                   only={"opta_fixtures", "opta_players", "opta_lineups", "opta_player_stats"})
        self.assertEqual(result["errors"], 0)
        self.db.execute("UPDATE core.matches SET updated_at=now()-interval '1 day'")

    def test_pending_native_recovery_only_reconciles_identity_once(self):
        from vega.panna import ingest

        self.load_facts()
        sql = self.db.execute
        sql("UPDATE ops.panna_sync_state SET checkpoint='complete:identity_pending' WHERE asset_name='opta_fixtures.parquet'")
        sql("UPDATE core.matches SET updated_at=now()")

        def versions():
            return {table: sql(f"SELECT xmin::text,* FROM core.{table} ORDER BY 2,3").fetchall()
                    for table in ("teams", "players", "provider_ids", "matches", "opta_lineup_details", "player_match_stats")}

        before = versions()
        with patch.object(ingest, "reconcile_matches", side_effect=AssertionError("unexpected match rewrite")), \
                patch.object(ingest, "reconcile_players_from_bios_chunked", side_effect=AssertionError("profile rewrite")), \
                patch.object(ingest, "reconcile_teams", wraps=ingest.reconcile_teams) as teams, \
                patch.object(ingest, "_reconcile_players_two_pass", wraps=ingest._reconcile_players_two_pass) as players:
            self.assertEqual(self.invoke(collect=True), 0, self.summary)
            self.assertEqual(self.loaded, ["opta_fixtures.parquet", "squads.parquet", "opta_lineups.parquet"])
            self.assertEqual(before, versions())
            after = self.checkpoints()
            self.assertEqual(self.invoke(collect=True), 0)
            self.assertEqual(self.loaded, [])
            self.assertEqual(self.checkpoints(), after)
            self.assertEqual((teams.call_count, players.call_count), (1, 1))

    def test_late_evidence_unchanged_native_v1(self):
        self._late_lineup(changed=False)

    def test_late_evidence_unchanged_lineup(self):
        self._late_lineup(changed=False, legacy=False)

    def test_late_evidence_changed_file_outside_write_window(self):
        self._late_lineup(changed=True)

    def test_late_evidence_unbound_match_without_candidate(self):
        self._late_lineup(changed=False, missing_match=True)

    def test_corrected_roster_unlocks_unchanged_lineup_once(self):
        self._late_lineup(changed=False, legacy=False, pending="roster")

    def test_independent_spelling_unlocks_unchanged_lineup_once(self):
        self._late_lineup(changed=False, legacy=False, pending="name")

    def test_completed_transfer_veto_retries_after_date_correction(self):
        self._late_lineup(changed=False, legacy=False, pending="transfer")

    def test_minutes_disagreement_retries_after_independent_correction(self):
        self._late_lineup(changed=False, legacy=False, pending="minutes")

    def test_opta_minutes_cannot_dispute_an_independent_lineup(self):
        self._late_lineup(changed=False, legacy=False, opta_minutes=True)

    def _late_lineup(self, *, changed, legacy=True, missing_match=False, pending=None, opta_minutes=False):
        from vega.store import Store

        Store(self.db).season("2025/2026")
        sql = self.db.execute
        home = sql("INSERT INTO core.teams(name) VALUES ('Paris Saint-Germain') RETURNING id").fetchone()[0]
        away = sql("INSERT INTO core.teams(name) VALUES ('Olympique Lyonnais') RETURNING id").fetchone()[0]
        pid = sql("INSERT INTO core.players(name) VALUES ('Ousmane Dembele') RETURNING id").fetchone()[0]
        def pitch_name():
            sql("""INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                   SELECT 'player',id,name,lower(name),'source_spelling','pitchapi'
                   FROM core.players WHERE id=%s""", (pid,))
        if pending != "name":
            pitch_name()
        if pending == "transfer":
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('team','transfermarkt','111',%s),('player','transfermarkt','222',%s),
                          ('team','transfermarkt','333',%s)""", (home, pid, away))
            sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
                   VALUES ('transfers','222',1,'2026-11-28',now())""")
            sql("""INSERT INTO core.player_transfers(player_id,transfer_date,source_key,from_provider_club,
                   to_provider_club,to_team_id,kind,pending,source,as_of)
                   VALUES (%s,'2026-11-25','move','111','333',%s,'transfer',false,'transfermarkt','2026-11-28')""",
                (pid, away))
        if pending == "roster":
            owner = sql("INSERT INTO core.players(name) VALUES ('Different Player') RETURNING id").fetchone()[0]
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('team','transfermarkt','111',%s),('player','transfermarkt','222',%s)""", (home, owner))
            sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
                   VALUES ('squad','111:2025',1,'2026-11-28',now())""")
            sql("""INSERT INTO core.provider_squads(provider,club_key,season_year,player_key,shirt_number,read_on)
                   VALUES ('transfermarkt','111',2025,'222',10,'2026-11-28')""")
            sql("""INSERT INTO core.provider_players(provider,provider_key,name,read_on)
                   VALUES ('transfermarkt','222','Ousmane Dembele','2026-11-28')""")
        cid = sql("INSERT INTO core.competitions(name) VALUES ('Ligue 1') RETURNING id").fetchone()[0]
        eid = sql("INSERT INTO core.competition_seasons(competition_id,season_id) VALUES (%s,2025) RETURNING id",
                  (cid,)).fetchone()[0]
        mid = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                     status,source,home_score,away_score,updated_at)
                     VALUES (%s,2025,'2025-11-25',%s,%s,'finished','pitchapi',2,0,now()-interval '1 day')
                     RETURNING id""", (eid, home, away)).fetchone()[0]
        for kind, entity, op, pitch in (("team", home, "opta_t_psg", "t_AAAAAA"), ("player", pid, None, "p_AAAAAA"),
                                        ("match", mid, None if missing_match else "m_hist_loaded", "m_AAAAAA")):
            for provider, key in (("opta", op), ("pitchapi", pitch)):
                if key:
                    sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES (%s,%s,%s,%s)",
                        (kind, provider, key, entity))
        asset = self.assets["opta_lineups.parquet"]
        path = Path(asset["path"])
        sync._set_state(self.db, asset, "ok", checkpoint="complete:identity_pending")
        link = """SELECT entity_id FROM core.provider_ids WHERE provider='opta' AND entity_type='player'
                  AND provider_key='opta_p_1' AND is_current"""
        self.assertEqual(self.invoke(collect=True), 0, self.summary)
        self.assertEqual(self.markers[0]["identity_status"], "degraded")
        self.assertEqual(sql(link).fetchall(), [])
        self.assertEqual(sql("""SELECT reason FROM ops.native_identity_candidates
                                WHERE provider_key='opta_p_1'""").fetchone(),
                         None if missing_match else ("unconfirmed_lineup",))
        self.assertEqual(self.invoke(collect=True), 0)
        self.assertEqual(self.loaded, [])
        if not changed and legacy:
            sync._set_state(self.db, asset, "ok", checkpoint="complete:native_identity=v1")
        if missing_match:
            sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                   VALUES ('match','opta','m_hist_loaded',%s)""", (mid,))
        sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'lineups','ok')", (mid,))
        sql("""INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number)
               VALUES (2025,%s,%s,%s,10)""", (mid, home, pid))
        if pending == "minutes" or opta_minutes:
            sql("INSERT INTO ops.family_state(match_id,family,status) VALUES (%s,'player_stats','ok')", (mid,))
            sql("""INSERT INTO core.player_match_stats(season_id,match_id,team_id,player_id,minutes_played)
                   VALUES (2025,%s,%s,%s,0)""", (mid, home, pid))
            if opta_minutes:
                sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'player_stats','opta')", (mid,))

        # A changed release can take ownership of an unsettled PitchAPI lineup.
        # It must leave an already settled Opta match in the same file alone.
        other = sql("""INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                       status,source,home_score,away_score,updated_at)
                       VALUES (%s,2025,'2025-11-27',%s,%s,'finished','opta',3,1,now()-interval '1 day')
                       RETURNING id""", (eid, home, away)).fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
               VALUES ('match','opta','m_hist_updated',%s)""", (other,))
        sql("INSERT INTO ops.family_provenance(match_id,family,provider) VALUES (%s,'lineups','opta')", (other,))
        sql("""INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,shirt_number)
               VALUES (2025,%s,%s,%s,17)""", (other, home, pid))

        def versions():
            # The match whose lineup changes is published with it: its revision moves, none of its facts.
            return [sql("SELECT xmin::text,* FROM core.matches WHERE id=ANY(%s) ORDER BY id",
                        ([other] if changed else [mid, other],)).fetchall(),
                    sql("SELECT to_jsonb(m) - 'revision' - 'updated_at' FROM core.matches m ORDER BY id").fetchall(),
                    sql("SELECT xmin::text,* FROM core.players").fetchall(),
                    *[sql(f"SELECT xmin::text,* FROM core.{table} WHERE match_id=ANY(%s) ORDER BY match_id",
                          ([other] if changed else [mid, other],)).fetchall()
                      for table in ("lineup_players", "opta_lineup_details")]]

        before = versions()
        data = path.read_bytes()
        if changed:
            import pyarrow.parquet as pq

            pq.write_table(pq.read_table(path), path, compression="gzip")
            self.assets[path.name] = _asset_entry("opta-latest", path, "2025-11-29T00:00:00Z")
            self.assertNotEqual(asset["sha256"], self.assets[path.name]["sha256"])
        else:
            checkpoints = self.checkpoints()
            path.write_bytes(b"X" * len(data))
            self.assertEqual(self.invoke(collect=True), 1)
            self.assertEqual(self.markers, [])
            self.assertEqual(self.checkpoints(), checkpoints)
            path.write_bytes(data)
        if pending:
            self.assertEqual(self.invoke(collect=True), 0, self.summary)
            self.assertEqual(self.loaded, [path.name])
            self.assertEqual(sql(link).fetchall(), [])
            if pending == "minutes":
                # The stats pass may omit the disputed player but contain a
                # teammate. Do not lose independent family provenance.
                from vega.panna import ingest
                from vega.panna.identity_guard import require_preserved

                peer = sql("INSERT INTO core.players(name) VALUES ('Teammate') RETURNING id").fetchone()[0]
                sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                       VALUES ('player','opta','teammate',%s)""", (peer,))
                before = versions()
                stats = _write_parquet(self.root, "stats.parquet", {
                    "match_id": ["m_hist_loaded"] * 2, "player_id": ["opta_p_1","teammate"],
                    "team_id": ["opta_t_psg"] * 2, "player_name": ["Ousmane Dembele","Teammate"],
                    "shirt_number": [10, 11], "minsPlayed": [90, 90]})
                require_preserved(self.db)
                try:
                    with patch.object(ingest, "_reconcile_players_two_pass",
                                      side_effect=AssertionError("stats must not independently authorize a native claim")):
                        self.assertEqual(ingest.load_player_stats(self.db, stats, {}, set()), (2, 0))
                finally:
                    sql("RESET vega.native_identity_batch")
                self.assertEqual(sql(link).fetchall(), [])
                self.assertEqual(sql("SELECT minutes_played FROM core.player_match_stats WHERE match_id=%s", (mid,)).fetchall(), [(0,)])
            checkpoints = self.checkpoints()
            self.assertEqual(self.invoke(collect=True), 0, self.summary)
            self.assertEqual(self.loaded, [])
            self.assertEqual(self.checkpoints(), checkpoints)
            if pending == "roster":
                self.assertEqual(sql("""SELECT reason FROM ops.native_identity_candidates
                                        WHERE provider_key='opta_p_1'""").fetchone(), ("provider_disagreement",))
                # Only a spelling correction. No club change or player re-assignment.
                sql("UPDATE core.provider_players SET name='Different Player' WHERE provider_key='222'")
            elif pending == "transfer":
                self.assertEqual(sql("""SELECT reason FROM ops.native_identity_candidates
                                        WHERE provider_key='opta_p_1'""").fetchone(), ("provider_disagreement",))
                sql("UPDATE core.player_transfers SET transfer_date='2026-12-01' WHERE player_id=%s", (pid,))
            elif pending == "minutes":
                sql("UPDATE core.player_match_stats SET minutes_played=90 WHERE match_id=%s", (mid,))
            else:
                pitch_name()
        with patch.object(sync, "load_lineups", wraps=sync.load_lineups) as load:
            self.assertEqual(self.invoke(collect=True), 0, self.summary)
            self.assertTrue(load.call_args.kwargs["recover_identities" if changed else "identity_only"])
        self.assertEqual(self.loaded, [path.name])
        self.assertEqual(sql(link).fetchall(), [(pid,)])
        self.assertEqual(sql("""SELECT entity_id,rule FROM ops.native_identity_evidence
                                WHERE provider_key='opta_p_1'""").fetchall(), [(pid, "pitchapi_lineup_name_shirt")])
        checkpoints = self.checkpoints()
        self.assertEqual(self.invoke(collect=True), 0, self.summary)
        self.assertEqual(self.loaded, [])
        self.assertEqual(self.checkpoints(), checkpoints)
        self.assertEqual(versions(), before)

    def test_late_evidence_second_opponent_unchanged_fixtures(self):
        self._late_opponent("fixture")

    def test_wait_for_current_match_key_on_unchanged_fixtures(self):
        # A match marked PitchAPI without a current key must wait.
        self._late_opponent("match")

    def test_wait_for_independent_name_on_unchanged_fixtures(self):
        # A display spelling cannot authorize a club. A later source
        # spelling must wake the unchanged fixture file exactly once.
        self._late_opponent("name")

    def test_wait_for_fixture_hold_release_on_unchanged_fixtures(self):
        # A disputed match cannot vote even if its score agrees. Releasing
        # the hold changes the evidence without changing the match row.
        self._late_opponent("review")

    def _late_opponent(self, pending):
        import pyarrow.parquet as pq
        from vega.store import Store

        Store(self.db).season("2025/2026")
        sql = self.db.execute
        home, west, away = [row[0] for row in sql("""INSERT INTO core.teams(name)
            VALUES ('Paris Saint-Germain'),('West Town'),('Olympique Lyonnais') RETURNING id""")]
        cid = sql("INSERT INTO core.competitions(name) VALUES ('Ligue 1') RETURNING id").fetchone()[0]
        eid = sql("INSERT INTO core.competition_seasons(competition_id,season_id) VALUES (%s,2025) RETURNING id",
                  (cid,)).fetchone()[0]
        sql("""INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES
               ('team','opta','opta_t_psg',%s),('team','pitchapi','t_AAAAAA',%s),('team','pitchapi','t_BBBBBB',%s),
               ('team','opta','west',%s),('team','pitchapi','t_CCCCCC',%s)""", (home, home, away, west, west))
        fixture = """INSERT INTO core.matches(competition_season_id,season_id,match_date,home_team_id,away_team_id,
                     status,source,home_score,away_score) VALUES (%s,2025,%s,%s,%s,'finished','pitchapi',%s,0)
                     RETURNING id"""
        key = """INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id)
                 VALUES ('match','pitchapi',%s,%s)"""
        spelling = """INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source)
                      SELECT 'team',id,name,lower(name),'source_spelling','pitchapi'
                      FROM core.teams WHERE id=%s"""
        first = sql(fixture, (eid, date(2025, 11, 25), home, away, 2)).fetchone()[0]
        second_args = (eid, date(2025, 11, 26), west, away, 1)
        if pending != "fixture":
            second = sql(fixture, second_args).fetchone()[0]
        sql(key, ("m_AAAAAA", first))
        if pending not in ("fixture", "match"):
            sql(key, ("m_BBBBBB", second))
        if pending != "name":
            sql(spelling, (away,))
        if pending == "review":
            sql("""INSERT INTO ops.identity_review(entity_type,provider,provider_key,provider_name,reason,status)
                   VALUES ('match','pitchapi','m_BBBBBB','Held','AMBIGUOUS','ignored')""")
        name = "opta_fixtures.parquet"
        rows = pq.read_table(self.assets[name]["path"]).to_pydict()
        rows["home_team_id"][1], rows["home_team"][1] = "west", "West Town"
        self.assets[name] = _asset_entry("opta-latest", _write_parquet(self.root, name, rows), "2025-11-28T00:00:00Z")
        sync._set_state(self.db, self.assets[name], "ok", checkpoint="complete:identity_pending")
        link = "SELECT entity_id FROM core.provider_ids WHERE provider='opta' AND provider_key='opta_t_ol'"
        self.assertEqual(self.invoke(collect=True), 0, self.summary)
        self.assertEqual(sql(link).fetchall(), [])
        self.assertEqual(self.invoke(collect=True), 0)
        self.assertEqual(self.loaded, [])
        if pending in ("fixture", "match"):
            if pending == "fixture":
                second = sql(fixture, second_args).fetchone()[0]
            sql(key, ("m_BBBBBB", second))
        elif pending == "name":
            sql(spelling, (away,))
        else:
            sql("""DELETE FROM ops.identity_review WHERE entity_type='match'
                   AND provider='pitchapi' AND provider_key='m_BBBBBB'""")
        versions = "SELECT xmin::text,* FROM core.matches ORDER BY id"
        before = sql(versions).fetchall()
        self.assertEqual(self.invoke(collect=True), 0, self.summary)
        self.assertEqual(self.loaded, [name])
        self.assertEqual(sql(link).fetchall(), [(away,)])
        self.assertEqual(self.invoke(collect=True), 0)
        self.assertEqual(self.loaded, [])
        self.assertEqual(sql(versions).fetchall(), before)

    def test_bad_pending_file_does_not_promote_or_lose_the_checkpoint(self):
        self.load_facts()
        asset = self.assets["opta_lineups.parquet"]
        path = Path(asset["path"])
        data = path.read_bytes()
        before = self.checkpoints()[path.name]
        path.write_bytes(b"X" * len(data))
        for _ in range(2):
            self.assertEqual(self.invoke(), 1)
            self.assertEqual(self.markers, [])
            self.assertEqual(self.checkpoints()[path.name], before)
        path.write_bytes(data)
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.loaded, [path.name])
        self.assertEqual(self.invoke(), 0)
        self.assertEqual(self.loaded, [])

    def test_transition_replays_only_squads_and_preserves_settled_facts(self):
        self.load_facts()
        self.db.execute("""UPDATE ops.panna_sync_state SET checkpoint='complete:reep=legacy'
                            WHERE asset_name IN ('squads.parquet','opta_fixtures.parquet','opta_lineups.parquet')""")

        def versions():
            return self.db.execute("SELECT match_id,xmin::text FROM core.opta_lineup_details ORDER BY 1").fetchall()

        before, versions_before = self.checkpoints(), versions()
        self.assertTrue(versions_before)
        with patch("vega.panna.native_identity.refresh_native_identity", return_value=HEALTHY) as refresh:
            self.assertEqual(self.invoke(), 0, self.summary)
            self.assertEqual(self.loaded, ["squads.parquet"])
            self.assertEqual(self.markers, [dict(event="scheduled_sync_complete", status="ok", errors=0,
                                                 identity_source="native", identity_status="ok", reep_status="disabled")])
            after = self.checkpoints()
            self.assertEqual([name for name in before if before[name] != after[name]], ["squads.parquet"])
            self.assertEqual(self.invoke(), 0, self.summary)
            self.assertEqual(self.loaded, [])
            self.assertEqual(self.checkpoints(), after)
            self.assertEqual(refresh.call_count, 2)
        self.assertEqual(versions_before, versions())

    def test_worker_end_to_end_with_independent_club_and_player_evidence(self):
        from vega.store import Store

        year = date.today().year - int(date.today().month < 7)
        season = f"{year}/{year+1}"
        Store(self.db).season(season)
        sql = self.db.execute
        club = sql("INSERT INTO core.teams(name) VALUES ('Paris Saint-Germain') RETURNING id").fetchone()[0]
        player = sql("INSERT INTO core.players(name) VALUES ('Ousmane Dembele') RETURNING id").fetchone()[0]
        for kind, entity, op, pitch, tm in (("team", club, "opta_t_psg", "t_AAAAAA", "111"),
                                           ("player", player, "opta_p_1", "p_AAAAAA", "222")):
            for provider, key in (("opta", op), ("pitchapi", pitch), ("transfermarkt", tm)):
                sql("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES (%s,%s,%s,%s)",
                    (kind, provider, key, entity))
        sql("""INSERT INTO ops.transfermarkt_reads(kind,provider_key,priority,read_at,next_due_at)
               VALUES ('squad',%s,1,now(),now())""", (f"111:{year}",))
        sql("""INSERT INTO core.provider_squads(provider,club_key,season_year,player_key,shirt_number,read_on)
               VALUES ('transfermarkt','111',%s,'222',7,current_date)""", (year,))
        sql("""INSERT INTO core.provider_players(provider,provider_key,name,read_on)
               VALUES ('transfermarkt','222','Ousmane Dembele',current_date)""")
        squad = _write_parquet(self.root, "squads.parquet", {
            "team_id": ["opta_t_psg"], "league": ["Ligue_1"], "player_id": ["opta_p_1"], "season": [season],
        })
        self.assets[squad.name] = _asset_entry("opta-latest", squad, date.today().isoformat() + "T00:00:00Z")
        for expected in (["squads.parquet"], []):
            self.assertEqual(self.invoke(collect=True), 0, self.summary)
            self.assertEqual(self.loaded, expected)
            self.assertEqual(self.markers[0]["identity_status"], "ok", self.summary)
        self.assertEqual(self.invoke(AUDIT, collect=True), 0)
        self.assertEqual((self.summary["identity_status"], self.summary["evidence"]["tm_confirmed"]), ("ok", 1))

    def test_identity_failures_and_recovery_with_no_new_assets(self):
        for health in ({"status": "missing"}, dict(HEALTHY, status="pending"), dict(HEALTHY, memberships=0),
                       dict(HEALTHY, linked_players=0), dict(HEALTHY, linked_clubs=0),
                       dict(HEALTHY, lineup_confirmed=0), RuntimeError("evaluation unavailable"),
                       dict(HEALTHY, lineup_confirmed=0, tm_confirmed=1)):
            expected = "ok" if isinstance(health, dict) and health.get("tm_confirmed") else "degraded"
            with self.subTest(health=health), patch(
                "vega.panna.native_identity.refresh_native_identity", return_value=health,
                side_effect=health if isinstance(health, Exception) else None,
            ):
                self.assertEqual(self.invoke(), 0, self.summary)
                self.assertEqual(len(self.markers), 1)
                self.assertEqual(self.markers[0]["status"], expected)
                self.assertEqual(self.markers[0]["identity_status"], expected)
                self.assertEqual(self.markers[0]["reep_status"], "disabled")
        self.assertEqual(self.loaded, [])
        with patch("vega.panna.native_identity.refresh_native_identity", return_value=HEALTHY), \
                patch("vega.panna.native_identity.needs_native_squads", return_value=True):
            self.assertEqual(self.invoke(), 0)
            self.assertEqual(self.markers[0]["identity_status"], "degraded")
        self.assertEqual(self.invoke(NATIVE), 1)
        self.assertEqual(self.markers, [])

    def test_incomplete_or_locked_cannot_signal_success(self):
        self.db.execute("SELECT pg_advisory_lock(hashtextextended('vega_v2_panna_sync',0))")
        self.assertEqual(self.invoke(), 0)
        self.assertEqual((self.markers, self.summary["status"]), ([], "locked"))
        self.db.execute("SELECT pg_advisory_unlock_all()")
        self.assets.pop("passing.parquet")
        self.assertEqual(self.invoke(), 1)
        self.assertEqual((self.markers, self.summary["status"]), ([], "partial"))
        self.assets.pop("squads.parquet")
        self.assertEqual(self.invoke(), 1)
        self.assertEqual((self.markers, self.summary["status"]), ([], "partial"))

    def test_manual_replay_ignores_changed_unrelated_assets(self):
        before = self.checkpoints()
        self.assets["opta_events.parquet"]["sha256"] = "0" * 64
        with patch("vega.panna.native_identity.refresh_native_identity", return_value=HEALTHY), \
                patch.object(sync, "_drain_shots_agg_pending", side_effect=AssertionError("irrelevant write")):
            for _ in range(2):
                self.assertEqual(self.invoke([*NATIVE, "--replay-squads"]), 0, self.summary)
                self.assertEqual((self.loaded, self.markers), (["squads.parquet"], []))
        after = self.checkpoints()
        self.assertEqual([name for name in before if before[name] != after[name]], ["squads.parquet"])
        self.assertEqual(self.db.execute("SELECT player_name FROM ops.native_squad_memberships").fetchone(),
                         ("Ousmane Dembele",))
        self.assets.pop("squads.parquet")
        self.assertEqual(self.invoke([*NATIVE, "--replay-squads"]), 1)
        self.assertEqual(self.markers, [])

    def test_squad_replay_requires_verified_player_names(self):
        players = self.assets.pop("opta_players.parquet")
        for asset in (None, {**players, "sha256": "0"*64}):
            if asset:
                self.assets[asset["name"]] = asset
            with self.subTest(asset=asset), patch("vega.panna.native_identity.refresh_native_identity",
                                                  return_value=HEALTHY):
                self.assertEqual(self.invoke([*NATIVE, "--replay-squads"]), 1)
                self.assertEqual((self.loaded, self.markers), ([], []))
                self.assertEqual(self.db.execute("SELECT count(*) FROM ops.native_squad_memberships").fetchone(), (0,))

    def test_operator_audit_before_membership_import_is_read_only(self):
        before = self.checkpoints()
        self.assertEqual(self.invoke(AUDIT, collect=True), 0)
        self.assertEqual(self.markers, [])
        self.assertEqual(self.summary["event"], "native_identity_audit")
        self.assertTrue(self.summary["read_only"])
        self.assertEqual(self.summary["identity_status"], "degraded")
        self.assertIn("recent_lineup_matches", self.summary["evidence"])
        self.assertEqual(self.summary["registry"]["player"]["current_opta"], 0)
        self.assertEqual(self.invoke([*REPLAY, "--since", "2026-01-01", "--through", "2026-01-31"], collect=True), 0)
        self.assertTrue(self.summary["read_only"])
        self.assertEqual(self.markers, [])
        self.assertEqual(before, self.checkpoints())
