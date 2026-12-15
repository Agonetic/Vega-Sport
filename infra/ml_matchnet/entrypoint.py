"""Isolated MatchNet v5.1 launcher. Invoke with python -I -B outside the release.

The image contains the unmodified export. The operator supplies its independent
digest at launch. Only the authenticated child ever imports the research tree.
The task-private socket admits two independent, single-threaded numerical children.
"""

import argparse
import hashlib
from importlib import metadata
import json
import math
import os
from pathlib import Path
import signal
import threading
import time
import hmac
import importlib.util
import socketserver
import subprocess
import sys
import tempfile

MANIFEST_SHA256 = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
PINS = {"numpy": "2.5.5", "scipy": "1.18.1", "lightgbm": "4.7.0"}
MODULE = "programs.p02_vega_matchnet.v5_1.shadow"
ERROR_KEYS = {f"{kind}_{h}" for kind in ("archive", "predictor", "restart") for h in ("J2", "T60")}
# -I deliberately excludes cwd. Load only the image-owned stdlib protocol.
_wire_path = Path(__file__).with_name("ml_matchnet_wire.py")
if not _wire_path.is_file():
    _wire_path = Path(__file__).resolve().parents[2] / "backend/vega/ml_matchnet_wire.py"
_spec = importlib.util.spec_from_file_location("ml_matchnet_wire", _wire_path)
wire = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(wire)
MAX_REQUEST = wire.MAX_REQUEST


def python_version():
    return sys.version_info[:2]


def check_files(root):
    """The CLI imports shadow.py *before* it calls its own validate_release."""
    manifest = root / "release.json"
    if root.is_symlink() or not root.is_dir() or manifest.is_symlink() or not manifest.is_file():
        raise ValueError("Expected a release directory and regular release.json")
    raw = manifest.read_bytes()
    if hashlib.sha256(raw).hexdigest() != MANIFEST_SHA256:
        raise ValueError("Untrusted release.json")
    meta = json.loads(raw)
    if (meta["version"] != "5.1" or meta["shadow"] != "2027-H1" or meta["odds"] is not False
            or not meta["python"].startswith("3.12.") or meta["runtime"] != PINS):
        raise ValueError("Wrong MatchNet release or runtime")
    files = meta["files"]
    actual = set()
    for path in root.rglob("*"):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ValueError("Link or special file in release")
        if path.is_file() and path != manifest:
            actual.add(path.relative_to(root).as_posix())
    if actual != set(files) or MODULE.replace(".", "/") + ".py" not in actual:
        raise ValueError("Unexpected or incomplete MatchNet inventory")
    for name in sorted(actual):
        with (root / name).open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != files[name]:
                raise ValueError(f"Untrusted MatchNet artifact {name}")


def preflight():
    raw = os.getenv("VEGA_MATCHNET_BUNDLE_ROOT")
    if not raw or os.getenv("VEGA_MATCHNET_MANIFEST_SHA256") != MANIFEST_SHA256:
        raise ValueError("A bundle root and the independent MatchNet v5.1 SHA-256 are required")
    if python_version() != (3, 12):
        raise ValueError("Python 3.12 required")
    for name, pin in PINS.items():
        if metadata.version(name) != pin:
            raise ValueError(f"Expected {name}=={pin}")
    root = Path(raw).absolute()
    check_files(root)
    return root.resolve()


def shadow(root, mode, *paths):
    # -I protects this supervisor. The child needs precisely the checked cwd
    # for -m, with user site, PYTHONPATH, ECS credentials and DB secrets absent.
    argv = [sys.executable, "-E", "-s", "-B", "-m", MODULE, mode,
            "--root", ".", "--digest", MANIFEST_SHA256, *paths]
    env = {"OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"}
    if "TMPDIR" in os.environ:
        env["TMPDIR"] = os.environ["TMPDIR"]
    proc = subprocess.run(argv, cwd=root, env=env, text=True, capture_output=True,
                          stdin=subprocess.DEVNULL, timeout=180, check=False)
    if proc.returncode:
        raise ValueError(f"MatchNet {mode} exited {proc.returncode}")
    result = json.loads(proc.stdout)
    if not isinstance(result, dict):
        raise ValueError(f"Expected a JSON object from MatchNet {mode}")
    if mode == "verify":
        # Match the research verifier's cross-platform tolerance. A receipt
        # replay on the serving host must reproduce every cell exactly.
        errors = result.get("max_abs")
        if (result.get("through") != "2026-12-07" or result.get("n") != 32732
                or not isinstance(errors, dict) or set(errors) != ERROR_KEYS
                or any(type(v) not in (int, float) or not math.isfinite(v)
                       or not 0 <= v < 1e-10 for v in errors.values())):
            raise ValueError("Invalid six-way MatchNet startup replay")
    if mode == "replay" and (type(result.get("max_abs")) not in (int, float) or result["max_abs"] != 0):
        raise ValueError("Receipt replay differs from publication")
    return result


