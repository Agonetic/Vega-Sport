"""Matches a player misses after cards."""

YELLOWS = 5


def misses(yellows: int, red: bool, second_yellow: bool = False) -> int:
    if second_yellow:
        return 1
    return (2 if red else 0) + (1 if yellows and yellows % YELLOWS == 0 else 0)
