"""PN-111..121. Real sync, CLI, Parquet verifier and PG18 checkpoints, with offline providers."""
from contextlib import redirect_stdout, redirect_stderr
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from template_base import fresh, is_disposable_local_dsn
from test_reep_bridge_e2e import _asset_entry, _build_reep_release_dir, _write_parquet
from vega.panna import __main__ as cli, catalog, reep, sync

DSN = os.getenv("VEGA_V2_PANNADATA_E2E_DSN")
FLAG = "--report-identity-separately"


class ReepDownloadRecovery(unittest.TestCase):
    def test_archived_reep_manifest_or_file_stops_immediately(self):
        from urllib.error import HTTPError

        with tempfile.TemporaryDirectory() as td, patch("time.sleep"):
            root = Path(td)
            release, digest = _build_reep_release_dir(
                root / "release", entities=[("T", "team", "Test", None, None)],
                bridges=[("T", "opta", "team", "opta11111111111111111111", "team")],
            )
            for missing, expected in (("release.json", 1), ("redirects.parquet", 2), (None, 6)):
                requests = []

                def fetch(url, timeout):
                    name = url.rsplit("/", 1)[-1]
                    requests.append(name)
                    if name == missing:
                        raise HTTPError(url, 404, "archived", {}, None)
                    if missing is None and len(requests) == 1:
                        raise HTTPError(url, 504, "timeout", {}, None)
                    return io.BytesIO((release / name).read_bytes())

                with self.subTest(missing=missing):
                    scratch = root / str(expected)
                    options = dict(scratch_dir=scratch, expected_release_sha256=digest, fetcher=fetch, min_free_bytes=1)
                    if missing:
                        with self.assertRaisesRegex(reep.ReepError, "404"):
                            reep.verify_and_prepare_reep_dir(**options)
                    else:
                        self.assertTrue(reep.verify_and_prepare_reep_dir(**options).verified_pin)
                    self.assertEqual(len(requests), expected)
                    self.assertEqual(list(scratch.rglob("*.part")), [])


