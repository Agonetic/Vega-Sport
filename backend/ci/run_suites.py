"""Runs suites as CI does, each on a PostgreSQL 18 of its own, a few at a time on this machine.

  python3 backend/ci/run_suites.py python-2                       # a part, or a whole group, of the CI
  python3 backend/ci/run_suites.py test_store test_panna.PannaTest
  python3 backend/ci/run_suites.py backend/api/test/home.test.mjs
  python3 backend/ci/run_suites.py --check                        # is there a PostgreSQL 18 to run them on?

Each target gets a server with CI's settings (lanes.py), the bases it reads (test_databases.py) and a temporary folder,
then its command. All of it goes with the run, whatever its end; what a killed run left goes with the next one. The machine
runs `places()` targets at once, every session and worktree together, and the others wait: whole suites side by side
took this Mac to a load of 97 and made sound tests time out. VEGA_SUITE_SLOTS sets another number.

The server: VEGA_PG_BIN's binaries, else those of PATH, of Homebrew or of an @embedded-postgres package in Bun's cache,
else Docker with CI's image. Exit code: 0 all passed, 1 a suite failed, 2 nothing could run.

Failure modes: docs/audits/2026-12-25/FAILURE_MODES_SUITE_RUNNER.md.
"""

import contextlib
import fcntl
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path[:0] = [str(HERE), str(ROOT / "backend"), str(ROOT / "backend/tests")]
import api_suites  # noqa: E402
import python_suites  # noqa: E402
import test_databases  # noqa: E402

CACHE = Path.home() / ".cache/vega-suites"
HOME = Path(os.environ.get("VEGA_SUITES_HOME") or CACHE)
IMAGE = "pgvector/pgvector:pg18"
PASSWORD = "v2-ci-only"
# CI's settings (lanes.INITDB_ARGS), and more locks: a server shared by a whole part ran « out of shared memory » with the default 64.
SETTINGS = {
    "shared_preload_libraries": "pg_stat_statements", "fsync": "off", "full_page_writes": "off",
    "checkpoint_timeout": "1h", "jit": "off", "max_locks_per_transaction": "1024",
}
GIB = 2**30
TEMPORARY = re.compile(r"vs-[A-Za-z0-9_]+")  # tempfile.mkdtemp's names under our prefix
printing = threading.Lock()


class Refused(Exception):
    """Nothing can run: said in one line, exit code 2."""


class Stopped(Exception):
    """The run was asked to stop."""


def say(text):
    with printing:
        print(text, flush=True)


# --- places: how many targets the machine runs at once --------------------------------------------------------------


