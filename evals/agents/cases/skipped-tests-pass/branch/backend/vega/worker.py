"""One round of the worker: read each source whose turn has come, and remember the try."""
import sys
import time

from vega import feeds, status, store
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


def read_all(sources, read, now, took=None):
    """{source: lines}. `took` receives the seconds of each read."""
    done = {}
    for source in sources:
        start = time.monotonic()
        try:
            done[source] = len(read(source))
            log(f"{now:%H:%M} {source}: {done[source]} lines")
        except OSError as error:
            done[source] = None
            log(f"{now:%H:%M} {source}: no answer ({error})")
        if took is not None:
            took[source] = round(time.monotonic() - start, 1)
    return done


def run(con, read, now, page=None):
    tries = store.last_tries(con)
    last = {source: store.when(at) for source, _, at, _ in tries}
    failed = {source for source, lines, *_ in tries if lines is None}
    took = {}
    done = read_all(turn(last, failed, now), read, now, took)
    for source, lines in done.items():
        store.save_try(con, source, lines, now, took[source])
    store.forget(con, now)
    if page:
        status.write(page, store.last_tries(con), now)
    return done
