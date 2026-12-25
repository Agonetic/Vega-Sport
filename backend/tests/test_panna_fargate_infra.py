"""Infrastructure and sync-resilience tests for native ECS Fargate PannaData sync & 24h schedule (PN-27..PN-30).

Written BEFORE changing infra/aws/worker.yaml, backend/Dockerfile, and backend/requirements.txt.
"""

import hashlib
import io
from pathlib import Path
import re
import tempfile
import unittest
from unittest.mock import patch

from vega.panna import sync as panna_sync

ROOT = Path(__file__).resolve().parents[2]
WORKER_YAML = ROOT / "infra/aws/worker.yaml"
DOCKERFILE = ROOT / "backend/Dockerfile"
REQUIREMENTS = ROOT / "backend/requirements.txt"


class _FakeHTTPResponse(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False


def _block(text: str, name: str) -> str:
    m = re.search(rf"\n  {name}:\n((?:    [^\n]*\n|\n)+)", text)
    assert m, f"Resource {name} missing"
    return m.group(1)


class PannaFargateInfraTest(unittest.TestCase):
    def test_PN27_PN28_fargate_task_uses_ephemeral_storage_and_vega_collect(self):
        text = WORKER_YAML.read_text()
        task = _block(text, "PannaSyncTask")
        self.assertIn("Family: vega-v2-panna-sync", task)
        self.assertIn("RequiresCompatibilities: [FARGATE]", task)
        self.assertIn("EphemeralStorage:", task)
        self.assertIn("EntryPoint: [python, -m, vega.panna]", task)
        # A stale task default or inherited Reep environment can silently
        # revert the schedule or prevent the native heartbeat from running.
        self.assertIn("Command: [--mode, sync, --native-identity, --report-identity-separately, --scratch, /tmp/panna-scratch]", task)
        self.assertNotIn("--with-reep", task)
        self.assertNotIn("VEGA_REEP_", task)
        self.assertNotIn("--replay-squads", task)
        self.assertIn("V2_DATABASE_URL", task)
        self.assertIn("CollectUrlParameter", task)
        self.assertNotIn("S3", task)

    def test_PN29_daily_eventbridge_schedule_is_parameterized_and_scoped(self):
        text = WORKER_YAML.read_text()
        self.assertIn("PannaScheduleState:", text)
        self.assertIn("AllowedValues: [DISABLED, ENABLED]", text)
        self.assertIn("Default: DISABLED", text)
        rule = _block(text, "PannaDailySchedule")
        self.assertIn("Type: AWS::Events::Rule", rule)
        self.assertIn("Name: vega-v2-panna-daily", rule)
        self.assertIn("ScheduleExpression: cron(0 22 * * ? *)", rule)
        self.assertIn("State: !Ref PannaScheduleState", rule)
        self.assertIn("TaskDefinitionArn: !Ref PannaSyncTask", rule)
        self.assertIn("LaunchType: FARGATE", rule)
        self.assertNotIn("FARGATE_SPOT", rule)
        role = _block(text, "PannaScheduleRole")
        self.assertIn("ecs:RunTask", role)
        self.assertIn("iam:PassRole", role)
        self.assertIn("events.amazonaws.com", role)

    def test_PN30_worker_image_includes_pyarrow_for_ephemeral_parquet_streaming(self):
        reqs = REQUIREMENTS.read_text()
        self.assertIn("pyarrow", reqs)
        dockerfile = DOCKERFILE.read_text()
        self.assertIn("COPY backend/vega vega", dockerfile)


class PannaSyncMetadataRetryTest(unittest.TestCase):
    def _remote_asset(self, payload: bytes, *, updated_at: str = "2026-12-07T16:00:00Z", sha256: str | None = None, size: int | None = None) -> dict:
        digest = sha256 if sha256 is not None else f"sha256:{hashlib.sha256(payload).hexdigest()}"
        return {
            "release_tag": "opta-latest",
            "name": "opta_xmetrics_bymatch.parquet",
            "url": "https://example.test/opta_xmetrics_bymatch.parquet",
            "size": len(payload) if size is None else size,
            "sha256": digest,
            "updated_at": updated_at,
        }

    def test_retries_once_when_upstream_updates_size_mid_sync(self):
        old_payload = b"PAR1-old-version"
        new_payload = b"PAR1-new-upstream-version-longer"
        stale_asset = self._remote_asset(old_payload, updated_at="2026-12-06T16:00:00Z")
        fresh_asset = self._remote_asset(new_payload, updated_at="2026-12-06T18:30:00Z")

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            with patch("urllib.request.urlopen", side_effect=[_FakeHTTPResponse(new_payload), _FakeHTTPResponse(new_payload)]) as mock_open, \
                 patch.object(panna_sync, "discover_github_assets", return_value=[fresh_asset]) as mock_disc:
                resolved, mat = panna_sync._materialize_with_metadata_retry(
                    stale_asset, sc, token="tok", allow_refresh=True,
                )
            self.assertEqual(mock_disc.call_count, 1)
            self.assertEqual(mock_disc.call_args.kwargs, {"token": "tok", "releases": ("opta-latest",)})
            self.assertEqual(mock_open.call_count, 2)
            self.assertEqual(resolved, fresh_asset)
            path, should_delete, actual_sha, actual_size = mat
            self.assertTrue(should_delete)
            self.assertTrue(path.is_file())
            self.assertEqual(actual_sha, hashlib.sha256(new_payload).hexdigest())
            self.assertEqual(actual_size, len(new_payload))
            self.assertEqual([p.name for p in sc.iterdir()], [path.name])

    def test_retries_once_when_upstream_updates_same_size_sha256_mid_sync(self):
        old_payload = b"PAR1-version-aaaa"
        new_payload = b"PAR1-version-bbbb"
        self.assertEqual(len(old_payload), len(new_payload))
        stale_asset = self._remote_asset(old_payload, updated_at="2026-12-06T16:00:00Z")
        fresh_asset = self._remote_asset(new_payload, updated_at="2026-12-06T18:30:00Z")

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            with patch("urllib.request.urlopen", side_effect=[_FakeHTTPResponse(new_payload), _FakeHTTPResponse(new_payload)]), \
                 patch.object(panna_sync, "discover_github_assets", return_value=[fresh_asset]) as mock_disc:
                resolved, mat = panna_sync._materialize_with_metadata_retry(
                    stale_asset, sc, allow_refresh=True,
                )
            self.assertEqual(mock_disc.call_count, 1)
            self.assertEqual(resolved, fresh_asset)
            self.assertEqual(mat[2], hashlib.sha256(new_payload).hexdigest())

    def test_fails_closed_without_retry_when_upstream_metadata_is_unchanged(self):
        expected_payload = b"PAR1-expected"
        corrupt_payload = b"PAR1-corrupt-transfer"
        asset = self._remote_asset(expected_payload)

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            with patch("urllib.request.urlopen", return_value=_FakeHTTPResponse(corrupt_payload)) as mock_open, \
                 patch.object(panna_sync, "discover_github_assets", return_value=[dict(asset)]) as mock_disc:
                with self.assertRaises(panna_sync.PannaIntegrityError) as ctx:
                    panna_sync._materialize_with_metadata_retry(asset, sc, allow_refresh=True)
            self.assertIn("SIZE_MISMATCH:", str(ctx.exception))
            self.assertEqual(mock_disc.call_count, 1)
            self.assertEqual(mock_open.call_count, 1)
            self.assertEqual(list(sc.iterdir()), [])

    def test_fails_closed_if_retry_download_still_mismatches(self):
        old_payload = b"PAR1-v1"
        fresh_payload = b"PAR1-v2-expected"
        wrong_payload = b"PAR1-v3-moving-target"
        stale_asset = self._remote_asset(old_payload, updated_at="2026-12-06T16:00:00Z")
        fresh_asset = self._remote_asset(fresh_payload, updated_at="2026-12-06T18:30:00Z")

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            with patch("urllib.request.urlopen", side_effect=[_FakeHTTPResponse(wrong_payload), _FakeHTTPResponse(wrong_payload)]) as mock_open, \
                 patch.object(panna_sync, "discover_github_assets", return_value=[fresh_asset]) as mock_disc:
                with self.assertRaises(panna_sync.PannaIntegrityError):
                    panna_sync._materialize_with_metadata_retry(stale_asset, sc, allow_refresh=True)
            self.assertEqual(mock_disc.call_count, 1)
            self.assertEqual(mock_open.call_count, 2)
            self.assertEqual(list(sc.iterdir()), [])

    def test_never_refreshes_on_malformed_sha_local_asset_or_refresh_disabled(self):
        payload = b"PAR1-payload"
        malformed = self._remote_asset(payload, sha256="sha256:not-hex")
        mismatched = self._remote_asset(payload, size=len(payload) + 5)

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            local_file = sc / "local.parquet"
            local_file.write_bytes(payload)
            local_asset = {
                "release_tag": "opta-latest",
                "name": "local.parquet",
                "path": str(local_file),
                "size": len(payload) + 5,
                "sha256": f"sha256:{hashlib.sha256(payload).hexdigest()}",
            }

            with patch("urllib.request.urlopen", return_value=_FakeHTTPResponse(payload)), \
                 patch.object(panna_sync, "discover_github_assets") as mock_disc:
                with self.assertRaises(panna_sync.PannaIntegrityError):
                    panna_sync._materialize_with_metadata_retry(malformed, sc, allow_refresh=True)
                with self.assertRaises(panna_sync.PannaIntegrityError):
                    panna_sync._materialize_with_metadata_retry(mismatched, sc, allow_refresh=False)
                with self.assertRaises(panna_sync.PannaIntegrityError):
                    panna_sync._materialize_with_metadata_retry(local_asset, sc, allow_refresh=False)
            mock_disc.assert_not_called()

    def test_preserves_original_integrity_error_when_github_refresh_fails(self):
        old_payload = b"PAR1-v1"
        new_payload = b"PAR1-v2-longer"
        stale_asset = self._remote_asset(old_payload)

        with tempfile.TemporaryDirectory() as td:
            sc = Path(td)
            with patch("urllib.request.urlopen", return_value=_FakeHTTPResponse(new_payload)), \
                 patch.object(panna_sync, "discover_github_assets", side_effect=OSError("github 502")):
                with self.assertRaises(panna_sync.PannaIntegrityError) as ctx:
                    panna_sync._materialize_with_metadata_retry(stale_asset, sc, allow_refresh=True)
            self.assertIn("SIZE_MISMATCH:", str(ctx.exception))
            self.assertEqual(list(sc.iterdir()), [])


class PannaDownloadRecoveryTest(unittest.TestCase):
    def test_silent_early_eof_restarts_transfer(self):
        from http.client import HTTPResponse

        class ShortBody:
            def makefile(self, mode):
                return io.BytesIO(b"HTTP/1.1 200 OK\r\nContent-Length: 8\r\n\r\nshort")

        response = HTTPResponse(ShortBody())
        response.begin()
        asset = PannaSyncMetadataRetryTest()._remote_asset(b"verified")
        with tempfile.TemporaryDirectory() as td, patch("time.sleep"), \
                patch("urllib.request.urlopen", side_effect=[response, _FakeHTTPResponse(b"verified")]) as fetch:
            path, _, _, size = panna_sync._materialize_ephemeral(asset, Path(td))
            self.assertEqual(fetch.call_count, 2)
            self.assertEqual((path.read_bytes(), size), (b"verified", 8))

    def test_interrupted_asset_then_504_then_verified_success(self):
        from http.client import IncompleteRead
        from urllib.error import HTTPError

        class Interrupted(_FakeHTTPResponse):
            def read(self, size):
                if self.tell():
                    raise IncompleteRead(b"truncated")
                return super().read(size)

        asset = PannaSyncMetadataRetryTest()._remote_asset(b"verified")
        sequence = [Interrupted(b"partial"), HTTPError(asset["url"], 504, "timeout", {}, None),
                    _FakeHTTPResponse(b"verified")]
        with tempfile.TemporaryDirectory() as td, patch("time.sleep") as sleep, \
                patch("urllib.request.urlopen", side_effect=sequence) as fetch:
            _, (path, _, digest, size) = panna_sync._materialize_with_metadata_retry(asset, Path(td))
            self.assertEqual(fetch.call_count, 3)
            self.assertEqual(sleep.call_count, 2)
            self.assertEqual(list(Path(td).iterdir()), [path])
            self.assertEqual((path.read_bytes(), size, digest), (b"verified", 8, hashlib.sha256(b"verified").hexdigest()))

    def test_retry_limit_and_permanent_failures(self):
        from urllib.error import HTTPError, URLError
        import ssl

        asset = PannaSyncMetadataRetryTest()._remote_asset(b"verified")
        for failure, attempts in [(TimeoutError(), 3), (HTTPError(asset["url"], 503, "busy", {}, None), 3),
                                  (HTTPError(asset["url"], 404, "gone", {}, None), 1),
                                  (URLError(ssl.SSLCertVerificationError()), 1), (OSError("disk full"), 1)]:
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as td, patch("time.sleep"), \
                    patch("urllib.request.urlopen", side_effect=failure) as fetch:
                with self.assertRaises(type(failure)):
                    panna_sync._materialize_with_metadata_retry(asset, Path(td))
                self.assertEqual(fetch.call_count, attempts)
                self.assertEqual(list(Path(td).iterdir()), [])

    def test_catalog_retry_is_per_tag(self):
        from vega.panna.catalog import discover_github_assets
        from urllib.error import HTTPError

        with patch("time.sleep"), patch("urllib.request.urlopen", side_effect=[
            _FakeHTTPResponse(b'{"assets":[]}'), HTTPError("https://example.test", 502, "busy", {}, None),
            _FakeHTTPResponse(b'{"assets":[{"name":"summary.parquet"}]}'),
        ]) as fetch:
            result = discover_github_assets(releases=("opta-latest", "fbref-latest"))
            self.assertEqual([x["name"] for x in result], ["summary.parquet"])
            self.assertEqual(fetch.call_count, 3)


class DatedBackfill(unittest.TestCase):
    """The manual projection command must be narrow, resumable and silent to nightly alarms.

    Never open the collector or fall through to a full sync. Invalid periods,
    accidental identity flags, missing calculator credentials or excessive batch
    sizes stop before connecting. A resumable partial result is not completion.
    """

    args = ["--mode", "dated-player-backfill", "--season", "2026",
            "--since", "2026-08-01", "--through", "2026-12-21"]

    def test_refuse_unscoped_or_mixed_runs_before_connect(self):
        import os
        from contextlib import redirect_stderr
        from vega.panna import __main__ as cli
        with patch.object(cli.psycopg, "connect") as connect, redirect_stderr(io.StringIO()), \
                patch.dict(os.environ, {"V2_CALC_DATABASE_URL":"calc", "V2_DATABASE_URL":"collector"}):
            for bad in (self.args[:2], self.args[:-2], self.args[:-1]+["2025-01-01"],
                        self.args+["--max-batches","0"], self.args+["--batch-size","129"],
                        self.args+["--report-identity-separately"], self.args+["--with-reep"],
                        self.args+["--force"], self.args+["--dry-run"]):
                with self.subTest(bad=bad):
                    self.assertNotEqual(cli.main(bad), 0)
            with patch.dict(os.environ, {"V2_CALC_DATABASE_URL":""}):
                self.assertNotEqual(cli.main(self.args), 0)
            connect.assert_not_called()

    def test_resumable_backfill_uses_only_calculator_and_never_heartbeats(self):
        import json
        import os
        import sys
        from contextlib import redirect_stdout
        from datetime import date
        from unittest.mock import Mock
        from vega.panna import __main__ as cli

        module = Mock()
        out = io.StringIO()
        with patch.object(cli.psycopg, "connect") as connect, redirect_stdout(out), \
                patch.dict(os.environ, {"V2_CALC_DATABASE_URL":"calc", "V2_DATABASE_URL":"collector"}), \
                patch.dict(sys.modules, {"vega.dated_players":module}):
            module.backfill.return_value = {"status":"more", "remaining":9, "refreshed":3}
            self.assertEqual(cli.main(self.args+["--batch-size","16","--max-batches","2"]), 0)
            module.backfill.assert_called_once_with(connect.return_value.__enter__.return_value,
                season=2026, since=date(2026,8,1), through=date(2026,12,21), batch_size=16, max_batches=2)
            self.assertEqual(connect.call_args.args[0], "calc")
            self.assertTrue(connect.call_args.kwargs["autocommit"])
            report = json.loads(out.getvalue())
            self.assertEqual((report["event"],report["complete"],report["remaining"]),
                             ("dated_player_backfill", False, 9))
            self.assertNotIn("scheduled_sync_complete", out.getvalue())


if __name__ == "__main__":
    unittest.main()
