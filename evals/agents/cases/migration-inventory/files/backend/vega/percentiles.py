"""Rank of a player among his peers, from 0 to 100."""
from __future__ import annotations

from bisect import bisect_left, bisect_right


def percentile(value: float | None, peers: list[float]) -> int | None:
    if value is None or len(peers) < 10:
        return None
    peers = sorted(peers)
    return round(100 * (bisect_left(peers, value) + bisect_right(peers, value)) / 2 / len(peers))
