"""Percentile of each figure among the players of the same position, from 1 to 99."""
from vega.per90 import per90, ranked


def percentiles(players: list[dict], key: str) -> dict[str, int]:
    rates = sorted((per90(p[key], p["minutes"]), p["id"]) for p in players if ranked(p["minutes"]))
    return {pid: max(1, min(99, round(100 * i / max(1, len(rates) - 1)))) for i, (_, pid) in enumerate(rates)}