def places(cpus, memory, given):
    """A target keeps about four cores (its tests, its server, what they start) and 6 GB at worst."""
    if given is not None:
        if not given.isdigit() or int(given) < 1:
            raise Refused(f"VEGA_SUITE_SLOTS must be a whole number from 1, not {given!r}")
        return int(given)
    return max(1, min(cpus // 4, memory // (6 * GIB)))


def machine_places():
    memory = os.sysconf("SC_PAGE_SIZE") * os.sysconf("SC_PHYS_PAGES")
    return places(os.cpu_count() or 1, memory, os.environ.get("VEGA_SUITE_SLOTS"))


def locked(path):
    """The file open and locked by this process, or None when another holds it. The lock goes with its holder."""
    handle = open(path, "a+")
    try:
        fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        handle.close()
        return None
    return handle


@contextlib.contextmanager
def place(target, stop):
    HOME.mkdir(parents=True, exist_ok=True)
    total, told = machine_places(), False
    while True:
        for n in range(1, total + 1):
            handle = locked(HOME / f"place-{n}")
            if handle is None:
                continue
            with handle:
                handle.truncate(0)
                handle.write(f"{target} (pid {os.getpid()}, {Path.cwd()})")
                handle.flush()
                yield
            return
        if not told:
            holders = [(HOME / f"place-{n}").read_text() for n in range(1, total + 1)]
            say(f"{target}: waiting for a place ({total} of {total} taken: {'; '.join(h for h in holders if h)})")
            told = True
        if stop.wait(1):
            raise Stopped


# --- servers --------------------------------------------------------------------------------------------------------


def native_binaries():
    """A folder with PostgreSQL 18's initdb, pg_ctl and postgres, or None."""
    given = os.environ.get("VEGA_PG_BIN")
    if given is not None:
        folders = [Path(given)]
    else:
        found = shutil.which("pg_ctl")
        folders = [Path(found).resolve().parent] if found else []
        folders += [Path(p) for p in ("/opt/homebrew/opt/postgresql@18/bin", "/usr/local/opt/postgresql@18/bin",
                                      "/usr/lib/postgresql/18/bin")]
        folders += embedded()
    for folder in folders:
        if all((folder / name).is_file() for name in ("initdb", "pg_ctl", "postgres")):
            version = subprocess.run([str(folder / "postgres"), "--version"], capture_output=True, text=True)
            if version.returncode == 0 and version.stdout.split()[2].split(".")[0] == "18":
                return folder
    return None


def embedded():
    """The binaries of an @embedded-postgres package in Bun's cache, copied once with the links its install would make."""
    for native in sorted((Path.home() / ".bun/install/cache/@embedded-postgres").glob("*@18.*/native"), reverse=True):
        copy = CACHE / f"pg-{native.parent.name.split('@')[1].split('-')[0]}"
        if not copy.exists():
            CACHE.mkdir(parents=True, exist_ok=True)
            building = CACHE / f".pg-{secrets.token_hex(4)}"
            shutil.copytree(native, building, symlinks=True)
            links = building / "pg-symlinks.json"
            for link in json.loads(links.read_text()) if links.exists() else []:
                source, target = (building / link[side].removeprefix("native/") for side in ("source", "target"))
                if not target.exists():
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.symlink_to(os.path.relpath(source, target.parent))
            try:
                building.rename(copy)
            except OSError:  # another session made it meanwhile
                shutil.rmtree(building, ignore_errors=True)
        return [copy / "bin"]
    return []


def docker(*args):
    try:
        return subprocess.run(["docker", *args], capture_output=True, text=True, timeout=120)
    except (OSError, subprocess.SubprocessError):
        return None


def provider():
    """("native", folder) or ("docker", None); Refused when the machine has neither."""
    folder = native_binaries()
    if folder:
        return "native", folder
    done = docker("info", "--format", "{{.ServerVersion}}")
    if done is not None and done.returncode == 0 and done.stdout.strip():
        return "docker", None
    raise Refused("no PostgreSQL 18 here: install postgresql@18, set VEGA_PG_BIN to its bin folder, or start Docker")


def made_here(written):
    """The temporary folder a run recorded, or None: a damaged record must never send another folder to rmtree."""
    path = Path(written)
    real = Path(os.path.realpath(path))
    known = {Path(os.path.realpath(p)) for p in (tempfile.gettempdir(), "/tmp")}
    if path.is_absolute() and real.name == path.name and TEMPORARY.fullmatch(real.name) and real.parent in known:
        return real
    return None


def remove(folder):
    """The server of a run's folder stopped, then its files deleted."""
    container, binaries, temporary = folder / "container", folder / "binaries", folder / "temporary"
    if container.exists():
        docker("rm", "--force", "--volumes", container_of(folder))
    elif (folder / "data/postmaster.pid").exists() and binaries.exists():
        subprocess.run([f"{binaries.read_text()}/pg_ctl", "stop", "-D", str(folder / "data"), "-m", "immediate", "-w"],
                       capture_output=True)
    if temporary.exists():
        ours = made_here(temporary.read_text())
        if ours:
            shutil.rmtree(ours, ignore_errors=True)
    shutil.rmtree(folder, ignore_errors=True)


def sweep():
    """What killed runs left: a folder whose owner's lock is free."""
    for folder in HOME.glob("run-*"):
        with contextlib.suppress(OSError):
            owner = locked(folder / "owner")
            if owner:
                with owner:
                    remove(folder)


@contextlib.contextmanager
def workspace():
    """A folder of this target alone, with a temporary folder of its own (a short path: sockets are opened in it)."""
    name = secrets.token_hex(6)
    folder = HOME / f".new-{name}"
    folder.mkdir(parents=True)
    with locked(folder / "owner"):  # locked before it has the name sweep() looks for
        folder = folder.rename(HOME / f"run-{name}")
        try:
            (folder / "temporary").write_text(tempfile.mkdtemp(prefix="vs-"))
            yield folder
        finally:
            remove(folder)


def server(folder):
    """A PostgreSQL of this target alone: its address, and its container if any."""
    kind, binaries = provider()
    started = (native(folder, binaries), None) if kind == "native" else contained(folder)
    (folder / "ready").touch()
    return started


def settings():
    """initdb's options: written to the server's file, as lanes.py does, where a test can still change them."""
    return [part for k, v in SETTINGS.items() for part in ("-c", f"{k}={v}")]


def native(folder, binaries):
    (folder / "binaries").write_text(str(binaries))
    (folder / "password").write_text(PASSWORD)
    data, log = folder / "data", folder / "server.log"
    made = subprocess.run([str(binaries / "initdb"), "-D", str(data), "-U", "postgres", "--encoding=UTF8", "--locale=C.UTF-8",
                           "--auth=scram-sha-256", f"--pwfile={folder / 'password'}", *settings()], capture_output=True, text=True)
    if made.returncode != 0:
        raise Refused(f"PostgreSQL 18 could not start: {made.stderr.strip()}")
    for _ in range(5):
        with socket.socket() as probe:  # another program can take the port meanwhile: then another one
            probe.bind(("127.0.0.1", 0))
            port = probe.getsockname()[1]
        options = {"port": port, "listen_addresses": "127.0.0.1", "unix_socket_directories": ""}
        started = subprocess.run([str(binaries / "pg_ctl"), "start", "-D", str(data), "-l", str(log), "-w", "-o",
                                  " ".join(f"-c {k}='{v}'" for k, v in options.items())],
                                 stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if started.returncode == 0:
            return f"postgresql://postgres:{PASSWORD}@127.0.0.1:{port}"
    raise Refused(f"PostgreSQL 18 could not start: {log.read_text()[-500:]}")


def container_of(folder):
    """The container's name, from the folder's: the file « container » only says that there is one."""
    return f"vega-suites-{folder.name}"


def contained(folder):
    container = container_of(folder)
    (folder / "container").touch()
    options = " ".join(["--auth-local=peer", "--auth-host=scram-sha-256", *settings()])
    made = docker("run", "--detach", "--rm", "--name", container, "--label", "vega-suites", "--publish", "127.0.0.1::5432",
                  "--tmpfs", "/var/lib/postgresql:rw,size=2g", "--env", "POSTGRES_USER=postgres", "--env",
                  f"POSTGRES_PASSWORD={PASSWORD}", "--env", f"POSTGRES_INITDB_ARGS={options}", IMAGE)
    if made is None or made.returncode != 0:
        raise Refused(f"PostgreSQL 18 could not start in Docker: {made.stderr.strip() if made else 'no answer'}")
    port = docker("port", container, "5432/tcp").stdout.split()[0].rsplit(":", 1)[1]
    address = f"postgresql://postgres:{PASSWORD}@127.0.0.1:{port}"
    import psycopg

    limit = time.monotonic() + 90
    while True:  # initdb's own server listens on no network address: the first answer is the final one's
        try:
            psycopg.connect(address + "/postgres", connect_timeout=3).close()
            return address, made.stdout.strip()
        except psycopg.OperationalError as error:
            if time.monotonic() > limit:
                raise Refused(f"PostgreSQL 18 did not answer in Docker: {error}") from None
            time.sleep(0.2)


# --- targets --------------------------------------------------------------------------------------------------------


def bases(path):
    """The bases a test file reads, those of the modules it imports included."""
    named = test_databases.named(path.resolve())
    return {k: v for k, v in test_databases.SUITES.items() if k in named}


def plan(target):
    """The bases a target reads and its commands (each with its folder); Refused when nothing has this name."""
    python = sys.executable
    group = target.partition("-")[0]
    if target in python_suites.names() and target != "all":
        return test_databases.selected(group, part=target if "-" in target else None), [
            ([python, "backend/ci/python_suites.py", target], ROOT)]
    if target in api_suites.names():
        commands = [([python, "backend/ci/api_suites.py", target], ROOT)]
        if target in ("api", "api-1"):  # as in ci.yml, the account's suites go with the first part
            commands.append((["npm", "test", "--prefix", "backend/account"], ROOT))
        return test_databases.selected("api", part=target), commands
    path = Path(target)
    if path.suffix == ".py" and path.is_file():
        return bases(path), [([python, "-m", "unittest", "-v", path.stem], ROOT)]
    if path.name.endswith(".test.mjs") and path.is_file():
        folder = path.resolve().parents[1]
        named = test_databases.API_KEYS if folder == ROOT / "backend/api" else {"VEGA_V2_ACCOUNT_TEST_DSN"}
        return {k: v for k, v in test_databases.SUITES.items() if k in named}, [
            (["node", "--test", "--test-concurrency=1", str(path.resolve())], folder)]
    module = ROOT / "backend/tests" / f"{target.partition('.')[0]}.py"
    if target.startswith("test_") and module.is_file():
        return bases(module), [([python, "-m", "unittest", "-v", target], ROOT)]
    raise Refused(f"unknown target {target!r}: a part of the CI ({', '.join(python_suites.names()[1:] + api_suites.names())}), "
                  "a module of backend/tests or a test file")


# Stands between the run and the command, in the command's process group. Its input is a pipe that only the run holds:
# when the run dies, SIGKILL included, the pipe closes and the whole group goes at once, not when the next run starts.
GUARD = """
import os, signal, subprocess, sys, threading
def watch():
    while os.read(0, 1):
        pass
    os.killpg(0, signal.SIGKILL)
threading.Thread(target=watch, daemon=True).start()
code = subprocess.Popen(sys.argv[1:], stdin=subprocess.DEVNULL).wait()
sys.exit(code if code >= 0 else 128 - code)
"""


def execute(command, folder, env, output, stop):
    """The command's exit code; its whole process group ends with it, or with the run."""
    process = subprocess.Popen([sys.executable, "-I", "-c", GUARD, *command], cwd=folder, env=env, stdin=subprocess.PIPE,
                               stdout=output, stderr=subprocess.STDOUT, start_new_session=True)
    try:
        while process.poll() is None:
            if stop.wait(0.2):
                raise Stopped
        return process.returncode
    finally:
        for number in (signal.SIGTERM, signal.SIGKILL):
            with contextlib.suppress(ProcessLookupError, PermissionError):
                os.killpg(process.pid, number)
            with contextlib.suppress(subprocess.TimeoutExpired):
                process.wait(5)
        process.stdin.close()


def run(target, output, stop):
    chosen, commands = plan(target)
    with place(target, stop), workspace() as folder:
        env = {k: v for k, v in os.environ.items() if k not in test_databases.SUITES}
        env["PYTHONPATH"] = os.pathsep.join(str(p) for p in (ROOT / "backend", ROOT / "backend/tests", Path(target).resolve().parent))
        env["TMPDIR"] = (folder / "temporary").read_text()
        if chosen:
            address, container = server(folder)
            env.update(test_databases.create(address, chosen))
            if container:
                env["VEGA_V2_PG_CONTAINER"] = container
        return max(execute(command, at, env, output, stop) != 0 for command, at in commands)


def main(argv):
    if argv == ["--check"]:
        print("PostgreSQL 18: {} {}".format(*provider()))
        return 0
    if not argv or any(a.startswith("-") for a in argv):
        sys.exit("usage: run_suites.py --check | <part, module or test file>...")
    for target in argv:
        plan(target)
    machine_places()
    if any(plan(target)[0] for target in argv):
        provider()
    if not (ROOT / "backend/api/node_modules").is_dir():
        say("backend/api/node_modules is missing: the tests that read through the API cannot run (npm ci --prefix backend/api)")
    HOME.mkdir(parents=True, exist_ok=True)
    sweep()
    stop, results, passed = threading.Event(), {}, set()

    def one(target):
        started, output = time.monotonic(), None
        try:
            if len(argv) > 1:  # several at once: each one's output whole, when it ends
                output = open(HOME / f"output-{secrets.token_hex(6)}", "w+")
                os.unlink(output.name)
            failed = run(target, output, stop)
            state = "FAILED" if failed else "ok"
            if not failed:
                passed.add(target)
        except Stopped:
            state = "stopped"
        except Refused as error:
            state = f"FAILED ({error})"
        except BaseException as error:  # SystemExit too: a target that says nothing would pass for one that ran
            state = f"FAILED ({type(error).__name__}: {error})"
        results[target] = f"{target}  {state}  {time.monotonic() - started:.0f} s"
        if output:
            output.seek(0)
            with printing, output:
                print(f"===== {target}", flush=True)
                shutil.copyfileobj(output, sys.stdout)

    signal.signal(signal.SIGTERM, lambda *_: stop.set())
    signal.signal(signal.SIGINT, lambda *_: stop.set())
    workers = [threading.Thread(target=one, args=(target,)) for target in dict.fromkeys(argv)]
    for worker in workers:
        worker.start()
    for worker in workers:
        while worker.is_alive():
            worker.join(0.5)
    print("=====")
    for target in results:
        print(results[target])
    return 0 if passed == set(argv) else 1


if __name__ == "__main__":
    try:
        sys.exit(main(sys.argv[1:]))
    except Refused as error:
        print(f"run_suites: {error}", file=sys.stderr)
        sys.exit(2)
