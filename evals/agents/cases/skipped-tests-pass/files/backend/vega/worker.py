"""One round of the worker: read each source whose turn has come, and remember the try."""
import sys

from vega import feeds, store
from vega.schedule import RETRY


def log(text):
    print(text, file=sys.stderr)


def turn(last, failed, now):
    """The sources to read now. A source that failed waits for RETRY, not for its next turn."""
    out = []
    for source, every in feeds.EVERY.items():
        wait = min(every, RETRY) if source in failed else every
        if last.get(source) is None or now - last[source] >= wait:
            out.append(source)
    return out


def read_all(sources, read, now):
    done = {}
    for source in sources:
        try:
            done[source] = len(read(source))
            log(f"{now:%H:%M} {source}: {done[source]} lines")
        except OSError as error:
            done[source] = None
            log(f"{now:%H:%M} {source}: no answer ({error})")
    return done


def run(con, read, now):
    tries = store.last_tries(con)
    last = {source: store.when(at) for source, _, at in tries}
    failed = {source for source, lines, _ in tries if lines is None}
    done = read_all(turn(last, failed, now), read, now)
    for source, lines in done.items():
        store.save_try(con, source, lines, now)
    store.forget(con, now)
    return done
