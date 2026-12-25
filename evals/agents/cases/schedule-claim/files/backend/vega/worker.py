"""The loop of the worker: once a minute, read each source whose turn has come."""
from vega import lineups, odds, open_matchday, schedule

SOURCES = {"lineups": lineups, "odds": odds, "open_matchday": open_matchday}


def tick(tries, now):
    """The sources to read now. `tries`: source -> (time of the last try, did it fail)."""
    return [name for name, source in SOURCES.items() if schedule.should_run(source.EVERY, *tries[name], now)]
