"""Freeze the review's pass xT and 10-action values, never the events.

uv run --with duckdb scripts/export-action-reference.py events_UCL.parquet
Inputs must contain the complete three UCL seasons preceding each edition.
"""

import json
import runpy
import sys
from pathlib import Path
from types import SimpleNamespace

import duckdb

base = Path(__file__).resolve().parent
models = runpy.run_path(str(base / "prepare-match-sequences.py"))
db = duckdb.connect()
events = sys.argv[1]
years = {
    int(s[:4]) for (s,) in db.execute(
        "SELECT DISTINCT season FROM read_parquet(?)", [events]
    ).fetchall()
}
reference = {}
for year in sorted(years):
    if not {year - 1, year - 2, year - 3} <= years:
        continue
    args = SimpleNamespace(events=events, season=f"{year}-{year + 1}")
    values = models["action_values"](db, args)
    grid = {}
    for (code, outcome, zone), value in sorted(values.items()):
        grid.setdefault(f"{code}:{int(outcome)}", [None] * 24)[int(zone)] = value
    reference[year] = {"surface": models["surface"](db, args), "values": grid}
if not reference:
    raise ValueError("No complete reference period")
output = base.parents[1] / "backend/api/src/action-reference.json"
output.write_text(json.dumps(reference, separators=(",", ":")) + "\n")
