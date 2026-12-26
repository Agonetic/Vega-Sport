"""Chances of the home side while the match is played: one row per minute, written to api.match_forecast."""
from vega.elo import expected


def minute_by_minute(elo: tuple[float, float], goals: list[dict], minutes: int) -> list[dict]:
    """goals: [{"minute": 23, "side": "home"}]. minutes: length of the match without added time."""
    base, rows = expected(*elo), []
    for minute in range(0, minutes + 1):
        lead = sum(1 if g["side"] == "home" else -1 for g in goals if g["minute"] <= minute)
        left = (minutes - minute) / minutes
        rows.append({"minute": minute, "home": round(min(1.0, max(0.0, base * left + (0.5 + lead / 2) * (1 - left))), 3)})
    return rows
