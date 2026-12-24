"""Refresh integration hazards.

A wrapped TLS timeout or broken response must retry only the failed download.
An interrupted file must start over, even when the closed connection reads as a
normal end of file. Neither persistent failures, invalid TLS,
bad assets nor a changed manifest may publish over the last good feed.
"""

import json
import ssl
import tempfile
import unittest
from collections import Counter
from hashlib import sha256
from http.client import IncompleteRead
from io import BytesIO
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError, URLError

from vega import sport_feed as feed

MANIFEST = "bus_manifest.json"
TARGET = feed.FILES[2]


class BrokenStream(BytesIO):
    def read(self, size):
        if self.tell():
            raise IncompleteRead(b"")
        return super().read(2)


class RefreshDownloads(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.current = self.root / "current.json"
        self.last = b'{"summary":{"generation":"previous"}}'
        self.current.write_bytes(self.last)
        self.calls = Counter()
        self.assets = {name: name.encode() for name in feed.FILES}
        self.manifest = {
            "tag": "opta-latest",
            "generation": "release",
            "produced_at_utc": "2026-12-01T10:00:00Z",
            "assets": [
                {"name": k, "bytes": len(v), "sha256": sha256(v).hexdigest()}
                for k, v in self.assets.items()
            ],
        }
        self.faults = {}
        self.open = self.enterContext(
            patch.object(feed, "urlopen", side_effect=self.download)
        )
        self.sleep = self.enterContext(patch("time.sleep"))
        self.prepare = self.enterContext(
            patch.object(feed, "prepare", side_effect=self.prepared)
        )

    def download(self, url, timeout):
        name = url.removeprefix(feed.URL)
        self.calls[name] += 1
        fault = self.faults.get((name, self.calls[name]))
        if isinstance(fault, Exception):
            raise fault
        if fault is not None:
            return fault
        return BytesIO(
            json.dumps(self.manifest).encode()
            if name == MANIFEST
            else self.assets[name]
        )

    def prepared(self, src, out, manifest, now):
        self.assertEqual(self.current.read_bytes(), self.last)
        self.assertEqual(manifest, self.manifest)
        for name, value in self.assets.items():
            self.assertEqual((src / name).read_bytes(), value)
        return {"summary": {"generation": manifest["generation"]}}

    def test_tls_handshake_and_partial_body(self):
        self.faults[TARGET, 1] = URLError(
            TimeoutError("The handshake operation timed out")
        )
        self.faults[TARGET, 2] = BrokenStream(b"bad")
        self.assertEqual(feed.refresh(self.root), {"generation": "release"})
        self.assertEqual(
            json.loads(self.current.read_text())["summary"]["generation"], "release"
        )
        self.assertEqual(
            self.calls, {**dict.fromkeys(feed.FILES, 1), MANIFEST: 2, TARGET: 3}
        )
        self.assertEqual(self.sleep.call_count, 2)
        self.prepare.assert_called_once()

    def test_snapshot_without_a_roster_is_rebuilt_once(self):
        feed.refresh(self.root)
        inventory = feed.pins(self.manifest, feed.datetime.now(feed.UTC), None)
        digest = feed.sha256(feed.encode([feed.VERSION, inventory])).hexdigest()
        summary = dict(digest=digest, generation="release")
        for state, builds in ((dict(summary=summary), 2), (dict(summary=summary, roster={}), 2)):
            self.last = json.dumps(state).encode()
            self.current.write_bytes(self.last)
            feed.refresh(self.root)
            self.assertEqual(self.prepare.call_count, builds)

    def test_connection_closed_early(self):
        self.faults[TARGET, 1] = BytesIO(TARGET.encode()[:3])
        feed.refresh(self.root)
        self.assertEqual(self.calls[TARGET], 2)
        self.assertEqual(self.sleep.call_count, 1)

    def test_manifest_retry_does_not_repeat_assets(self):
        self.faults[MANIFEST, 1] = HTTPError(feed.URL, 503, "busy", {}, None)
        self.faults[MANIFEST, 3] = ConnectionResetError()
        feed.refresh(self.root)
        self.assertEqual(self.calls, {**dict.fromkeys(feed.FILES, 1), MANIFEST: 4})
        self.assertEqual(self.sleep.call_count, 2)

    def test_persistent_timeout_keeps_current(self):
        for i in range(1, 4):
            self.faults[TARGET, i] = TimeoutError()
        with self.assertRaises(TimeoutError):
            feed.refresh(self.root)
        self.assertEqual(self.calls[TARGET], 3)
        self.assertEqual(self.sleep.call_count, 2)
        self.assertEqual(self.current.read_bytes(), self.last)
        self.prepare.assert_not_called()

    def test_fail_closed_without_retry(self):
        for fault, error in (
            (HTTPError(feed.URL, 403, "denied", {}, None), HTTPError),
            (URLError(ssl.SSLCertVerificationError("bad cert")), URLError),
            (BytesIO(b"X" * len(TARGET)), ValueError),
            (BytesIO(b"X" * (len(TARGET) + 1)), ValueError),
        ):
            with self.subTest(error=error):
                self.calls.clear()
                self.faults[TARGET, 1] = fault
                with self.assertRaises(error):
                    feed.refresh(self.root)
                self.assertEqual(self.calls[TARGET], 1)
                self.assertEqual(self.current.read_bytes(), self.last)
        self.sleep.assert_not_called()
        self.prepare.assert_not_called()

    def test_changed_release_after_recovery(self):
        self.faults[MANIFEST, 2] = TimeoutError()
        self.faults[MANIFEST, 3] = BytesIO(
            json.dumps(dict(self.manifest, generation="next")).encode()
        )
        with self.assertRaisesRegex(ValueError, "release changed"):
            feed.refresh(self.root)
        self.assertEqual(self.current.read_bytes(), self.last)
        self.prepare.assert_not_called()
