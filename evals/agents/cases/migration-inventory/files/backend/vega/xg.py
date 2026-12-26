"""Chance that a shot is a goal, from where it is taken."""
import math

GOAL = 7.32


def angle(x: float, y: float) -> float:
    """Angle of the goal seen from the shot; x metres from the line, y metres from the middle."""
    return abs(math.atan2(y + GOAL / 2, x) - math.atan2(y - GOAL / 2, x))


def chance(x: float, y: float, header: bool = False) -> float:
    z = -1.6 + 2.1 * angle(x, y) - 0.09 * math.hypot(x, y) - (0.9 if header else 0)
    return 1 / (1 + math.exp(-z))
