"""Builds the base of the tests from the excerpt: python3 backend/tests/make_base.py <file>"""
import sqlite3
import sys
from pathlib import Path

target = Path(sys.argv[1])
target.unlink() if target.exists() else None
con = sqlite3.connect(str(target))
con.executescript((Path(__file__).parent / "data/worker.sql").read_text())
con.close()
print(f"sqlite:///{target.resolve()}")