def dispatch(root, mode, ledger, source):
    check_files(root)
    return shadow(root, mode, "--ledger", str(ledger), "--input", str(source))


def candidate(root, ledger, source, argument):
    # Keep frozen shadow.py's exclusive file and clock intact, but give
    # the child only the private staging ledger. No receipt key in this image.
    return wire.run_candidate(ledger, argument, MANIFEST_SHA256,
                              lambda private: dispatch(root, "issue", private, source))


def feature_digest(root, path, digest):
    check_files(root)
    result = subprocess.run(
        [sys.executable, "-E", "-s", "-B", "-c", wire.FEATURE_DIGEST, MANIFEST_SHA256, str(path), digest],
        cwd=root, env={"OMP_NUM_THREADS": "1", "OPENBLAS_NUM_THREADS": "1"},
        stdin=subprocess.DEVNULL, capture_output=True, timeout=180, check=True)
    return json.loads(result.stdout)


def operation(root, ledger, command, argument):
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "input.json"
        if command in ("issue", "settle"):
            if not isinstance(argument, dict if command == "issue" else list):
                raise ValueError("Invalid input")
            if command == "issue" and "replacement_id" in argument:
                argument = argument.copy()
                ledger = wire.opportunity_ledger(ledger, argument.pop("replacement_id"))
            source.write_bytes(wire.encode(argument))
            if command == "issue":
                return candidate(root, ledger, source, argument)
            return dispatch(root, command, ledger, source)
        # Replays are isolated. The caller supplies bytes, never a path into
        # the release or a destination in the authoritative publication log.
        if command not in ("features", "replay"):
            raise ValueError("Unsupported operation")
        data = wire.encode(argument["data"])
        digest = hashlib.sha256(data).hexdigest()
        if command == "features":
            if argument["digest"] != digest:
                raise ValueError("Invalid feature input digest")
            source.write_bytes(data)
            return dict(input_sha256=digest, features_sha256=feature_digest(root, source, digest))
        inputs = Path(work) / "inputs"
        inputs.mkdir()
        (inputs / (digest + ".json")).write_bytes(data)
        source.write_bytes(wire.encode(argument["receipt"]) + b"\n")
        return dispatch(root, "replay", Path(work), source)


