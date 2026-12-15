"""Exclusive, independently verifiable external storage for prospective evidence."""

from __future__ import annotations

import base64
from contextlib import closing
from datetime import date, datetime, timezone
import hashlib
import hmac
import json
import os
from pathlib import Path
import tempfile
from typing import Protocol
from urllib.parse import quote

from .ml_registry import canonical_manifest_bytes, parse_sha256


class ArchiveIntegrityError(RuntimeError):
    """An object was modified, conflicts with its key, or lacks a trusted signature."""


class ArchiveConflictError(ArchiveIntegrityError):
    """A different object already won the exclusive write."""


class ExternalReceiptArchive(Protocol):
    """Implement put as atomic create-if-absent, accepting identical content only.

    A remote backend can use an independent signing service. The storage and
    signing credentials must be isolated from the PostgreSQL mirror login.
    """

    def put(self, key: str, data: bytes) -> None: ...
    def read(self, key: str) -> bytes:
        """Return the exact bytes or raise FileNotFoundError for an absent object."""
        ...
    def uri(self, key: str) -> str: ...
    def sign(self, record: bytes) -> tuple[str, bytes]: ...
    def verify(self, key_id: str, record: bytes, signature: bytes) -> None: ...


def _sync_directory(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _key_parts(key: str) -> list[str]:
    parts = key.split("/")
    if any(p in ("", ".", "..") or "\\" in p or not p.isprintable() for p in parts):
        raise ValueError("Invalid archive key")
    return parts


class _HmacSigner:
    def __init__(self, *, key_id: str, secret: bytes):
        if not key_id.strip() or not isinstance(secret, bytes) or len(secret) != 32:
            raise ValueError("A key ID and a 32-byte receipt signing key are required")
        self.key_id = key_id
        self._secret = secret

    def sign(self, record: bytes) -> tuple[str, bytes]:
        return self.key_id, hmac.digest(self._secret, record, "sha256")

    def verify(self, key_id: str, record: bytes, signature: bytes) -> None:
        if key_id != self.key_id or not hmac.compare_digest(self.sign(record)[1], signature):
            raise ArchiveIntegrityError("Invalid forecast receipt signature")


class LocalObjects:
    """Single trusted local directory. Atomic links give readers complete files.

    Keep the signing key outside the archive. Filesystem durability by itself
    cannot enforce retention against the host administrator.
    """

    def __init__(self, root: Path | str):
        self.root = Path(root).resolve()
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        _sync_directory(self.root.parent)

    def _path(self, key: str, *, create=False) -> Path:
        path = self.root
        parts = _key_parts(key)
        for part in parts[:-1]:
            path /= part
            if path.is_symlink():
                raise ArchiveIntegrityError(f"Symlink in archive key {key}")
            if create:
                path.mkdir(mode=0o700, exist_ok=True)
                _sync_directory(path.parent)
        path /= parts[-1]
        if path.is_symlink():
            raise ArchiveIntegrityError(f"Symlink in archive key {key}")
        return path

    def uri(self, key: str) -> str:
        return self._path(key).as_uri()

    def read(self, key: str) -> bytes:
        return self._path(key).read_bytes()

    def put(self, key: str, data: bytes) -> None:
        path = self._path(key, create=True)
        # mkstemp uses O_CREAT | O_EXCL. Never expose a partial file and never
        # rename over a winner, even if another publisher races us.
        fd, name = tempfile.mkstemp(dir=path.parent, prefix=".pending-")
        try:
            with os.fdopen(fd, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            expected = hashlib.sha256(data).digest()
            if hashlib.sha256(Path(name).read_bytes()).digest() != expected:
                raise ArchiveIntegrityError(f"Staged object failed verification for {key}")
            try:
                os.link(name, path)
            except FileExistsError:
                pass
            if hashlib.sha256(self.read(key)).digest() != expected:
                raise ArchiveConflictError(f"Conflicting or damaged archive object {key}")
        finally:
            os.unlink(name)
            _sync_directory(path.parent)


class LocalReceiptArchive(LocalObjects, _HmacSigner):
    def __init__(self, root, *, key_id, secret):
        LocalObjects.__init__(self, root)
        _HmacSigner.__init__(self, key_id=key_id, secret=secret)


def _checksum(data: bytes) -> str:
    return base64.b64encode(hashlib.sha256(data).digest()).decode("ascii")


class S3Objects:
    """Single-part conditional writes to an Object Lock bucket. Never use ETags as digests.

    Normally the bucket supplies retention. Explicit retention needs a separate
    PutObjectRetention permission, which the runtime roles do not hold.
    """

    def __init__(self, bucket: str, *, client=None,
                 object_lock_mode: str | None = None, retain_until: datetime | None = None):
        if not bucket.strip() or "/" in bucket:
            raise ValueError("Expected an S3 bucket name")
        self.bucket = bucket
        self._lock = {}
        if object_lock_mode is not None or retain_until is not None:
            if (object_lock_mode not in ("COMPLIANCE", "GOVERNANCE")
                    or not isinstance(retain_until, datetime) or retain_until.utcoffset() is None
                    or retain_until <= datetime.now(timezone.utc)):
                raise ValueError("Expected an Object Lock mode and a future timezone-aware retention date")
            self._lock = dict(ObjectLockMode=object_lock_mode, ObjectLockRetainUntilDate=retain_until)
        if client is None:
            import boto3
            from botocore.config import Config
            client = boto3.client("s3", config=Config(connect_timeout=3, read_timeout=10,
                                                      retries={"total_max_attempts": 2}))
        self.client = client

    def uri(self, key: str) -> str:
        _key_parts(key)
        return f"s3://{self.bucket}/{quote(key)}"

    def read(self, key: str) -> bytes:
        from botocore.exceptions import ClientError, FlexibleChecksumError

        _key_parts(key)
        try:
            result = self.client.get_object(Bucket=self.bucket, Key=key, ChecksumMode="ENABLED")
            with closing(result["Body"]) as body:
                data = body.read()
        except ClientError as exc:
            # Only definite absence authorizes a first publication.
            code = exc.response["Error"]["Code"]
            if code in ("NoSuchKey", "NotFound", "404"):
                raise FileNotFoundError(self.uri(key)) from exc
            # A prefix-restricted ListBucket grant may not apply to GetObject's
            # missing-key check. Require an explicit, successful empty listing.
            if code == "AccessDenied" and key.startswith(("receipts/", "matchnet/staging/", "exports/")):
                page = self.client.list_objects_v2(Bucket=self.bucket, Prefix=key, MaxKeys=1)
                if page.get("KeyCount") == 0 and page.get("IsTruncated") is False:
                    raise FileNotFoundError(self.uri(key)) from exc
            raise
        except FlexibleChecksumError as exc:
            raise ArchiveIntegrityError(f"S3 transport checksum mismatch for {key}") from exc
        if result.get("ChecksumSHA256") != _checksum(data) or result.get("ContentLength", len(data)) != len(data):
            raise ArchiveIntegrityError(f"Missing or invalid S3 checksum for {key}")
        return data

    def put(self, key: str, data: bytes) -> None:
        from botocore.exceptions import ClientError

        _key_parts(key)
        checksum = _checksum(data)
        try:
            self.client.put_object(Bucket=self.bucket, Key=key, Body=data, IfNoneMatch="*",
                                   ChecksumAlgorithm="SHA256", ChecksumSHA256=checksum, **self._lock)
        except ClientError as exc:
            if (exc.response["Error"]["Code"] not in ("PreconditionFailed", "412")
                    and exc.response.get("ResponseMetadata", {}).get("HTTPStatusCode") != 412):
                raise
        # A 412 after an uncertain write has the same proof obligation as success.
        if self.read(key) != data:
            raise ArchiveConflictError(f"Conflicting S3 object {key}")


class S3ReceiptArchive(S3Objects, _HmacSigner):
    def __init__(self, bucket, *, key_id, secret, **options):
        S3Objects.__init__(self, bucket, **options)
        _HmacSigner.__init__(self, key_id=key_id, secret=secret)


def put_verified(archive: ExternalReceiptArchive, key: str, data: bytes) -> bytes:
    digest = hashlib.sha256(data).digest()
    archive.put(key, data)
    if hashlib.sha256(archive.read(key)).digest() != digest:
        raise ArchiveIntegrityError(f"Archive read-back failed for {key}")
    return digest


def archive_input(archive: ExternalReceiptArchive, inputs: dict) -> tuple[bytes, str]:
    data = canonical_manifest_bytes(inputs)
    key = f"inputs/{hashlib.sha256(data).hexdigest()}.json"
    return put_verified(archive, key, data), archive.uri(key)


def write_staging(archive, key, payload):
    """Bind the object path into the MAC, separate from SQL admission receipts."""
    key_id, sig = archive.sign(key.encode("ascii") + b"\n" + canonical_manifest_bytes(payload))
    data = canonical_manifest_bytes(dict(payload=payload, key_id=key_id, signature=sig.hex()))
    return put_verified(archive, key, data)


def read_staging(archive, key):
    raw = archive.read(key)
    try:
        envelope = json.loads(raw)
        if (set(envelope) != {"payload", "key_id", "signature"}
                or canonical_manifest_bytes(envelope) != raw or not isinstance(envelope["payload"], dict)):
            raise ArchiveIntegrityError("Invalid staging envelope")
        payload = envelope["payload"]
        archive.verify(envelope["key_id"], key.encode("ascii") + b"\n" + canonical_manifest_bytes(payload),
                       _signature(envelope["signature"]))
        return payload
    except (ValueError, KeyError, TypeError) as exc:
        raise ArchiveIntegrityError("Invalid staging object") from exc


def archive_release_artifact(archive: ExternalReceiptArchive, manifest_sha256: str | bytes,
                             artifact_name: str, data: bytes, *, expected_sha256: str | bytes) -> tuple[bytes, str]:
    manifest = parse_sha256(manifest_sha256)
    expected = parse_sha256(expected_sha256)
    if hashlib.sha256(data).digest() != expected or (artifact_name == "release.json" and expected != manifest):
        raise ArchiveIntegrityError(f"Release artifact checksum mismatch for {artifact_name}")
    key = f"releases/{manifest.hex()}/{artifact_name}"
    return put_verified(archive, key, data), archive.uri(key)


def receipt_key(record: dict) -> str:
    horizon = record["horizon"]
    if record["opportunity_kind"] != "primary":
        horizon += "-" + record["opportunity_kind"]
    system = record["candidate"]["system_id"]
    parts = [record["experiment_id"], record["fixture"], horizon]
    if "replacement_id" in record:
        if record["replacement_id"] != str(record["candidate"]["opportunity_id"]):
            raise ValueError("Invalid replacement receipt binding")
        parts.append(record["replacement_id"])
    parts.append(system)
    if any("/" in s or "\\" in s or s in ("", ".", "..") for s in parts):
        raise ValueError("Invalid forecast receipt path component")
    return "receipts/" + "/".join(parts) + ".json"


def lookup_receipt_key(archive, record):
    """Reuse a pre-upgrade key only for its authenticated original opportunity."""
    current = receipt_key(record)
    if "replacement_id" not in record:
        return current
    try:
        archive.read(current)
    except FileNotFoundError:
        legacy = receipt_key({k: v for k, v in record.items() if k != "replacement_id"})
        try:
            old, _ = read_receipt(archive, legacy)
        except FileNotFoundError:
            return current
        if old["candidate"]["opportunity_id"] == record["replacement_id"]:
            return legacy
    return current


def write_receipt(archive: ExternalReceiptArchive, record: dict) -> dict:
    key = receipt_key(record)
    key_id, signature = archive.sign(canonical_manifest_bytes(record))
    wire = canonical_manifest_bytes(dict(key_id=key_id, record=record, signature=signature.hex()))
    digest = put_verified(archive, key, wire)
    return dict(receipt_key=key, receipt_sha256=digest, receipt_uri=archive.uri(key))


def native_receipt_key(digest: str) -> str:
    # #511 stores the research runner's exact file alongside the signed ledger receipt.
    return f"matchnet/receipts/{parse_sha256(digest).hex()}.json"


def _signature(value: str) -> bytes:
    signature = parse_sha256(value)
    if value != signature.hex():
        raise ArchiveIntegrityError("Noncanonical HMAC signature")
    return signature


def read_receipt(archive: ExternalReceiptArchive, key: str) -> tuple[dict, bytes]:
    raw = archive.read(key)
    try:
        envelope = json.loads(raw)
        record = envelope["record"]
        if (set(envelope) != {"record", "key_id", "signature"}
                or canonical_manifest_bytes(envelope) != raw or receipt_key(record) != key):
            raise ArchiveIntegrityError("Noncanonical or misplaced receipt")
        archive.verify(envelope["key_id"], canonical_manifest_bytes(record), _signature(envelope["signature"]))
        candidate = record["candidate"]
        digest = candidate["input_manifest_sha256"].removeprefix("\\x")
        source_digest = record["source_manifest_sha256"]
        inventory = archive.read(f"inputs/{source_digest}.json")
        if hashlib.sha256(inventory).hexdigest() != source_digest:
            raise ArchiveIntegrityError("Archived source inventory checksum mismatch")
        source = json.loads(inventory)
        if (source["forecast_input"]["content_sha256"] != digest
                or source["identity_map_sha256"] != record["identity_map_sha256"]
                or source["forecast_input"]["source_revision"] !=
                f"{candidate['opportunity_id']}/{candidate['release_id']}"):
            raise ArchiveIntegrityError("Archived source inventory binding mismatch")
        if hashlib.sha256(archive.read(f"inputs/{digest}.json")).hexdigest() != digest:
            raise ArchiveIntegrityError("Archived model input checksum mismatch")
        if "matchnet" in record:
            meta = record["matchnet"]
            native = archive.read(native_receipt_key(meta["receipt_sha256"]))
            coverage = archive.read(f"inputs/{meta['coverage_sha256']}.json")
            if (hashlib.sha256(native).hexdigest() != meta["file_sha256"]
                    or hashlib.sha256(coverage).hexdigest() != meta["coverage_sha256"]):
                raise ArchiveIntegrityError("Archived MatchNet receipt or calendar checksum mismatch")
    except (ValueError, KeyError, TypeError, AttributeError, FileNotFoundError) as exc:
        raise ArchiveIntegrityError(f"Invalid forecast receipt {key}") from exc
    return record, raw


def _daily_wire(key: str, payload: dict) -> bytes:
    if (set(payload) != {"date", "entries", "issue_count"} or not isinstance(payload["entries"], list)
            or type(payload["issue_count"]) is not int or len(payload["entries"]) != payload["issue_count"]
            or key != f"daily-digests/{payload['date']}.json"):
        raise ArchiveIntegrityError(f"Misplaced or incomplete daily digest {key}")
    # Domain separate daily attestations from the receipt MAC accepted by SQL 238.
    return key.encode("ascii") + b"\n" + canonical_manifest_bytes(payload)


def write_daily_digest(archive: ExternalReceiptArchive, payload: dict) -> dict:
    day = date.fromisoformat(payload["date"])
    key = f"daily-digests/{day.isoformat()}.json"
    key_id, signature = archive.sign(_daily_wire(key, payload))
    data = canonical_manifest_bytes(dict(payload, key_id=key_id, signature=signature.hex()))
    archive.put(key, data)
    return verify_daily_digest(archive, day, expected_sha256=hashlib.sha256(data).digest())


def verify_daily_digest(archive: ExternalReceiptArchive, for_date: date, *,
                        expected_sha256: bytes | str | None = None) -> dict:
    """Authenticate canonical bytes, the UTC day and entry count, optionally against an external pin."""
    key = f"daily-digests/{for_date.isoformat()}.json"
    raw = archive.read(key)
    digest = hashlib.sha256(raw).digest()
    if expected_sha256 is not None and digest != parse_sha256(expected_sha256):
        raise ArchiveIntegrityError(f"Daily digest SHA-256 mismatch for {key}")
    try:
        payload = json.loads(raw)
        if canonical_manifest_bytes(payload) != raw:
            raise ArchiveIntegrityError(f"Noncanonical daily digest {key}")
        key_id = payload.pop("key_id")
        signature = _signature(payload.pop("signature"))
        archive.verify(key_id, _daily_wire(key, payload), signature)
    except (ValueError, KeyError, TypeError, AttributeError) as exc:
        raise ArchiveIntegrityError(f"Invalid daily digest {key}") from exc
    return dict(payload, digest_sha256=digest.hex(), archive_uri=archive.uri(key))
