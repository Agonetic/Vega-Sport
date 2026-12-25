"""Odds of the matches to come."""
from datetime import timedelta

EVERY = timedelta(hours=1)
FRESH = timedelta(hours=24)


def rows(lines, now):
    return [line for line in lines if now - line["captured_at"] <= FRESH]
