"""Cards by referee and by 90 minutes."""
from vega.per90 import per90


def cards(matches: list[dict]) -> float:
    return round(per90(sum(m["yellow"] + m["red"] for m in matches), sum(m["minutes"] for m in matches)), 2)
