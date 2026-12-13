"""Isolated MatchNet v5.1 launcher. Invoke with python -I -B outside the release.

The image contains the unmodified export. The operator supplies its independent
digest at launch. Only the authenticated child ever imports the research tree.
The service accepts one prepared issue input at a time on a task-private socket.
"""

import argparse
import hashlib
from importlib import metadata
import json
import math
import os
from pathlib import Path
import signal
import socket
import socketserver
import subprocess
import sys
import tempfile

MANIFEST_SHA256 = "a3bee4dfb73d8dfaf46328372dfe59e5753e01c8e690c474758a0157d656ea76"
PINS = {"numpy": "2.5.5", "scipy": "1.18.1", "lightgbm": "4.7.0"}
MODULE = "programs.p02_vega_matchnet.v5_1.shadow"
ERROR_KEYS = {f"{kind}_{h}" for kind in ("archive", "predictor", "restart") for h in ("J2", "T60")}
MAX_REQUEST = 64 * 1024 * 1024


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


def server(root, ledger, address):
    """No TCP listener, arbitrary commands, caller-selected files or evaluator operations."""
    class Handler(socketserver.StreamRequestHandler):
        timeout = 10

        def handle(self):
            try:
                line = self.rfile.readline(MAX_REQUEST + 1)
                if len(line) > MAX_REQUEST or not line.endswith(b"\n"):
                    raise ValueError("Invalid request")
                request = json.loads(line)
                if request == {"command": "healthcheck"}:
                    result = {"verified": MANIFEST_SHA256}
                elif (isinstance(request, dict) and request.get("command") == "issue"
                      and set(request) == {"command", "input"} and isinstance(request["input"], dict)):
                    with tempfile.TemporaryDirectory() as work:
                        source = Path(work) / "input.json"
                        source.write_text(json.dumps(request["input"], allow_nan=False))
                        result = dispatch(root, "issue", ledger, source)
                else:
                    raise ValueError("Unsupported request")
            except (OSError, ValueError, subprocess.SubprocessError):
                result = {"error": "MatchNet request rejected"}
            self.wfile.write(json.dumps(result, allow_nan=False).encode() + b"\n")

    return socketserver.UnixStreamServer(os.fspath(address), Handler)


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
    root = preflight()
    if args.mode == "healthcheck" and args.socket:
        # Never launch a second 2 GiB verifier alongside active inference.
        with socket.socket(socket.AF_UNIX) as client:
            client.settimeout(10)
            client.connect(str(args.socket))
            client.sendall(b'{"command":"healthcheck"}\n')
            with client.makefile("rb") as stream:
                status = json.loads(stream.readline(256))
        if status != {"verified": MANIFEST_SHA256}:
            raise ValueError("MatchNet service has not verified this release")
        return status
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
        with server(root, ledger, args.socket) as runner:
            runner.timeout = 1
            while not stopping:
                runner.handle_request()
        return verified
    return dispatch(root, args.mode, ledger, args.input.resolve(strict=True))


if __name__ == "__main__":
    os.umask(0o077)
    try:
        print(json.dumps(run(sys.argv[1:]), allow_nan=False))
    except (OSError, ValueError, metadata.PackageNotFoundError, subprocess.SubprocessError) as error:
        sys.exit(f"MatchNet startup or operation failed: {error}")
