"""Shared service boundaries for the shadow CLI processes."""

import os

import psycopg

from . import ml_archive


def require_service(conn, service):
    """Refuse owner sessions, SET ROLE and accidental cross-service wiring."""
    if not conn.autocommit or conn.info.transaction_status:
        raise PermissionError("An idle, autocommit service connection is required")
    login = "vega_v2_ml_" + service
    group = "vega_ml_" + service
    row = conn.execute("""
        SELECT session_user, current_user, pg_has_role(current_user, %s, 'USAGE'),
               NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolreplication OR rolbypassrls)
               AND NOT EXISTS (SELECT FROM pg_auth_members m
                               WHERE m.member=r.oid AND m.roleid<>%s::regrole)
        FROM pg_roles r WHERE rolname=current_user
    """, (group, group)).fetchone()
    if row != (login, login, True, True):
        raise PermissionError(f"Expected isolated {login} session")


def connect(service):
    return psycopg.connect(os.environ[f"V2_ML_{service.upper()}_DATABASE_URL"], autocommit=True,
                           connect_timeout=5, options="-c timezone=UTC")


def archive(directory, *, evaluator=False):
    # The evaluator attestation key is independent of the SQL receipt key.
    prefix = "V2_ML_EVALUATOR" if evaluator else "V2_ML_RECEIPT"
    auth = dict(key_id=os.environ[prefix + "_KEY_ID"], secret=bytes.fromhex(os.environ[prefix + "_KEY_HEX"]))
    if directory:
        return ml_archive.LocalReceiptArchive(directory, **auth)
    return ml_archive.S3ReceiptArchive(os.environ["V2_ML_ARCHIVE_BUCKET"], **auth)


class SocketAdapter:
    """No numerical imports or local interpreter. Only the runner writes native records."""

    def __init__(self, address="/work/matchnet.sock", *, secret, timeout_seconds=190, evaluator_secret=None):
        from types import SimpleNamespace
        from . import ml_matchnet_bundle as bundle, ml_matchnet_wire as wire
        self.address, self.secret, self.evaluator_secret = address, secret, evaluator_secret
        self.timeout = float(timeout_seconds)
        if not 0 < self.timeout <= 240:
            raise ValueError("Invalid MatchNet timeout")
        health = self.healthcheck()
        files = health["files"]
        if (health["verified"] != bundle.MATCHNET_V51_MANIFEST_SHA256
                or files.get("programs/p02_vega_matchnet/v5_1/shadow.py") != wire.RUNNER_SHA256):
            raise ValueError("Wrong MatchNet release or protocol")
        self.bundle = SimpleNamespace(manifest_sha256_hex=health["verified"], file_hashes=files)

    def _call(self, op, arg):
        from .ml_matchnet_wire import exchange
        key = self.evaluator_secret if op == "settle" else self.secret
        if not key:
            raise PermissionError("Evaluator key required for native settlement")
        return exchange(self.address, key, op, arg, min(10, self.timeout) if op == "healthcheck" else self.timeout)

    def healthcheck(self):
        return self._call("healthcheck", None)

    def _ledger(self, ledger):
        from pathlib import Path
        root = Path(ledger).resolve()
        if any((root / p).is_symlink() for p in ("inputs", "records", "coverage")):
            raise ValueError("Unsafe ledger")
        return root

    def issue(self, issue_input, *, ledger, coverage, expected_coverage_sha256):
        from datetime import datetime, timezone
        from . import ml_matchnet_v51 as mn
        root = self._ledger(ledger)
        data = mn.validate_matchnet_issue_input(issue_input, coverage=coverage,
            expected_coverage_sha256=expected_coverage_sha256, issued_at=datetime.now(timezone.utc))
        digest = mn._HASH(data).hex()
        mn._save_proof(root, digest, data, coverage)
        started = datetime.now(timezone.utc)
        record = self._call("issue", data)
        receipt = mn._read_receipt(root, data["match_id"], data["horizon"], digest,
                                   self.bundle.manifest_sha256_hex, mn._HASH(record).hex())
        mn.require(mn.timestamp(receipt.record["issued"]) >= started, "Stale native publication")
        return receipt

    def require_idle(self):
        if self._call("idle", None) != {"idle": True}:
            raise ValueError("Native publication still pending")

    def features_sha256(self, ledger, input_sha256):
        import json
        from . import ml_registry
        digest = ml_registry.parse_sha256(input_sha256).hex()
        data = json.loads((self._ledger(ledger) / "inputs" / (digest+".json")).read_bytes())
        result = self._call("features", dict(digest=digest, data=data))
        if result["input_sha256"] != digest:
            raise ValueError("Mismatched feature input")
        return ml_registry.parse_sha256(result["features_sha256"])

    def replay(self, *, ledger, match_id, horizon, expected_receipt_sha256, expected_input_sha256):
        import json
        from . import ml_matchnet_v51 as mn, ml_grid, ml_ledger, ml_registry
        root = self._ledger(ledger)
        digest = ml_registry.parse_sha256(expected_input_sha256).hex()
        expected = ml_registry.parse_sha256(expected_receipt_sha256).hex()
        receipt = mn._read_receipt(root, match_id, horizon, digest, self.bundle.manifest_sha256_hex, expected)
        data = json.loads((root / "inputs" / (digest+".json")).read_bytes())
        result = self._call("replay", dict(receipt=json.loads(receipt.wire()), data=data))
        if (result.get("match_id") != match_id or type(result.get("max_abs")) not in (float, int)
                or result["max_abs"] != 0):
            raise ml_ledger.ReplayMismatchError("Inexact MatchNet replay")
        _, sha, n = ml_grid.encode_score_grid(receipt.record["grid"], expected_size=17)
        return dict(max_abs_diff=0., cells=n*n, grid_sha256=sha.hex(), input_sha256=digest, receipt_sha256=expected)

    def settle(self, *, ledger, schedule):
        from . import ml_matchnet_v51 as mn
        mn.validate_settlement(schedule)
        return self._call("settle", schedule)
