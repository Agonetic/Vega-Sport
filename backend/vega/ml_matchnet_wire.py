"""Versioned, stdlib-only control plane shared with the isolated runner image."""

import hashlib
import hmac
import json
import os
import socket
import time

# The frozen runner consumes the two-field optional incumbent. Sport always
# publishes its 11x11 incumbent separately. Never swap in a different shadow.py.
VERSION = "sport-v1/784d71ccb8d79773"
RUNNER_SHA256 = "784d71ccb8d797738f045bea766c6ed145ac8cd468eb97bb13f79bb33f03d4df"
MAX_REQUEST = 64 * 1024 * 1024
MAX_REPLY = 256 * 1024


def encode(value):
    return json.dumps(value, sort_keys=True, allow_nan=False, separators=(",", ":")).encode()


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