@unittest.skipUnless(DSN, "needs a disposable local PostgreSQL 18 database")
class NightlyRecovery(unittest.TestCase):
    def setUp(self):
        if not is_disposable_local_dsn(DSN, exact=("vega_v2_pannadata_e2e",), prefixes=("vega_v2_reep_",)):
            raise RuntimeError("local disposable database required")
        self.db = fresh(DSN)
        self.addCleanup(self.db.close)
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.assets = []
        for tag, names in (("opta-latest", catalog.OPTA_CORE_ASSETS), ("fbref-latest", catalog.FBREF_ASSETS),
                           ("understat-latest", catalog.UNDERSTAT_ASSETS)):
            for name in names:
                asset = _asset_entry(tag, _write_parquet(self.root, name, {"test": [1]}))
                self.assets.append(asset)
                sync._set_state(self.db, asset, "ok", checkpoint=f"complete:reep={reep.REEP_RELEASE_STAMP}")

    def snapshot(self, *, no_opta=False, omit_opta=None):
        rows = [("P", "player", "person", "transfermarkt", "spieler"),
                ("T", "team", "team", "transfermarkt", "verein"),
                ("M", "match", "match", "understat", "match")]
        return _build_reep_release_dir(
            self.root / "release",
            entities=[(rid, et, rid, None, None) for rid, et, *_ in rows],
            bridges=[(rid, prov, namespace, str(i + 100), et)
                     for i, (rid, et, _, prov, namespace) in enumerate(rows)]
            + [(rid, "opta", ns, "opta" + rid.lower() + "1" * 20, et)
               for rid, et, ns, *_ in rows if not no_opta and et != omit_opta],
        )

    def invoke(self, *args):
        buf = io.StringIO()
        with patch.object(sync, "discover_github_assets", return_value=self.assets), \
                redirect_stdout(buf), redirect_stderr(io.StringIO()):
            rc = cli.main(["--mode", "sync", "--with-reep", "--database-url", DSN,
                           "--scratch", str(self.root / "scratch"), "--reep-dir", str(self.root / "release"), *args])
        self.events = [json.loads(line) for line in buf.getvalue().splitlines() if line.startswith("{")]
        return rc, [r for r in self.events if r.get("event") == "scheduled_sync_complete"]

    def test_isolated_outage_and_asset_failure(self):
        self.assertEqual(self.invoke(), (1, []))  # strict operator contract
        rc, events = self.invoke(FLAG)
        self.assertEqual((rc, len(events)), (0, 1))
        self.assertEqual((events[0]["status"], events[0]["reep_status"], events[0]["errors"]),
                         ("degraded", "degraded", 0))
        self.assertEqual((events[0]["identity_source"], events[0]["identity_status"]), ("reep", "degraded"))
        self.assets[0]["sha256"] = "0" * 64
        rc, events = self.invoke(FLAG)
        self.assertEqual(rc, 1)
        self.assertFalse(any(e["errors"] == 0 for e in events))

    def test_unavailable_cached_player_file_blocks_lineup_completion(self):
        from datetime import date
        from test_panna_incremental_sync_e2e import _build_catalog

        sample = _build_catalog(
            self.root / "sample", include_missing_data=True, updated_attendance=46000, v2_values=False,
            dates_by_match={k: date(2025, 11, 25) for k in ("m_hist_loaded", "m_hist_missing", "m_hist_updated", "m_recent")},
            updated_at="2025-11-26T00:00:00Z",
        )
        lineup = next(a for a in sample if a["name"] == "opta_lineups.parquet")
        self.assets = [lineup if a["name"] == lineup["name"] else a for a in self.assets]
        players = next(a for a in self.assets if a["name"] == "opta_players.parquet")
        players["path"] = str(self.root / "missing.parquet")  # Checkpoint is still current.
        self.assertEqual(self.invoke(FLAG), (1, []))
        self.assertEqual(self.db.execute(
            "SELECT status FROM ops.panna_sync_state WHERE asset_name='opta_lineups.parquet'"
        ).fetchone(), ("error",))

    def test_no_false_completion_from_incomplete_or_manual_runs(self):
        for args in (["--only", "opta-latest"], ["--dry-run"], ["--force"], ["--no-reverse-tm"]):
            self.assertEqual(self.invoke(FLAG, *args), (1, []))
        self.db.execute("SELECT pg_advisory_lock(hashtextextended('vega_v2_panna_sync', 0))")
        self.assertEqual(self.invoke(FLAG)[1], [])
        self.db.execute("SELECT pg_advisory_unlock_all()")
        for tag in ("opta-latest", "fbref-latest", "understat-latest"):
            asset = next(a for a in self.assets if a["release_tag"] == tag)
            self.assets.remove(asset)
            self.assertEqual(self.invoke(FLAG), (1, []))
            self.assets.append(asset)

    def test_incomplete_external_catalog_deferred_by_release_and_resumed(self):
        # Change one real file per release. Each successful loader should advance just its own checkpoint.
        changed = {"opta_players.parquet": "player_id", "metadata.parquet": "fbref_id",
                   "understat_metadata.parquet": "understat_id"}
        for asset in self.assets:
            if asset["name"] in changed:
                path = _write_parquet(self.root, asset["name"], {changed[asset["name"]]: ["new-id"]})
                asset.update(_asset_entry(asset["release_tag"], path))
        complete = self.assets

        def loaded():
            return {name for name, in self.db.execute(
                "SELECT asset_name FROM ops.panna_sync_state WHERE status='ok' AND rows_processed=1"
            )}

        for missing, expected in (
            ({"opta_fixtures.parquet"}, set()),
            ({"passing.parquet", "understat_roster.parquet"}, {"opta_players.parquet"}),
            ({"passing.parquet"}, {"opta_players.parquet", "understat_metadata.parquet"}),
        ):
            self.assets = [a for a in complete if a["name"] not in missing]
            self.assertEqual(self.invoke(FLAG), (1, []))
            self.assertEqual(loaded(), expected, missing)
            summary = self.events[-1]
            self.assertEqual((summary["status"], summary["errors"]), ("partial", len(missing)))

        self.assets = complete
        rc, markers = self.invoke(FLAG)
        self.assertEqual((rc, len(markers)), (0, 1))
        self.assertEqual(loaded(), set(changed))
        self.assertEqual([r["asset"] for r in self.events if r.get("event") == "asset_done"], ["metadata.parquet"])

    def test_scheduled_recovery_from_legacy_outage(self):
        path, digest = self.snapshot()
        for asset in self.assets:
            if asset["name"] in ("opta_fixtures.parquet", "metadata.parquet", "opta_events.parquet"):
                sync._set_state(self.db, asset, "ok", checkpoint="complete")
        files = reep.verify_and_prepare_reep_dir(reep_dir=path, expected_release_sha256=digest)
        with patch.object(sync, "verify_and_prepare_reep_dir", return_value=files), \
                patch.object(sync, "load_fixtures", return_value=(1, 0, {})) as fixtures, \
                patch.object(sync, "load_fbref_asset", return_value=(1, 0)) as fbref, \
                patch.object(sync, "load_events", side_effect=AssertionError("unexpected event replay")):
            for _ in range(2):
                rc, events = self.invoke(FLAG)
                self.assertEqual(rc, 0)
                self.assertEqual([e["reep_status"] for e in events], ["ok"])
            self.assertEqual((fixtures.call_count, fbref.call_count), (1, 1))

    def test_zero_opta_rejected_before_attribution(self):
        path, digest = self.snapshot(no_opta=True)
        result = sync.run_sync(self.db, assets=self.assets, reep_dir=path, reep_expected_sha256=digest)
        self.assertEqual(result["status"], "degraded")
        self.assertIn("opta", result["reep_error"].lower())
        self.assertIsNone(self.db.execute("SELECT 1 FROM core.source_revisions WHERE source='reep'").fetchone())

    def test_recovery_requires_all_three_scopes_and_reverse_stage(self):
        for omitted, fail_reverse, expected in [("team", False, "degraded"), ("player", False, "degraded"),
                                               ("match", False, "degraded"), (None, True, "degraded"),
                                               (None, False, "ok")]:
            path, digest = self.snapshot(omit_opta=omitted)
            files = reep.verify_and_prepare_reep_dir(reep_dir=path, expected_release_sha256=digest)
            with patch.object(sync, "verify_and_prepare_reep_dir", return_value=files), \
                    patch.object(sync, "stage_reverse_transfermarkt_reads",
                                 side_effect=RuntimeError("test reverse failure") if fail_reverse else None,
                                 return_value={}):
                rc, events = self.invoke(FLAG)
            self.assertEqual(rc, 0)
            self.assertEqual([e["reep_status"] for e in events], [expected])

    def test_operator_bridge_requires_player_and_team_links_only(self):
        for omitted in ("player", "team", "match"):
            path, digest = self.snapshot(omit_opta=omitted)
            files = reep.verify_and_prepare_reep_dir(reep_dir=path, expected_release_sha256=digest)
            output = io.StringIO()
            with patch.object(cli, "verify_and_prepare_reep_dir", return_value=files), \
                    redirect_stdout(output), redirect_stderr(io.StringIO()):
                rc = cli.main(["--mode", "reep-bridge", "--database-url", DSN, "--reep-dir", str(path)])
            result = json.loads(output.getvalue())
            attributed = self.db.execute("SELECT 1 FROM core.source_revisions WHERE source='reep'").fetchone()
            if omitted == "match":
                self.assertEqual((rc, result["status"]), (0, "ok"), result)
                self.assertIsNotNone(attributed)
            else:
                self.assertEqual((rc, result["status"]), (1, "degraded"), result)
                self.assertIn(f"missing_opta_coverage:{omitted}", result["error"])
                self.assertIsNone(attributed)

    def test_deferred_reconciliation_sees_settled_history_without_rewriting_facts(self):
        from datetime import date, timedelta
        from test_panna_incremental_sync_e2e import _build_catalog
        from vega.panna import ingest

        self.db.execute("INSERT INTO core.countries(code) VALUES ('FRA') ON CONFLICT DO NOTHING")
        historical = {k: date.today() - timedelta(days=200 + i) for i, k in enumerate(
            ("m_hist_loaded", "m_hist_missing", "m_hist_updated", "m_recent"))}
        sample = _build_catalog(self.root / "sample", include_missing_data=True, updated_attendance=46000,
                                v2_values=False, dates_by_match=historical, updated_at="2025-11-26T00:00:00Z")
        assets = {a["name"]: a for a in self.assets}
        assets.update({a["name"]: a for a in sample})

        def run(path, digest):
            return sync.run_sync(self.db, assets=list(assets.values()), scheduled=True, recent_days=60,
                                 reep_dir=path, reep_expected_sha256=digest, reep_reverse_tm=True)

        def versions():
            return [self.db.execute(f"SELECT match_id,xmin::text FROM core.{tbl} ORDER BY 1,2").fetchall()
                    for tbl in ("opta_lineup_details", "player_match_stats")]

        self.assertEqual(run(self.root / "missing", "0" * 64)["status"], "degraded")
        self.db.execute("UPDATE core.matches SET updated_at = now() - interval '1 day'")
        before = versions()
        self.assertEqual([len(rows) for rows in before], [4, 4])
        path, digest = self.snapshot()
        with patch.object(ingest, "_reconcile_players_two_pass", wraps=ingest._reconcile_players_two_pass) as reconcile:
            self.assertEqual(run(path, digest)["status"], "ok")
            self.assertEqual([set(call.args[2]) for call in reconcile.call_args_list], [set(historical)] * 2)
            self.assertEqual(versions(), before)
            self.assertEqual(run(path, digest)["assets_processed"], 0)
            self.assertEqual(reconcile.call_count, 2)

    def test_deferred_replay_exactly_once(self):
        missing = self.root / "not-found"
        fx = _asset_entry("opta-latest", _write_parquet(self.root, "opta_lineups.parquet", {"stub": [42]}))
        other = _asset_entry("opta-latest", _write_parquet(self.root, "opta_events.parquet", {"stub": [42]}))
        def run(path, digest):
            return sync.run_sync(self.db, assets=[fx, other], reep_dir=path, reep_expected_sha256=digest)
        with patch.object(sync, "load_lineups", return_value=(1, 1)) as lineups, \
                patch.object(sync, "load_events", return_value=(1, 1)) as events:
            self.assertEqual(run(missing, "0" * 64)["assets_processed"], 2)
            self.assertEqual(run(missing, "0" * 64)["assets_processed"], 0)
            path, digest = self.snapshot()
            self.assertEqual(run(path, digest)["assets_processed"], 1)
            self.assertEqual(run(path, digest)["assets_processed"], 0)
            self.assertEqual((lineups.call_count, events.call_count), (2, 1))
            self.assertIsNotNone(lineups.call_args.kwargs["reep_index"])
