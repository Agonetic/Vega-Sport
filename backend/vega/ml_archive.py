"""Exclusive, independently verifiable external storage for prospective evidence."""

from __future__ import annotations

import hashlib
import hmac
import json
import os
from pathlib import Path
import tempfile
from typing import Protocol

from .ml_registry import canonical_manifest_bytes


class ArchiveIntegrityError(RuntimeError):
    """An object was modified, conflicts with its key, or lacks a trusted signature."""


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


class LocalReceiptArchive:
    """Single trusted local directory. Atomic links give readers complete files.

    Keep the signing key outside the archive. Filesystem durability by itself
    cannot enforce retention against the host administrator.
    """

    def __init__(self, root: Path | str, *, key_id: str, secret: bytes):
        if not key_id.strip() or len(secret) != 32:
            raise ValueError("A key ID and a 32-byte receipt signing key are required")
        self.root = Path(root).resolve()
        self.key_id = key_id
        self._secret = secret
        self.root.mkdir(mode=0o700, parents=True, exist_ok=True)
        _sync_directory(self.root.parent)

    def _path(self, key: str, *, create=False) -> Path:
        path = self.root
        parts = key.split("/")
        if any(p in ("", ".", "..") or "\\" in p for p in parts):
            raise ValueError("Invalid archive key")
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
                raise ArchiveIntegrityError(f"Conflicting or damaged archive object {key}")
        finally:
            os.unlink(name)
            _sync_directory(path.parent)

    def sign(self, record: bytes) -> tuple[str, bytes]:
        return self.key_id, hmac.digest(self._secret, record, "sha256")

    def verify(self, key_id: str, record: bytes, signature: bytes) -> None:
        if key_id != self.key_id or not hmac.compare_digest(self.sign(record)[1], signature):
            raise ArchiveIntegrityError("Invalid forecast receipt signature")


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


def receipt_key(record: dict) -> str:
    horizon = record["horizon"]
    if record["opportunity_kind"] != "primary":
        horizon += "-" + record["opportunity_kind"]
    system = record["candidate"]["system_id"]
    parts = [record["experiment_id"], record["fixture"], horizon, system]
    if any("/" in s or "\\" in s or s in ("", ".", "..") for s in parts):
        raise ValueError("Invalid forecast receipt path component")
    return "receipts/" + "/".join(parts) + ".json"


def write_receipt(archive: ExternalReceiptArchive, record: dict) -> dict:
    key = receipt_key(record)
    key_id, signature = archive.sign(canonical_manifest_bytes(record))
    wire = canonical_manifest_bytes(dict(key_id=key_id, record=record, signature=signature.hex()))
    digest = put_verified(archive, key, wire)
    return dict(receipt_key=key, receipt_sha256=digest, receipt_uri=archive.uri(key))


def read_receipt(archive: ExternalReceiptArchive, key: str) -> tuple[dict, bytes]:
    raw = archive.read(key)
    try:
        envelope = json.loads(raw)
        record = envelope["record"]
        if canonical_manifest_bytes(envelope) != raw or receipt_key(record) != key:
            raise ArchiveIntegrityError("Noncanonical or misplaced receipt")
        archive.verify(envelope["key_id"], canonical_manifest_bytes(record), bytes.fromhex(envelope["signature"]))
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
    except (ValueError, KeyError, TypeError, AttributeError, FileNotFoundError) as exc:
        raise ArchiveIntegrityError(f"Invalid forecast receipt {key}") from exc
    return record, raw
