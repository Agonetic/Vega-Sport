"""Versioned, stdlib-only control plane shared with the isolated runner image."""

from contextlib import contextmanager
import fcntl
import hashlib
import hmac
import json
import os
from pathlib import Path
import socket
import time
from uuid import UUID

# The frozen runner consumes the two-field optional incumbent. Sport always
# publishes its 11x11 incumbent separately. Never swap in a different shadow.py.
VERSION = "sport-v3/784d71ccb8d79773"
RUNNER_SHA256 = "784d71ccb8d797738f045bea766c6ed145ac8cd468eb97bb13f79bb33f03d4df"
MAX_REQUEST = 64 * 1024 * 1024
MAX_REPLY = 256 * 1024


def encode(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


def sync_directory(path):
    fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def opportunity_ledger(root, replacement_id):
    """A fixed child of the configured ledger, never a path from the socket."""
    if replacement_id is None:
        return Path(root)
    if not isinstance(replacement_id, str) or str(UUID(replacement_id)) != replacement_id:
        raise ValueError("Invalid replacement opportunity")
    folder = Path(root) / ("opportunity-" + replacement_id)
    if folder.is_symlink():
        raise ValueError("Unsafe ledger directory")
    return folder


def candidate_path(ledger, mid, horizon):
    name = hashlib.sha256(encode([mid, horizon])).hexdigest()
    return Path(ledger) / ".pending" / "records" / (name + ".json")


@contextmanager
def claim(ledger, mid, horizon):
    """Serialize a single EFS key across task replacement, including quarantine."""
    path = candidate_path(ledger, mid, horizon)
    for folder in (path.parents[2], path.parents[1], path.parent):
        if folder.is_symlink():
            raise ValueError("Unsafe ledger directory")
        if not folder.exists():
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            sync_directory(folder.parent)
    fd = os.open(path.with_suffix(".lock"), os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield path
    finally:
        os.close(fd)


def seal_candidate(path):
    # Both names are private. A kill before this rename leaves the original
    # exclusive child output discoverable by the next authenticated recovery.
    os.replace(path, path.with_suffix(".ready"))
    sync_directory(path.parent)


def run_candidate(ledger, data, release, invoke):
    """Only the scheduler can promote this candidate after signed S3 read-back."""
    mid, horizon = data["match_id"], data["horizon"]
    with claim(ledger, mid, horizon) as path:
        if any(
            p.exists() or p.is_symlink()
            for p in (path, path.with_suffix(".ready"), ledger / "records" / path.name)
        ):
            raise FileExistsError("Recover the existing native publication first")
        private = path.parents[1]
        if (private / "inputs").is_symlink():
            raise ValueError("Unsafe candidate inputs")
        digest = hashlib.sha256(encode(data)).hexdigest()
        source = ledger / "inputs" / (digest + ".json")
        if source.exists():
            # The scheduler already wrote the canonical input atomically.
            # Let frozen archived() verify the same inode, even on a retry.
            (private / "inputs").mkdir(exist_ok=True)
            try:
                os.link(source, private / "inputs" / source.name)
            except FileExistsError:
                pass
        record = invoke(private)
        expected = encode(dict(record=record, sha256=hashlib.sha256(encode(record)).hexdigest())) + b"\n"
        with path.open("rb") as stream:
            if (
                stream.read() != expected
                or record.get("archive") != digest
                or record.get("release") != release
                or record.get("status") != "issued"
                or record.get("match_id") != mid
                or record.get("horizon") != horizon
            ):
                raise ValueError("Incomplete or mismatched native candidate")
            os.fsync(stream.fileno())
        seal_candidate(path)
        return record


def mac(secret, purpose, payload):
    if not isinstance(secret, bytes) or len(secret) != 32:
        raise ValueError("Expected a dedicated 32-byte socket secret")
    return hmac.digest(secret, purpose.encode("ascii") + b"\n" + encode(payload), "sha256").hex()


def exchange(address, secret, command, argument, timeout):
    request = dict(
        version=VERSION, nonce=os.urandom(24).hex(), command=command, input=argument, sent_at=int(time.time())
    )
    tag = mac(secret, "request", request)
    packet = encode(dict(request=request, mac=tag)) + b"\n"
    if len(packet) > MAX_REQUEST:
        raise ValueError("MatchNet request too large")
    deadline = time.monotonic() + timeout
    with socket.socket(socket.AF_UNIX) as client:
        client.settimeout(min(timeout, 5))
        client.connect(os.fspath(address))
        client.settimeout(min(timeout, 20))
        client.sendall(packet)
        raw = bytearray()
        while not raw.endswith(b"\n"):
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("MatchNet response deadline")
            client.settimeout(remaining)
            block = client.recv(65536)
            if not block or len(raw) + len(block) > MAX_REPLY:
                raise ValueError("Incomplete or oversized MatchNet reply")
            raw.extend(block)
    reply = json.loads(raw)
    if (
        not isinstance(reply, dict)
        or set(reply) != {"result", "mac"}
        or not isinstance(reply["mac"], str)
        or not hmac.compare_digest(reply["mac"], mac(secret, "reply/" + tag, reply["result"]))
    ):
        raise ValueError("Unauthenticated MatchNet reply")
    if not isinstance(reply["result"], dict) or "error" in reply["result"]:
        raise ValueError("MatchNet request rejected")
    return reply["result"]


# The CLI does not expose a feature digest. Use #506's array encoding and the
# released feature builder in the same pinned runtime. Never hash a placeholder.
FEATURE_DIGEST = """
import hashlib, json, sys
from pathlib import Path
from programs.p02_vega_matchnet.v5_1 import shadow
root = Path.cwd()
shadow.validate_release(root, sys.argv[1])
source = Path(sys.argv[2]).read_bytes()
if hashlib.sha256(source).hexdigest() != sys.argv[3]:
    raise ValueError("input changed")
data = json.loads(source)
features = shadow.observations(root, data, shadow.read(root, "predictor.pkl"))
digest = hashlib.sha256()
for key, arr in sorted(features.items()):
    digest.update(shadow.encode([key, str(arr.dtype), arr.shape, arr.tolist()]))
print(json.dumps(digest.hexdigest()))
"""