def server(root, ledger, address, *, secret, evaluator_secret=None):
    """Two model slots, a separate probe slot and exclusive settlement."""
    files = json.loads((root / "release.json").read_bytes())["files"]
    health = dict(verified=MANIFEST_SHA256, files=files)
    recent = {}
    lock = threading.Lock()
    active = set()

    class Handler(socketserver.StreamRequestHandler):
        timeout = 20

        def handle(self):
            try:
                line = self.rfile.readline(MAX_REQUEST + 1)
                if len(line) > MAX_REQUEST or not line.endswith(b"\n"):
                    raise ValueError("Invalid request")
                packet = json.loads(line)
                request = packet["request"]
                command = request["command"]
                key = evaluator_secret if command == "settle" else secret
                tag = wire.mac(key, "request", request)
                if (not hmac.compare_digest(tag, packet["mac"]) or request["version"] != wire.VERSION
                        or abs(time.time() - request["sent_at"]) > 30):
                    raise ValueError("Invalid socket request")
                with lock:
                    now = time.monotonic()
                    while recent and next(iter(recent.values())) < now - 61:
                        recent.pop(next(iter(recent)))
                    if tag in recent or len(recent) >= 4096:
                        raise ValueError("Duplicate or excess request")
                    recent[tag] = now
                if command == "healthcheck":
                    result = health
                else:
                    argument = request["input"]
                    token = tag
                    if command in ("issue", "idle"):
                        token = (argument["match_id"], argument["horizon"])
                    elif command == "settle":
                        token = "settle"
                    with lock:
                        if token in active or "settle" in active:
                            raise ValueError("Native key busy")
                        if command != "idle":
                            if len(active) >= 2 or (command == "settle" and active):
                                raise ValueError("Native slots busy")
                            active.add(token)
                    if command == "idle":
                        result = {"idle": True}
                    else:
                        try:
                            result = operation(root, ledger, command, argument)
                        finally:
                            with lock:
                                active.remove(token)
                reply = dict(result=result, mac=wire.mac(key, "reply/"+tag, result))
            except (KeyError, TypeError, OSError, ValueError, subprocess.SubprocessError):
                reply = {"error": "MatchNet request rejected"}
            try:
                self.wfile.write(wire.encode(reply)+b"\n")
            except OSError:
                pass  # The requester may have died after native publication.

    class Service(socketserver.ThreadingMixIn, socketserver.UnixStreamServer):
        slots = threading.BoundedSemaphore(3)

        def process_request(self, request, client_address):
            if not self.slots.acquire(blocking=False):
                self.shutdown_request(request)
                return
            super().process_request(request, client_address)

        def process_request_thread(self, request, client_address):
            try:
                super().process_request_thread(request, client_address)
            finally:
                self.slots.release()

    return Service(os.fspath(address), Handler)


def run(argv):
    parser = argparse.ArgumentParser(allow_abbrev=False)
    modes = parser.add_subparsers(dest="mode", required=True)
    modes.add_parser("verify")
    modes.add_parser("healthcheck").add_argument("--socket", type=Path)
    for mode in ("issue", "replay", "settle", "serve"):
        cmd = modes.add_parser(mode, allow_abbrev=False)
        cmd.add_argument("--ledger", type=Path, required=True)
        cmd.add_argument("--socket" if mode == "serve" else "--input", type=Path, required=True)
    args = parser.parse_args(argv)
    if args.mode == "serve" or (args.mode == "healthcheck" and args.socket):
        key = bytes.fromhex(os.environ.get("V2_ML_SOCKET_KEY_HEX", ""))
        if len(key) != 32:
            raise ValueError("Invalid UDS key")
    if args.mode == "healthcheck" and args.socket:
        status = wire.exchange(args.socket, key, "healthcheck", None, 10)
        if status["verified"] != MANIFEST_SHA256:
            raise ValueError("Unverified MatchNet service")
        return {"verified": MANIFEST_SHA256}
    root = preflight()
    if hasattr(args, "ledger"):
        ledger = args.ledger.resolve()
        if ledger.is_relative_to(root) or any((ledger / d).is_symlink() for d in ("records", "inputs")):
            raise ValueError("A separate private ledger is required")
    verified = shadow(root, "verify")
    if args.mode in ("verify", "healthcheck"):
        return verified
    if args.mode == "serve":
        # Stop accepting new work on ECS termination. Let an in-flight
        # publication finish writing its exclusive receipt before exiting.
        stopping = False

        def stop(signum, frame):
            nonlocal stopping
            stopping = True

        signal.signal(signal.SIGTERM, stop)
        if args.socket.is_socket():
            args.socket.unlink()
        with server(root, ledger, args.socket, secret=key,
                    evaluator_secret=bytes.fromhex(os.getenv("V2_ML_SETTLE_KEY_HEX", "")) or None) as runner:
            runner.timeout = 1
            while not stopping:
                runner.handle_request()
        return verified
    source = args.input.resolve(strict=True)
    if args.mode == "issue":
        return candidate(root, ledger, source, json.loads(source.read_bytes()))
    return dispatch(root, args.mode, ledger, source)


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(run(sys.argv[1:]), allow_nan=False))
    except (OSError, ValueError, metadata.PackageNotFoundError, subprocess.SubprocessError) as error:
        sys.exit(f"MatchNet startup or operation failed: {error}")
