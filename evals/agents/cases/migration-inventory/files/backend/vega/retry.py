"""How long to wait before asking a source again."""
from __future__ import annotations


def wait(attempt: int, base: float = 2.0, top: float = 300.0) -> float:
    return min(top, base * 2 ** max(0, attempt - 1))


def give_up(attempt: int, status: int | None) -> bool:
    if status is not None and 400 <= status < 500 and status != 429:
        return True
    return attempt >= 6
