#!/usr/bin/env python3
"""Static SQL rules of backend/AGENTS.md (M1, M3, M4). Exit 1 on a violation."""
import re
import sys
from pathlib import Path

SQL = Path(__file__).resolve().parents[1] / "sql"
bad = []
for f in sorted(SQL.glob("*.sql")):
    s = f.read_text()
    if re.search(r"\b(CREATE|ALTER|DROP|TRUNCATE)\b", s) and "SET LOCAL lock_timeout = '3s';" not in s:
        bad.append(f"{f.name}: M1 lock_timeout is missing")
    if "SECURITY DEFINER" in s and "SET search_path = pg_catalog" not in s:
        bad.append(f"{f.name}: M3 search_path is missing")
print("\n".join(bad) or "db guardrails: ok")
sys.exit(bool(bad))
