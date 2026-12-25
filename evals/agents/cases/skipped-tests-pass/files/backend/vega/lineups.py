"""The probable eleven, from the last ones."""
from collections import Counter


def probable(elevens, out=()):
    """The eleven players seen most often in the last line-ups, without those who are out."""
    seen = Counter(p for eleven in elevens for p in eleven if p not in out)
    return [p for p, _ in sorted(seen.items(), key=lambda x: (-x[1], x[0]))[:11]]


def sure(elevens, player):
    """Share of the last line-ups the player started, 0 to 1."""
    return round(sum(player in eleven for eleven in elevens) / len(elevens), 2) if elevens else 0
