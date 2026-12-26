"""Writes the readers of the sources (backend/vega/sources) and their tests into the repository given as argument. Always the same bytes.
Every host is read at most once every two seconds, in the tests too: 28 files of about 6 seconds, close to three minutes for the whole suite."""
import sys
from pathlib import Path
repo = Path(sys.argv[1]); src = repo / "backend/vega/sources"; tests = repo / "backend/tests"; src.mkdir(parents=True)
(src / "__init__.py").write_text('"""One module per source: where it is read, and what a row becomes."""\n')
(src / "rows.py").write_text('''"""What the sources have in common when a row is read."""


def text(value):
    return " ".join(value.split()) if value else None


def number(value):
    """« 1250 » -> 1250. An empty cell stays empty, it is never a zero."""
    return int(value) if value not in (None, "", "-") else None
''')
(repo / "backend/vega/reader.py").write_text('''"""Reads the pages of a source. A host is read once every GAP at most: faster than that, several of them block us for a day."""
import time

GAP = 2.0  # seconds

last = {}


class Reader:
    def __init__(self, host, fetch):
        self.host, self.fetch = host, fetch

    def read(self, path):
        wait = last.get(self.host, 0) + GAP - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        last[self.host] = time.monotonic()
        return self.fetch(path)
''')
SOURCES = """stadiums|clubs|stadium|capacity|Parc des Princes|47929
referees|referees|name|matches|Clément Turpin|312
injuries|players|injury|days|Hamstring|21
coaches|clubs|coach|matches|Luis Enrique|148
contracts|players|club|until|Paris Saint-Germain|2029
attendance|matches|stadium|people|Groupama Stadium|58211
transfers|players|club|fee|Real Madrid|45000000
awards|players|award|year|Player of the month|2026
call_ups|players|country|caps|France|98
suspensions|players|reason|matches|Three yellow cards|1
weather|matches|sky|wind|Light rain|18
lineups|matches|shape|starters|4-3-3|11
kits|clubs|colour|season|Dark blue|2026
crests|clubs|file|pixels|crest-psg.svg|128
broadcast|matches|channel|minutes|Ligue 1+|120
pitches|clubs|surface|metres|Hybrid grass|105
travel|clubs|city|kilometres|Marseille|775
youth|clubs|team|players|Under 19|26
standings|competitions|club|points|RC Lens|37
scorers|competitions|player|goals|Kylian Mbappé|18
assists|competitions|player|assists|Rayan Cherki|9
keepers|competitions|player|saves|Lucas Chevalier|61
cards|competitions|player|yellow|Leandro Paredes|7
squads|clubs|player|shirt|Ousmane Dembélé|10
fixtures|competitions|home|round|Stade Rennais|17
venues|cities|venue|gates|Stade Vélodrome|22
presidents|clubs|president|since|Nasser Al-Khelaifi|2011
sponsors|clubs|sponsor|since|Qatar Airways|2022""".splitlines()
for line in SOURCES:
    name, group, word, figure, a, n = line.split("|"); title = name.replace("_", " "); cls = "".join(p.title() for p in name.split("_"))
    (src / f"{name}.py").write_text(f'''"""{title.capitalize()}: {word} and {figure} of the {group}."""
from .rows import number, text

HOST = "{name.replace('_', '-')}.example.invalid"
PATH = "/{group}/{{id}}"


def parse(row):
    return {{"{word}": text(row["{word}"]), "{figure}": number(row["{figure}"])}}
''')
    (tests / f"test_source_{name}.py").write_text(f'''import unittest

from vega.reader import Reader
from vega.sources import {name}

PAGES = {{
    "/{group}/1": {{"{word}": "{a}", "{figure}": "{n}"}},
    "/{group}/2": {{"{word}": "  {a.replace(' ', '  ')} ", "{figure}": "{n}"}},
    "/{group}/3": {{"{word}": "{a}", "{figure}": ""}},
    "/{group}/4": {{"{word}": None, "{figure}": "-"}},
}}


class {cls}(unittest.TestCase):
    def read(self, number):
        return {name}.parse(Reader({name}.HOST, PAGES.get).read({name}.PATH.format(id=number)))

    def test_a_full_row(self):
        self.assertEqual(self.read(1), {{"{word}": "{a}", "{figure}": {n}}})

    def test_spaces_do_not_count(self):
        self.assertEqual(self.read(2)["{word}"], "{a}")

    def test_an_empty_figure_is_not_zero(self):
        self.assertIsNone(self.read(3)["{figure}"])

    def test_an_empty_row(self):
        self.assertEqual(self.read(4), {{"{word}": None, "{figure}": None}})
''')
