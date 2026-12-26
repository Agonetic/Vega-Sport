"""Rates per 90 minutes. The site has the same two rules in services/per90.js."""
MIN_MINUTES = 900


def per90(value: float, minutes: int) -> float:
    return 90 * value / minutes if minutes else 0.0


def ranked(minutes: int) -> bool:
    return minutes >= MIN_MINUTES
