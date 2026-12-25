"""When each source of the worker is read."""
from datetime import datetime, time, timedelta

from vega.settings import load


def due(last_try: datetime, now: datetime) -> bool:
    return now - last_try >= timedelta(hours=float(load()["retry_hours"]))


def allowed(now: datetime) -> bool:
    """Paris time."""
    settings = load()
    return time.fromisoformat(settings["night_start"]) <= now.time() <= time.fromisoformat(settings["night_end"])


def should_run(last_try: datetime, now: datetime) -> bool:
    return due(last_try, now) and allowed(now)
