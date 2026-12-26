"""When each source of the worker is read."""
from datetime import datetime, time, timedelta

RETRY = timedelta(hours=2)
NIGHT = (time(2, 0), time(4, 30))  # Paris


def due(last_try: datetime, now: datetime) -> bool:
    return now - last_try >= RETRY


def allowed(now: datetime) -> bool:
    return NIGHT[0] <= now.time() <= NIGHT[1]


def should_run(last_try: datetime, now: datetime) -> bool:
    return due(last_try, now) and allowed(now)
