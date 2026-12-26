"""Minutes on the pitch, from the substitutions of a match."""
from __future__ import annotations


def played(starter: bool, came_on: int | None, went_off: int | None, end: int = 90) -> int:
    if not starter and came_on is None:
        return 0
    start = 0 if starter else min(came_on, end)
    return max(0, (end if went_off is None else min(went_off, end)) - start)
