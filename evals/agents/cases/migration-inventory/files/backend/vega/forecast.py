"""Chances of a match from the goals each side should score."""
from math import exp, factorial


def _poisson(mean: float, n: int) -> float:
    return exp(-mean) * mean**n / factorial(n)


def chances(home: float, away: float, top: int = 10) -> tuple[float, float, float]:
    grid = [(h, a, _poisson(home, h) * _poisson(away, a)) for h in range(top + 1) for a in range(top + 1)]
    total = sum(p for *_, p in grid)
    win = sum(p for h, a, p in grid if h > a) / total
    draw = sum(p for h, a, p in grid if h == a) / total
    return win, draw, 1 - win - draw
