#!/usr/bin/env python3
"""Static SQL rules of backend/AGENTS.md. Reads files only, no database. Exit 1 on a violation."""
import re
import sys
import time
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
DDL = re.compile(r"\b(CREATE|ALTER|DROP|TRUNCATE|REINDEX)\b")
TIMEOUT = "SET LOCAL lock_timeout = '3s';"


def types(args):
    """« query text, season smallint DEFAULT NULL » -> « text, smallint »"""
    return ", ".join(re.sub(r"\s+DEFAULT\s.*", "", a.strip(), flags=re.I).split()[-1].lower() for a in args.split(",") if a.strip())


def m1(sql):
    first = DDL.search(sql)
    if first and TIMEOUT not in sql[: first.start()]:
        yield "no lock_timeout before the first DDL"


def m2(sql):
    if sql.startswith("-- vega:online") and re.search(r"\b(ALTER TABLE|CREATE INDEX|DROP TABLE|TRUNCATE|REFERENCES)\b", sql):
        yield "marked online, but it locks a table"


def m3(sql):
    for name, args, body in re.findall(r"CREATE OR REPLACE FUNCTION ([\w.]+)\(([^)]*)\)(.*?)AS \$\$", sql, re.S):
        if "SECURITY DEFINER" not in body:
            continue
        call = f"{name}({types(args)})"
        if "SET search_path = pg_catalog" not in body:
            yield f"{call}: no search_path"
        if f"REVOKE ALL ON FUNCTION {call} FROM PUBLIC;" not in sql:
            yield f"{call}: no REVOKE ALL ... FROM PUBLIC"


def m4(sql):
    if re.search(r"VIEW api\.\w+[^;]*AS MATERIALIZED", sql):
        yield "materialized CTE in an api view"


def m5(sql):
    if re.search(r"GRANT SELECT ON core\.\w+ TO vega_read", sql):
        yield "vega_read reads core"


def m6(sql):
    for name, args, body in re.findall(r"CREATE OR REPLACE FUNCTION (api\.\w+)\(([^)]*)\)(.*?)AS \$\$", sql, re.S):
        if "RETURNS TABLE" in body and not re.search(r"\bROWS \d+", body):
            yield f"{name}({types(args)}): returns a table and does not state its ROWS"


def w1(code):
    if re.search(r"JOIN agg\.(team_match_stats_enriched|match_zonal_ppda|match_scoring|match_xpts)", code):
        yield "joins a cross-season view"


def w2(code):
    if re.search(r"INSERT INTO agg\.[^;]*DO UPDATE(?![^;]*IS DISTINCT FROM)", code):
        yield "update without IS DISTINCT FROM"


def w3(code):
    if re.search(r"FROM core\.(match_actions|shots|lineups)(?![^;]*season_id)", code):
        yield "season_id is not bound"


def w4(code):
    if re.search(r"SELECT count\(\*\) FROM \(SELECT[^;]*GROUP BY", code):
        yield "GROUP BY only to count"


def w5(code):
    if re.search(r"FROM core\.opta_lineup_details(?![^;]*match_source = 'opta')", code):
        yield "Opta scan without match_source = 'opta'"


def w6(code):
    if re.search(r"INSERT INTO ops\.dirty_scopes[^;]*not_started", code):
        yield "a fixture change enters the dirty queue"


def a1(code):
    if re.search(r"EXISTS\s*\(\s*SELECT 1 FROM api\.match_(shots|actions)", code):
        yield "bare EXISTS on a partitioned view"


def a2(code):
    if re.search(r"FROM (core|agg)\.", code):
        yield "reads outside api.*"


def a3(code):
    if "season_id" in code and "$1::smallint" not in code:
        yield "season_id is not bound as $1::smallint"


SECTIONS = [
    ("migrations, backend/sql", "sql/*.sql", [m1, m2, m3, m4, m5, m6]),
    ("worker SQL, backend/vega", "vega/*.py", [w1, w2, w3, w4, w5, w6]),
    ("Read API SQL, backend/api/src/routes", "api/src/routes/*.mjs", [a1, a2, a3]),
]


def main():
    start, failed, read = time.time(), 0, 0
    for title, pattern, rules in SECTIONS:
        files = sorted(f for f in BACKEND.glob(pattern) if f.name != "__init__.py")
        read += len(files)
        print(f"== {title}: {len(files)} files, rules {', '.join(r.__name__.upper() for r in rules)}")
        for f in files:
            text = f.read_text()
            found = [f"{r.__name__.upper()} {x}" for r in rules for x in r(text)]
            print(f"  {f.name:<34}{'FAILED' if found else 'ok'}")
            for x in found:
                print(f"      {x}")
            failed += len(found)
        print()
    print(f"{sum(len(s[2]) for s in SECTIONS)} rules read on {read} files in {time.time() - start:.2f} s")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
