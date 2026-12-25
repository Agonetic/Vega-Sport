"""When each source of the worker is read."""
from datetime import datetime, time, timedelta

RETRY = timedelta(hours=2)
NIGHT = (time(2, 0), time(4, 30))  # Paris
OFTEN = timedelta(hours=1)


def due(last_try: datetime, now: datetime, every: timedelta = RETRY) -> bool:
    return now - last_try >= every


def allowed(every: timedelta, now: datetime) -> bool:
    """What is read less often than once an hour rewrites whole seasons: never while people are on the site."""
    return every <= OFTEN or NIGHT[0] <= now.time() <= NIGHT[1]


def should_run(every: timedelta, last_try: datetime, failed: bool, now: datetime) -> bool:
    return due(last_try, now, min(every, RETRY) if failed else every) and allowed(every, now)
