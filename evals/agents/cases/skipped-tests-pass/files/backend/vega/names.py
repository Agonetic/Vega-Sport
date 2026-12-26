"""The same player under the names of two providers."""
import re
import unicodedata


def plain(name):
    text = unicodedata.normalize("NFD", name.lower())
    return re.sub(r"[^a-z ]", "", "".join(c for c in text if not unicodedata.combining(c))).strip()


def same(one, other):
    """« K. Mbappé » and « Kylian Mbappe » are one player: same last word, same first letter."""
    a, b = plain(one).split(), plain(other).split()
    return bool(a and b) and a[-1] == b[-1] and a[0][0] == b[0][0]


def match(names, known):
    """{name: id}, only where exactly one known player fits."""
    out = {}
    for name in names:
        found = [pid for pid, other in known.items() if same(name, other)]
        if len(found) == 1:
            out[name] = found[0]
    return out
