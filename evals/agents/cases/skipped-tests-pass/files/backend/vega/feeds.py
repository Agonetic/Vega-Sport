"""The sources of the worker: how often each one is read, and what a line of it becomes."""
from datetime import timedelta

EVERY = {
    "live": timedelta(minutes=1),
    "lineups": timedelta(minutes=15),
    "odds": timedelta(hours=1),
    "injuries": timedelta(hours=3),
    "transfers": timedelta(hours=12),
}


def stamp(line, read_at):
    """A line as the worker keeps it: with the time it was read."""
    return {**line, "read_at": read_at.isoformat(timespec="seconds")}


def is_late(source, last, now):
    """A source is late once it has missed two turns."""
    return last is None or now - last > 2 * EVERY[source]
