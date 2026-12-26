"""Bookmakers' odds of the coming matches. The source is read every six hours: a match has several rows in core.market_odds."""
from __future__ import annotations

from datetime import datetime, timedelta

EVERY = timedelta(hours=6)


def due(captured_at: datetime | None, now: datetime, kickoff_at: datetime) -> bool:
    if now >= kickoff_at:
        return False
    return captured_at is None or now - captured_at >= EVERY


def valid(home: float, draw: float, away: float) -> bool:
    """A real set of odds always keeps a margin for the bookmaker."""
    return min(home, draw, away) > 1 and 1 < 1 / home + 1 / draw + 1 / away < 1.25
