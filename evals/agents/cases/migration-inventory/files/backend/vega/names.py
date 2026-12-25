"""Names of players and clubs as the sources write them."""
import re
import unicodedata


def key(name: str) -> str:
    plain = "".join(c for c in unicodedata.normalize("NFD", name) if not unicodedata.combining(c))
    return re.sub(r"[^a-z0-9]+", " ", plain.lower()).strip()


def same(a: str, b: str) -> bool:
    """One name may hold more words than the other: « Kylian Mbappé Lottin »."""
    x, y = set(key(a).split()), set(key(b).split())
    return min(len(x), len(y)) >= 2 and (x <= y or y <= x)
