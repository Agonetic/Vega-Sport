"""One part of the suites in several lanes side by side on its runner (ci.yml, job « Suites »).

  python3 backend/ci/lanes.py start             # one empty PostgreSQL 18 per lane, in the background (standard library only)
  python backend/ci/lanes.py python-1           # waits for them, then runs the part's lanes and fails if one of them does

A test keeps about one of the runner's four cores busy: a part run alone left the others idle. A lane is a process of
python_suites.py or api_suites.py that runs its own share of the part's units (python_suites.lane: by measured time,
whole units, in discovery order, the same share on every run), with nothing shared between two lanes:
- its own PostgreSQL server, not only its own bases: roles, pg_stat_statements and the server's log belong to a server;
- its own TMPDIR, so its own temporary files, sockets and evidence.
A lane's output is kept whole and printed when it ends, the failed ones last.
"""

import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time

HERE = Path(__file__).resolve().parent
LANES = 4  # a standard runner's cores (public repository: 4, x64 or arm64)
FIRST_PORT = 5432
READY_SECONDS = 120
PASSWORD = "v2-ci-only"
# The base's engine (database.yaml: PostgreSQL 18), with pgvector for the optional migration. PGDATA inside this image is
# /var/lib/postgresql/18/docker, on the tmpfs. The flags are given to initdb: a restart would empty the tmpfs.
# jit=off as in production, on every login role (vega.migrate.ROLE_SESSION_DEFAULTS): compiling the queries of the
# migrations took 10 of the 15 s of a lane's template.
# synchronous_commit stays on (free on a tmpfs with fsync=off), so an immediate VACUUM marks the pages all-visible.
IMAGE = "pgvector/pgvector:pg18"
INITDB_ARGS = " ".join((
    "--auth-local=peer --auth-host=scram-sha-256",
    "-c shared_preload_libraries=pg_stat_statements",
    "-c fsync=off",
    "-c full_page_writes=off",
    "-c checkpoint_timeout=1h",
    "-c jit=off",
))


def container(lane):
    return f"vega-ci-postgres-{lane}"


def server(lane):
    return f"postgresql://postgres:{PASSWORD}@127.0.0.1:{FIRST_PORT + lane - 1}"


def docker_run(lane):
    return ["docker", "run", "--detach", "--name", container(lane), "--publish", f"127.0.0.1:{FIRST_PORT + lane - 1}:5432",
            "--tmpfs", "/var/lib/postgresql:rw,size=2g", "--env", f"POSTGRES_PASSWORD={PASSWORD}",
            "--env", f"POSTGRES_INITDB_ARGS={INITDB_ARGS}", IMAGE]


def start(lanes=LANES):
    """Pull the image once, then start the servers together."""
    subprocess.run(["docker", "pull", "--quiet", IMAGE], check=True)
    for run in [subprocess.Popen(docker_run(lane)) for lane in range(1, lanes + 1)]:
        if run.wait():
            raise SystemExit(f"docker run failed: {run.args}")


def wait_ready(lane, within=READY_SECONDS):
    """The entrypoint's own setup listens on its socket only: a connection by TCP is the final server."""
    import psycopg

    end = time.monotonic() + within
    while True:
        try:
            psycopg.connect(server(lane) + "/postgres", connect_timeout=5).close()
            return
        except psycopg.OperationalError as error:
            if time.monotonic() > end:
                raise SystemExit(f"{container(lane)} does not answer after {within} s: {error}")
            time.sleep(0.2)


def environment(part, lane, lanes):
    """The lane's variables: its bases on its own server, its container, its temporary folder."""
    suite = part.partition("-")[0]
    made = subprocess.run(
        [sys.executable, str(HERE / "test_databases.py"), "--suite", suite, "--part", part, "--lane", f"{lane}/{lanes}", server(lane)],
        capture_output=True, text=True)
    if made.returncode:
        raise SystemExit(f"lane {lane}: {made.stderr}")
    # Short: a socket's path holds 107 characters.
    tmp = tempfile.mkdtemp(prefix=f"lane{lane}-", dir="/tmp")
    return {**os.environ, **dict(line.split("=", 1) for line in made.stdout.splitlines()),
            "VEGA_V2_PG_CONTAINER": container(lane), "TMPDIR": tmp}


def command(part, lane, lanes):
    script = "api_suites.py" if part.startswith("api") else "python_suites.py"
    return [sys.executable, str(HERE / script), part, "--lane", f"{lane}/{lanes}"]


def run(part, lanes=LANES):
    started = time.monotonic()
    running = {}
    for lane in range(1, lanes + 1):
        wait_ready(lane)
    print(f"{lanes} servers ready after {time.monotonic() - started:.1f} s", flush=True)
    for lane in range(1, lanes + 1):
        out = tempfile.TemporaryFile(mode="w+", errors="replace")
        env = environment(part, lane, lanes)
        running[lane] = (subprocess.Popen(command(part, lane, lanes), env=env, stdout=out, stderr=subprocess.STDOUT), out)
    failed = []
    while running:
        for lane, (process, out) in list(running.items()):
            if process.poll() is None:
                continue
            del running[lane]
            title = f"lane {lane}/{lanes} of {part}: {'ok' if process.returncode == 0 else f'exit {process.returncode}'}, {time.monotonic() - started:.0f} s"
            if process.returncode:
                failed.append((title, out))
            else:
                show(title, out)
        time.sleep(0.1)
    for title, out in failed:
        print(f"::error::{title}")
        show(title, out, folded=False)
    return 1 if failed else 0


def show(title, out, folded=True):
    out.seek(0)
    print(f"::group::{title}" if folded else title)
    print(out.read(), end="")
    out.close()
    if folded:
        print("::endgroup::")
    sys.stdout.flush()


if __name__ == "__main__":
    if sys.argv[1:] == ["start"]:
        start()
    elif len(sys.argv) == 2:
        sys.exit(run(sys.argv[1]))
    else:
        sys.exit("usage: lanes.py start | <part>")
