"""What the worker's container says of its own start (infra/aws/worker.yaml, HealthCheck of WorkerTask).

The process carries a name while it starts, and another once its first round is done. The check reads that name and
fails on the first one only: whatever else it finds passes, so that it never stops a worker at work. Nothing is written
on the disk, which is read-only there. Failure modes: backend/tests/test_worker_startup.py.
"""

import threading

# 15 characters at most, the kernel's limit.
STARTING, STARTED = "vega-starting", "vega-worker"
# Alive that long, a worker is started whatever its first round does (its base is away, a long planning): about the time
# ECS itself waited before it had a check.
ALIVE_SECONDS = 170


class Startup:
    """Says that the process is starting, until done() or `after` seconds."""

    def __init__(self, path="/proc/self/comm", after=ALIVE_SECONDS):
        self._path, self._lock, self._over = path, threading.Lock(), False
        if self._say(STARTING):
            timer = threading.Timer(after, self.done)
            timer.daemon = True
            timer.start()

    def done(self):
        with self._lock:
            if not self._over:
                self._over = True
                self._say(STARTED)

    def _say(self, name):
        """False where a process has no such name to write (not Linux): the check then finds the name it was born with."""
        try:
            with open(self._path, "w", encoding="ascii") as handle:
                handle.write(name)
            return True
        except OSError:
            return False
