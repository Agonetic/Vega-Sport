"""One player, one name: accents and case do not count, initials are kept."""
import unicodedata


def folded(name: str) -> str:
    s = unicodedata.normalize("NFD", name)
    return "".join(c for c in s if not unicodedata.combining(c)).lower().strip()
