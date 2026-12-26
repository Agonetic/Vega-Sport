"""Season figures of the players, from their matches."""
from __future__ import annotations


def per_90(total: float, minutes: int) -> float | None:
    return round(90 * total / minutes, 2) if minutes >= 90 else None


def season_line(matches: list[dict]) -> dict:
    minutes = sum(m["minutes"] for m in matches)
    line = {"matches": sum(m["minutes"] > 0 for m in matches), "minutes": minutes}
    for stat in ("goals", "assists", "shots"):
        total = sum(m.get(stat) or 0 for m in matches)
        line[stat] = total
        line[f"{stat}_90"] = per_90(total, minutes)
    return line
