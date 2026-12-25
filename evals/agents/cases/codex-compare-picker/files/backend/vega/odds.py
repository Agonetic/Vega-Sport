"""Prices of the bookmakers, last one before kick-off."""
from datetime import datetime


def closing(prices: list[dict], kickoff: datetime) -> dict | None:
    before = [p for p in prices if p["at"] < kickoff]
    return max(before, key=lambda p: p["at"]) if before else None
