"""Static PostgreSQL 18 / RDS anti-slop guardrails (ci.yml, zero DB required).

Enforces the rules documented in `backend/AGENTS.md`:
  Migrations (M1..M6) — on new numbered SQL files above baseline:
    M1  DDL migrations must declare a positive bounded `SET [LOCAL] lock_timeout` (1ms..10s) before the first DDL.
    M2  `-- vega:online` migrations must not run blocking DDL on pre-existing tables/indexes/triggers;
        `-- vega:brief-lock` ones only what the previous code survives and holds a lock for an instant.
    M3  `SECURITY DEFINER` functions must pin a safe `SET search_path` (`pg_catalog` / `pg_catalog, pg_temp` / `''`),
        revoke `PUBLIC`, and grant `EXECUTE` to an application role (triggers exempt; live PG 18 catalog also checked).
    M4  `CREATE [OR REPLACE] VIEW api.*` must not contain `AS MATERIALIZED` (blocks partition pruning).
    M5  Keep core and ml_shadow private from vega_read and PUBLIC. Among ML roles, only the evaluator may read odds or outcomes.
    M6  A new core or ops table that grants vega_collect less than its default rights must revoke them first.

  Worker / Calculator / Models / Store SQL (W1..W6):
    W1  `calculator.py` / `preview_insights.py` must not join unscoped cross-season `agg.*` views
        (`agg.team_match_stats_enriched`, `agg.match_zonal_ppda`) or query `agg.match_scoring`/`agg.match_xpts`
        without both `season_id` and `match_id` predicates.
    W2  Every `INSERT INTO agg.* ... ON CONFLICT ... DO UPDATE SET` must guard updates with
        `WHERE ... IS DISTINCT FROM` (or `_distinct_guard(...)`) to avoid no-op MVCC churn.
    W3  Every query reading a partitioned `core.*` table must constrain `season_id` in its own CTE/UNION scope.
    W4  `probable._sheets_signature()` must not use `GROUP BY` (streaming scalar aggregates only).
    W5  `core.opta_lineup_details` probes must gate on `match_source = 'opta'`.
    W6  `Store._save_matches_once()` must gate `self._dirty(...)` on `moved` / `linked_opta_match` / `finished` / `awarded`.

  Read API SQL (A1..A3) — `backend/api/src/**/*.mjs`:
    A1  No bare `EXISTS(SELECT 1 FROM api.match_shots|api.match_actions)` — use `LEFT JOIN LATERAL (... LIMIT 1)`.
    A2  Read API must query `api.*` only, never `core.*` or `agg.*` directly.
    A3  `home.mjs` `homeVersion()` must keep `peekEditions`, `returnMeta`, and `$1::smallint` partition pruning.
"""

from __future__ import annotations

import ast
import re
import sys
from collections import Counter
from collections.abc import Iterable, Iterator
from dataclasses import dataclass
from functools import lru_cache
from hashlib import sha256
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]

# Numbered migrations enforced by M1..M6 (older deployed files are immutable history).
MIGRATION_BASELINES: tuple[tuple[str, int], ...] = (
    ("backend/sql", 225),
    ("backend/account/sql", 5),
    ("backend/panna/sql", 6),
)

ONLINE_MARKER_RE = re.compile(r"^\s*--\s*vega:online\b", re.M)
BRIEF_MARKER_RE = re.compile(r"^\s*--\s*vega:brief-lock\b", re.M)
DDL_RE = re.compile(r"\b(?:CREATE|ALTER|DROP|TRUNCATE|REINDEX)\b", re.I)
LOCK_TIMEOUT_STMT_RE = re.compile(
    r"\bSET\s+(?:LOCAL\s+|SESSION\s+)?lock_timeout\s*(?:=|\bTO\b)\s*(?:'([^']*)'|([0-9]+[a-z]*|DEFAULT)\b)",
    re.I,
)
MAX_LOCK_TIMEOUT_MS = 10_000

_ZERO_ODDS_GROUPS = frozenset({
    "vega_ml_inference", "vega_ml_writer", "vega_ml_release_admin", "vega_ml_observation_collector",
    "vega_ml_receipt_verifier", "vega_ml_collector",
})
# migrate.ensure_logins grants each service exactly one group. Even the
# evaluator login gets its odds privileges only through that group. Keep this
# checker independent of psycopg and verify the names against migrate.ML_LOGINS.
_ML_SERVICE_LOGINS = frozenset(group.replace("vega_", "vega_v2_", 1)
                               for group in _ZERO_ODDS_GROUPS | {"vega_ml_evaluator"})
ZERO_ODDS_ROLES = _ZERO_ODDS_GROUPS | _ML_SERVICE_LOGINS
PROTECTED_ROLES = ZERO_ODDS_ROLES | {"vega_ml_evaluator", "vega_read", "public"}
PRIVATE_SCHEMAS = frozenset({"core", "ml_shadow"})
EVALUATOR_ONLY = frozenset({
    "core.match_odds",
    "core.market_odds",
    "core.footballdata_matches",
    "ml_shadow.match_outcomes",
    "ml_shadow.forecast_benchmark_odds",
    "ml_shadow.forecast_benchmark_predictions",
    "ml_shadow.forecast_evaluations",
})

UNSCOPED_AGG_VIEWS = (
    "agg.team_match_stats_enriched",
    "agg.match_zonal_ppda",
)

SCOPED_AGG_VIEWS_RE = re.compile(
    r"\b(?:FROM|JOIN)\s+agg\.(match_scoring|match_xpts)\b(?:\s+(?:AS\s+)?([a-z_][a-z0-9_]*))?",
    re.I,
)

PARTITIONED_CORE_RE = re.compile(
    r"\b(?:FROM|JOIN)\s+core\.(match_actions|match_events|match_momentum|shots|lineups|lineup_players|"
    r"opta_lineup_details|opta_player_xmetrics|opta_player_match_extra|opta_shot_aggregates|"
    r"team_heatmaps|team_match_stats|team_match_advanced|player_heatmaps|player_match_stats|"
    r"player_match_advanced|player_match_half_stats|player_physical_match|"
    r"pass_network_edges|pass_network_nodes|pass_network_teams)\b(?:\s+(?:AS\s+)?([a-z_][a-z0-9_]*))?",
    re.I,
)

SQL_CLAUSE_KEYWORDS = frozenset({
    "where", "join", "left", "right", "inner", "outer", "full", "cross",
    "on", "using", "group", "order", "having", "limit", "offset", "union",
    "intersect", "except", "set", "returning", "fetch", "for", "window",
})

PG_IDENT = r'(?:"(?:[^"]|"")+"|[a-z_][a-z0-9_$]*)'
PG_QUAL_NAME = rf"(?:{PG_IDENT}\s*\.\s*)?{PG_IDENT}"
_PG_IDENT_RE = re.compile(PG_IDENT, re.I)

PG_TYPE_ALIASES = {
    "int": "integer",
    "int4": "integer",
    "int2": "smallint",
    "int8": "bigint",
    "bool": "boolean",
    "float4": "real",
    "float8": "double precision",
    "varchar": "character varying",
    "timestamptz": "timestamp with time zone",
    "timetz": "time with time zone",
}


@dataclass(frozen=True)
class Violation:
    rule: str
    path: str
    message: str

    def format(self) -> str:
        return f"[{self.rule}] {self.path}: {self.message}"


# ---------------------------------------------------------------------------
# Lightweight SQL / JS / Python helpers
# ---------------------------------------------------------------------------


def _parse_pg_duration_ms(raw: str) -> int | None:
    s = raw.strip().lower()
    m = re.fullmatch(r"(\d+)\s*(us|ms|s|min|h|d)?", s)
    if not m:
        return None
    num = int(m.group(1))
    unit = m.group(2) or "ms"
    if unit == "us":
        return num // 1000
    return num * {"ms": 1, "s": 1000, "min": 60_000, "h": 3_600_000, "d": 86_400_000}[unit]


def is_safe_search_path(raw_value: str) -> bool:
    """True only for PostgreSQL-safe SECURITY DEFINER search_path values: pg_catalog, (pg_catalog, pg_temp), or ''."""
    cleaned = raw_value.strip()
    if cleaned in ("''", '""'):
        return True
    parts = [p.strip().strip("'\"").lower() for p in cleaned.split(",")]
    return parts in (["pg_catalog"], ["pg_catalog", "pg_temp"], [""])


def _norm_ident(token: str) -> str:
    tok = token.strip()
    if len(tok) >= 2 and tok[0] == '"' and tok[-1] == '"':
        return tok[1:-1].replace('""', '"')
    return tok.lower()


def _norm_name(raw: str) -> str:
    parts = _PG_IDENT_RE.findall(raw)
    return ".".join(_norm_ident(p) for p in parts).lower() if parts else raw.strip().lower()


def _extract_paren_group(text: str, open_idx: int) -> tuple[str, int] | None:
    if open_idx >= len(text) or text[open_idx] != "(":
        return None
    depth, i, n = 0, open_idx, len(text)
    while i < n:
        ch = text[i]
        if ch in ("'", '"'):
            q = ch
            i += 1
            while i < n:
                if text[i] == q:
                    if i + 1 < n and text[i + 1] == q:
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth -= 1
            if depth == 0:
                return text[open_idx + 1 : i], i
        i += 1
    return None


def _split_top_level_commas(text: str) -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    depth, i, n = 0, 0, len(text)
    while i < n:
        ch = text[i]
        if ch in ("'", '"'):
            q = ch
            j = i + 1
            while j < n:
                if text[j] == q:
                    if j + 1 < n and text[j + 1] == q:
                        j += 2
                        continue
                    j += 1
                    break
                j += 1
            buf.append(text[i:j])
            i = j
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        elif ch == "," and depth == 0:
            parts.append("".join(buf))
            buf = []
            i += 1
            continue
        buf.append(ch)
        i += 1
    if buf:
        parts.append("".join(buf))
    return parts


def _normalize_func_arg_types(raw_params: str) -> tuple[str, ...]:
    """Normalize PostgreSQL function parameter list to canonical input argument types."""
    multi_word = (
        "double precision", "character varying", "timestamp with time zone",
        "timestamp without time zone", "time with time zone", "time without time zone",
        "bit varying",
    )
    out: list[str] = []
    for raw in _split_top_level_commas(raw_params):
        item = raw.strip()
        if not item:
            continue
        item = re.split(r"\bDEFAULT\b|=", item, maxsplit=1, flags=re.I)[0].strip()
        mode_m = re.match(r"^(IN|OUT|INOUT|VARIADIC)\s+", item, re.I)
        if mode_m:
            if mode_m.group(1).upper() == "OUT":
                continue
            item = item[mode_m.end() :].strip()
        low = re.sub(r"\s+", " ", item.lower())
        matched = next(
            (m.group(1) for mwt in multi_word if (m := re.search(rf"\b({re.escape(mwt)}(?:\s*\([^)]*\))?(?:\[\])*)\s*$", low))),
            None,
        )
        t = matched if matched is not None else (" ".join(item.split()[1:]) if len(item.split()) >= 2 else item.split()[0])
        t = re.sub(r"\s+", " ", t.strip().lower())
        arr = ""
        while t.endswith("[]"):
            arr += "[]"
            t = t[:-2].strip()
        t = re.sub(r"\([^)]*\)$", "", t).strip()
        out.append(PG_TYPE_ALIASES.get(t, t) + arr)
    return tuple(out)


def strip_sql_comments(sql: str) -> str:
    """Strip SQL -- and /* */ comments while preserving string literals and dollar-quoted blocks."""
    out: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        ch = sql[i]
        if ch in ("'", '"'):
            q = ch
            j = i + 1
            while j < n:
                if sql[j] == q:
                    if j + 1 < n and sql[j + 1] == q:
                        j += 2
                        continue
                    j += 1
                    break
                j += 1
            out.append(sql[i:j])
            i = j
        elif ch == "$":
            m = re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", sql[i:])
            if m:
                tag = m.group(0)
                end = sql.find(tag, i + len(tag))
                if end != -1:
                    out.append(sql[i : end + len(tag)])
                    i = end + len(tag)
                    continue
            out.append(ch)
            i += 1
        elif ch == "-" and i + 1 < n and sql[i + 1] == "-":
            j = sql.find("\n", i)
            if j == -1:
                break
            out.append("\n")
            i = j + 1
        elif ch == "/" and i + 1 < n and sql[i + 1] == "*":
            depth, j = 1, i + 2
            while j < n and depth > 0:
                if sql[j : j + 2] == "/*":
                    depth += 1
                    j += 2
                elif sql[j : j + 2] == "*/":
                    depth -= 1
                    j += 2
                else:
                    j += 1
            out.append(" ")
            i = j
        else:
            out.append(ch)
            i += 1
    return "".join(out)


def split_sql_statements(sql: str) -> list[str]:
    """Split SQL text on top-level semicolons outside quotes and dollar-quoted blocks."""
    stmts: list[str] = []
    buf: list[str] = []
    i, n = 0, len(sql)
    while i < n:
        ch = sql[i]
        if ch in ("'", '"'):
            q = ch
            j = i + 1
            while j < n:
                if sql[j] == q:
                    if j + 1 < n and sql[j + 1] == q:
                        j += 2
                        continue
                    j += 1
                    break
                j += 1
            buf.append(sql[i:j])
            i = j
        elif ch == "$":
            m = re.match(r"\$([A-Za-z_][A-Za-z0-9_]*)?\$", sql[i:])
            if m:
                tag = m.group(0)
                end = sql.find(tag, i + len(tag))
                if end != -1:
                    buf.append(sql[i : end + len(tag)])
                    i = end + len(tag)
                    continue
            buf.append(ch)
            i += 1
        elif ch == ";":
            stmt = "".join(buf).strip()
            if stmt:
                stmts.append(stmt)
            buf = []
            i += 1
        else:
            buf.append(ch)
            i += 1
    tail = "".join(buf).strip()
    if tail:
        stmts.append(tail)
    return stmts


def strip_js_and_sql_comments(source: str) -> str:
    """Strip JS // and /* */ comments plus inline/trailing SQL -- comments inside JS template literals."""
    out: list[str] = []
    i, n = 0, len(source)
    while i < n:
        ch = source[i]
        if ch in ("'", '"'):
            q, j = ch, i + 1
            while j < n:
                if source[j] == "\\":
                    j += 2
                    continue
                if source[j] == q:
                    j += 1
                    break
                j += 1
            out.append(source[i:j])
            i = j
        elif ch == "`":
            j, brace_depth = i + 1, 0
            while j < n:
                c = source[j]
                if c == "\\":
                    j += 2
                    continue
                if brace_depth == 0 and c == "`":
                    break
                if c == "$" and j + 1 < n and source[j + 1] == "{":
                    brace_depth += 1
                    j += 2
                    continue
                if brace_depth > 0:
                    if c == "{":
                        brace_depth += 1
                    elif c == "}":
                        brace_depth -= 1
                j += 1
            out.append("`" + strip_sql_comments(source[i + 1 : j]) + ("`" if j < n else ""))
            i = j + 1
        elif ch == "/" and i + 1 < n and source[i + 1] == "/":
            j = source.find("\n", i)
            if j == -1:
                break
            out.append("\n")
            i = j + 1
        elif ch == "/" and i + 1 < n and source[i + 1] == "*":
            j = source.find("*/", i + 2)
            if j == -1:
                break
            out.append(" ")
            i = j + 2
        else:
            out.append(ch)
            i += 1
    return "".join(out)


@dataclass(frozen=True)
class _SqlLiteral:
    scope: str
    line: int
    text: str

    def fingerprint(self) -> str:
        return sha256(f"{self.scope}\0{self.text}".encode()).hexdigest()[:16]


def _extract_python_sql_literals(node: ast.AST) -> list[_SqlLiteral]:
    """Collect string constants and f-string templates (JoinedStr) without losing interpolated fragments."""
    found: list[_SqlLiteral] = []

    def _visit(cur: ast.AST, scope: str = "") -> None:
        if isinstance(cur, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
            scope = f"{scope}.{cur.name}" if scope else cur.name
        elif not scope and isinstance(cur, ast.Assign) and isinstance(cur.targets[0], ast.Name):
            scope = cur.targets[0].id
        if isinstance(cur, ast.JoinedStr):
            parts: list[str] = []
            for v in cur.values:
                if isinstance(v, ast.Constant) and isinstance(v.value, str):
                    parts.append(v.value)
                elif isinstance(v, ast.FormattedValue):
                    parts.append("{" + ast.unparse(v) + "}")
                    _visit(v.value, scope)
                else:
                    parts.append("{" + ast.unparse(v) + "}")
            found.append(_SqlLiteral(scope, cur.lineno, "".join(parts)))
            return
        if isinstance(cur, ast.Constant) and isinstance(cur.value, str):
            found.append(_SqlLiteral(scope, cur.lineno, cur.value))
            return
        for child in ast.iter_child_nodes(cur):
            _visit(child, scope)

    _visit(node)
    return found


def _find_function_node(tree: ast.AST, func_name: str) -> ast.FunctionDef | None:
    return next((n for n in ast.walk(tree) if isinstance(n, ast.FunctionDef) and n.name == func_name), None)


def _split_sql_scopes(clean_sql: str) -> list[str]:
    """Split a SQL query into isolated CTE bodies plus its outer statement using balanced parens."""
    with_m = re.match(r"^\s*WITH(?:\s+RECURSIVE)?\s+", clean_sql, re.I)
    if not with_m:
        return [clean_sql]
    scopes: list[str] = []
    pos = with_m.end()
    cte_head_re = re.compile(
        r"\s*[a-z_][a-z0-9_]*\s*(?:\([^)]*\)\s*)?AS\s+(?:(?:NOT\s+)?MATERIALIZED\s+)?\(",
        re.I | re.S,
    )
    while pos < len(clean_sql):
        m = cte_head_re.match(clean_sql, pos)
        if not m:
            break
        paren = _extract_paren_group(clean_sql, m.end() - 1)
        if paren is None:
            break
        body, end_idx = paren
        scopes.extend(_split_sql_scopes(body))
        pos = end_idx + 1
        comma_m = re.match(r"\s*,", clean_sql[pos:])
        if comma_m:
            pos += comma_m.end()
        else:
            break
    outer = clean_sql[pos:].strip()
    if outer:
        scopes.append(outer)
    return scopes if scopes else [clean_sql]


def _find_top_level_keyword(sql_text: str, keyword: str) -> int | None:
    kw, kw_len = keyword.upper(), len(keyword)
    depth, i, n = 0, 0, len(sql_text)
    while i < n:
        ch = sql_text[i]
        if ch in ("'", '"'):
            q = ch
            i += 1
            while i < n:
                if sql_text[i] == q:
                    if i + 1 < n and sql_text[i + 1] == q:
                        i += 2
                        continue
                    i += 1
                    break
                i += 1
            continue
        if ch == "(":
            depth += 1
        elif ch == ")":
            depth = max(0, depth - 1)
        elif depth == 0 and sql_text[i : i + kw_len].upper() == kw:
            before_ok = i == 0 or not (sql_text[i - 1].isalnum() or sql_text[i - 1] == "_")
            after_pos = i + kw_len
            after_ok = after_pos >= n or not (sql_text[after_pos].isalnum() or sql_text[after_pos] == "_")
            if before_ok and after_ok:
                return i
        i += 1
    return None


# ---------------------------------------------------------------------------
# Layer 1: New SQL migrations (M1..M6)
# ---------------------------------------------------------------------------


def _parse_roles(raw: str) -> set[str]:
    cleaned = re.sub(
        rf"(?:\s+WITH\s+GRANT\s+OPTION)?(?:\s+GRANTED\s+BY\s+{PG_IDENT})?(?:\s+(?:CASCADE|RESTRICT))?\s*$",
        "", raw, flags=re.I,
    )
    return {
        _norm_ident(re.sub(r"^\s*GROUP\s+", "", g, flags=re.I))
        for g in _split_top_level_commas(cleaned)
        if g.strip()
    }


# (grantee, relation) -> column (None for the whole table) -> granting migration.
_SelectGrants = dict[tuple[str, str], dict[str | None, str]]


def _select_columns(privileges: str) -> set[str | None]:
    columns: set[str | None] = set()
    for privilege in _split_top_level_commas(privileges):
        match = re.fullmatch(r"(?:SELECT|ALL(?:\s+PRIVILEGES)?)(?:\s*\((.*)\))?", privilege.strip(), re.I | re.S)
        if match:
            if match.group(1) is None:
                return {None}
            columns.update(_norm_ident(col) for col in _split_top_level_commas(match.group(1)))
    return columns


# None means the role/database default or a value we cannot prove statically.
# A migration runs in a transaction even without an explicit BEGIN.
_SearchPath = frozenset[str] | None
_PROTECTED_NAMES = {table.partition(".")[2] for table in EVALUATOR_ONLY}


def _path_names(raw: str) -> _SearchPath:
    names = set()
    for token in _split_top_level_commas(raw):
        token = token.strip()
        if re.fullmatch(r"'[a-z_][a-z0-9_$]*'", token, re.I):
            # SET quotes a string as one schema name, preserving its case.
            # set_config receives a list and folds its bare identifiers.
            name = token[1:-1]
        elif re.fullmatch(PG_IDENT, token, re.I) and token.upper() != "DEFAULT":
            name = _norm_ident(token)
        else:
            return None
        if name == "$user":
            return None
        names.add(name)
    return frozenset(names) or None


def _path_change(stmt: str, active: _SearchPath) -> tuple[bool, _SearchPath] | None:
    """Return (transaction-local, schemas) for statements changing search_path."""
    setting = re.fullmatch(
        r'SET\s+(?:(LOCAL|SESSION)\s+)?(?:"?search_path"?\s*(?:=|TO\b|(FROM\s+CURRENT\b))|SCHEMA\b)\s*(.*)',
        stmt, re.I | re.S)
    if setting:
        return (setting[1] or "").upper() == "LOCAL", active if setting[2] else _path_names(setting[3])
    if re.fullmatch(r'RESET\s+(?:"?search_path"?|ALL)|DISCARD\s+ALL', stmt, re.I):
        return False, None
    if re.match(r"^(?:SELECT|WITH|DO|CALL)\b", stmt, re.I):
        config = re.fullmatch(
            r"""SELECT\s+(?:pg_catalog\s*\.\s*)?set_config\s*\(\s*'search_path'\s*,\s*'([^']*)'\s*,\s*(true|false)\s*\)""",
            stmt, re.I | re.S)
        if config:
            return config[2].lower() == "true", _path_names(config[1])
        # A procedural command may change the path through SET SCHEMA,
        # dynamic SQL or a called routine. Never infer its postcondition.
        if re.match(r"^(?:DO|CALL)\b", stmt, re.I):
            return False, None
        # Conditional, computed or multiple settings cannot prove the path.
        if re.search(r'\b(?:set_config|RESET\s+ALL|(?:SET|RESET)\s+(?:(?:SESSION|LOCAL)\s+)?"?search_path)\b',
                     stmt, re.I):
            return False, None
    return None


def _block_acls(stmt: str) -> Iterator[str]:
    """Inspect direct ACLs and literal EXECUTE commands inside anonymous blocks."""
    literal = r"(\$(?:\w+)?\$)(.*?)\1|'((?:[^']|'')*)'"

    def unquote(match):
        return match[2] if match[1] else match[3].replace("''", "'")

    body = re.search(literal, stmt, re.S)
    if body:
        for part in split_sql_statements(strip_sql_comments(unquote(body))):
            command = re.search(r"\bEXECUTE\s+(?:" + literal + ")", part, re.I | re.S)
            sql = unquote(command) if command else part
            for statement in split_sql_statements(sql):
                if acl := re.search(r"\b(?:GRANT|REVOKE)\s+.*", statement, re.I | re.S):
                    yield acl[0]


def _acl_targets(targets: str, search_path: _SearchPath) -> tuple[set[str], set[str], set[str]]:
    """Return private-schema candidates, protected tables and unresolved names.

    A multi-schema path is not a precedence proof without the live catalog.
    Never apply an uncertain REVOKE to a known ACL, even for a unique basename.
    """
    bulk = re.match(r"^(?:ALL\s+(TABLES|SEQUENCES)\s+IN\s+)?SCHEMA\s+(.+)$", targets, re.I | re.S)
    if bulk:
        schemas = {_norm_ident(s) for s in _split_top_level_commas(bulk.group(2))}
        if (bulk.group(1) or "").upper() == "TABLES":
            return schemas, {t for t in EVALUATOR_ONLY if t.partition(".")[0] in schemas}, set()
        return schemas, set(), set()

    # The object type applies to the entire list, including any subsequent bare function names.
    if re.match(r"^(?:ALL|FUNCTION|PROCEDURE|ROUTINE|DOMAIN|TYPE)\s+", targets, re.I):
        return set(), set(), set()
    sequence = re.match(r"^SEQUENCE\s+", targets, re.I)
    objects = re.sub(r"^(?:TABLE|SEQUENCE)\s+", "", targets, flags=re.I)
    schemas, tables, ambiguous = set(), set(), set()
    for obj in _split_top_level_commas(objects):
        name = re.fullmatch(rf"(?:({PG_IDENT})\s*\.\s*)?({PG_IDENT})", obj.strip(), re.I)
        if not name:
            continue
        relation = _norm_ident(name[2])
        if name[1]:
            schema = _norm_ident(name[1])
        elif search_path and len(search_path) == 1:
            schema, = search_path
        else:
            if not search_path or search_path & PRIVATE_SCHEMAS or relation in _PROTECTED_NAMES:
                ambiguous.add(relation)
            continue
        schemas.add(schema)
        if not sequence:
            tables.add(f"{schema}.{relation}")
    return schemas, tables & EVALUATOR_ONLY, ambiguous


def _check_indirect_privileges(path: str, stmt: str) -> list[Violation] | None:
    """Keep protected groups isolated. Even a NOINHERIT edge can allow SET ROLE.

    Reject the edge itself, regardless of earlier/later grants to intermediaries.
    A membership/default REVOKE is safe and never cancels a direct table grant.
    Keep quoted identifiers intact when recognizing SQL keywords. Return None
    for ordinary object privileges so only those reach the table ACL replay.
    """
    tokens = _PG_IDENT_RE.findall(stmt)
    words = [token.upper() for token in tokens]
    if words[:3] == ["ALTER", "DEFAULT", "PRIVILEGES"]:
        if "REVOKE" in words or "GRANT" not in words or "TO" not in words:
            return []
        action = words.index("GRANT")
        # Without IN SCHEMA the default also applies in every private schema.
        schemas = PRIVATE_SCHEMAS
        if "IN" in words[:action]:
            schemas = schemas.intersection(_norm_ident(t) for t in tokens[words.index("IN") + 2:action])
        roles = PROTECTED_ROLES.intersection(_norm_ident(t) for t in tokens[words.index("TO") + 1:])
        if schemas or roles:
            return [Violation("M5", path, "Default privileges expose future objects through "
                              + ", ".join(sorted(schemas | roles)) + ". Use explicit object grants.")]
    elif "ON" in words:
        return None
    elif words[:1] == ["REVOKE"] and "FROM" in words:
        return []
    elif words[:1] == ["GRANT"] and "TO" in words:
        roles = PROTECTED_ROLES.intersection(_norm_ident(t) for t in tokens[1:])
        if roles:
            return [Violation("M5", path, "Unapproved role membership involving "
                              + ", ".join(sorted(roles)) + " violates ZERO-ODDS isolation.")]
    return []


# PostgreSQL does not require whitespace around quoted identifiers or
# punctuation. Keep quoted names (including escaped quotes) as single tokens.
_ACL_TOKEN = re.compile(rf"{PG_IDENT}|'(?:[^']|'')*'|[^\s]", re.I)


def _check_table_privileges(path_label: str, stmts: list[str], grants: _SelectGrants) -> list[Violation]:
    """Replay direct ACLs and reject indirect privilege paths at their boundary."""
    violations: list[Violation] = []
    session = active = None

    def checkpoint():
        return session, active, {k: v.copy() for k, v in grants.items()}, len(violations)

    transaction = checkpoint()
    savepoints = []
    for stmt in stmts:
        if change := _path_change(stmt, active):
            local, active = change
            if not local:
                session = active
        if re.match(r"^(?:BEGIN|START\s+TRANSACTION)\b", stmt, re.I):
            transaction = checkpoint()
            savepoints.clear()
        elif point := re.fullmatch(rf"SAVEPOINT\s+({PG_IDENT})", stmt, re.I):
            savepoints.append((_norm_ident(point[1]), checkpoint()))
        elif point := re.fullmatch(
                rf"(RELEASE|ROLLBACK(?:\s+(?:WORK|TRANSACTION))?\s+TO)\s+(?:SAVEPOINT\s+)?({PG_IDENT})", stmt, re.I):
            for i in reversed(range(len(savepoints))):
                name, saved = savepoints[i]
                if name == _norm_ident(point[2]):
                    if point[1].upper() == "RELEASE":
                        del savepoints[i:]
                    else:
                        session, active, prior, size = saved
                        grants.clear()
                        grants.update({k: v.copy() for k, v in prior.items()})
                        del violations[size:]
                        del savepoints[i+1:]
                    break
        elif re.match(r"^(?:COMMIT|END|ROLLBACK|ABORT)\b", stmt, re.I):
            if re.match(r"^(?:ROLLBACK|ABORT)\b", stmt, re.I):
                session, _, prior, size = transaction
                grants.clear()
                grants.update(prior)
                del violations[size:]
            active = session
            transaction = checkpoint()
            savepoints.clear()
        elif re.match(r"^DO\b", stmt, re.I):
            # A procedural block can branch. Inspect literal grants without
            # letting a conditional revoke cancel any surrounding grant.
            for acl in _block_acls(stmt):
                target = grants if acl.upper().startswith("GRANT") else {}
                violations.extend(_check_table_privileges(path_label, [acl], target))
        if not re.match(r"^(?:ALTER\s+DEFAULT\s+PRIVILEGES|GRANT|REVOKE)\b", stmt, re.I):
            continue
        stmt = " ".join(_ACL_TOKEN.findall(stmt))
        indirect = _check_indirect_privileges(path_label, stmt)
        if indirect is not None:
            violations.extend(indirect)
            continue
        acl = re.match(r"^(GRANT|REVOKE)\s+(.+?)\s+ON\s+(.+?)\s+(?:TO|FROM)\s+(.+)$", stmt, re.I | re.S)
        if not acl:
            continue
        action, privileges, targets, grantees = acl.groups()
        grant = action.upper() == "GRANT"
        roles = _parse_roles(grantees)
        schemas, tables, ambiguous = _acl_targets(targets, active)
        if ambiguous and (protected := roles & PROTECTED_ROLES):
            violations.append(Violation(
                "M5", path_label,
                f"Ambiguous search_path for {action.upper()} on "
                f"{', '.join(sorted({t for t in EVALUATOR_ONLY if t.partition('.')[2] in ambiguous} or ambiguous))} "
                f"involving {', '.join(sorted(protected))}. Schema-qualify the target.",
            ))
        if not grant and re.match(r"^GRANT\s+OPTION\s+FOR\b", privileges, re.I):
            continue  # Removing delegation rights leaves the underlying privilege in place.

        # Direct grants to the API (including through PUBLIC) are forbidden even for non-SELECT privileges.
        private = schemas & PRIVATE_SCHEMAS
        if grant and private:
            for role in sorted(roles & {"vega_read", "public"}):
                violations.append(Violation(
                    "M5", path_label,
                    f"Direct GRANT on `{'/'.join(sorted(private))}.*` to `{role}` violates split-role isolation.",
                ))

        columns = _select_columns(privileges)
        if not columns:
            continue
        for role in roles & ZERO_ODDS_ROLES:
            for table in tables:
                key = role, table
                if grant:
                    grants.setdefault(key, {}).update(dict.fromkeys(columns, path_label))
                elif None in columns:
                    # PostgreSQL revokes the corresponding column privileges with a table-wide revoke.
                    grants.pop(key, None)
                elif key in grants:
                    for column in columns:
                        grants[key].pop(column, None)
                    if not grants[key]:
                        del grants[key]
    return violations


# ADD COLUMN that neither reads nor rewrites the rows: a plain type, a constant default, no constraint but NOT NULL.
_BRIEF_TYPE = (rf"(?!(?:small|big)?serial\d?\b){PG_IDENT}(?:\s+(?:precision|varying))?(?:\s*\([\d\s,]+\))?"
               r"(?:\s+with(?:out)?\s+time\s+zone)?(?:\s*\[\s*\])*")
_BRIEF_DEFAULT = rf"DEFAULT\s+(?:'(?:[^']|'')*'|-?\d+(?:\.\d+)?|true|false)(?:\s*::\s*{_BRIEF_TYPE})?"
_BRIEF_ADD_RE = re.compile(
    rf"\s*ADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?(?!(?:CONSTRAINT|PRIMARY|UNIQUE|CHECK|FOREIGN|EXCLUDE)\b){PG_IDENT}\s+{_BRIEF_TYPE}"
    rf"(?:\s+NOT\s+NULL\s+{_BRIEF_DEFAULT}|\s+{_BRIEF_DEFAULT}(?:\s+NOT\s+NULL)?|\s+NULL)?\s*", re.I)
_BRIEF_STORAGE_RE = re.compile(r"\s*(?:RESET|SET)\s*\((?![^()]*\buser_catalog_table\b)[^()]*\)\s*", re.I)
_BRIEF_LOCK_TIMEOUT_RE = re.compile(r"\s*SET\s+LOCAL\s+lock_timeout\s*(?:=|\bTO\b)\s*'([^']*)'\s*", re.I)
MAX_BRIEF_LOCK_TIMEOUT_MS = 3_000
_NAME_END = r"(?![a-z0-9_$\"])"


@lru_cache(maxsize=None)
def _unique_indexes() -> frozenset[str]:
    """The unique indexes the migrations create, bare names: the previous code's ON CONFLICT may name their columns."""
    names = set()
    for path in sorted((ROOT / "backend/sql").glob("*.sql")):
        clean = strip_sql_comments(path.read_text(encoding="utf-8"))
        names.update(_norm_ident(m).lower() for m in re.findall(rf"\bCREATE\s+UNIQUE\s+INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?({PG_IDENT})\s+ON\b", clean, re.I))
    return frozenset(names)


def _brief_on_existing(stmt: str) -> set[str] | None:
    """What a statement on an existing table keeps its readers from (a table, an index), when `-- vega:brief-lock` takes
    it; None when it does not (docs/audits/2026-12-25/FAILURE_MODES_BRIEF_LOCK.md, BL8)."""
    alter = re.fullmatch(rf"\s*ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?({PG_QUAL_NAME})(?=\s)(.*)", stmt, re.I | re.S)
    if alter:
        stops = set()
        for action in _split_top_level_commas(alter[2]):
            if _BRIEF_ADD_RE.fullmatch(action):
                stops.add(_norm_name(alter[1]))
            elif not _BRIEF_STORAGE_RE.fullmatch(action):
                return None
        return stops
    drop = re.fullmatch(r"\s*DROP\s+INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+EXISTS\s+)?(.+?)(?:\s+RESTRICT)?\s*", stmt, re.I | re.S)
    if drop:
        names = [name.strip() for name in _split_top_level_commas(drop[1])]
        if not all(re.fullmatch(PG_QUAL_NAME, name, re.I) for name in names):  # CASCADE among them
            return None
        found = {_norm_name(name) for name in names}
        return None if {name.rsplit(".", 1)[-1] for name in found} & _unique_indexes() else found
    if re.match(r"\s*CREATE\s+(?:INDEX\s+(?!CONCURRENTLY\b)|TRIGGER\b)", stmt, re.I):
        return set()  # writers wait, readers do not
    return None


def _brief_lock_refusals(stmts: list[str], online: bool) -> Iterator[str]:
    """Why a migration may not carry `-- vega:brief-lock`. Only what is listed here is taken: the rest stops the worker."""
    if online:
        yield "a migration carries this mark or `-- vega:online`, not both."
    created: set[str] = set()
    stops_readers: set[str] = set()
    view = False
    for stmt in stmts:
        timeout = _BRIEF_LOCK_TIMEOUT_RE.fullmatch(stmt)
        if timeout:
            if not 0 < (_parse_pg_duration_ms(timeout[1]) or 0) <= MAX_BRIEF_LOCK_TIMEOUT_MS:
                yield "its lock_timeout is 3 s at most: a longer wait is taken for a file that lasts, and stops the worker at once."
            continue
        table = re.match(rf"\s*CREATE\s+(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?!IF\s+NOT\s+EXISTS\b)({PG_QUAL_NAME}){_NAME_END}(?:\s+PARTITION\s+OF\s+({PG_QUAL_NAME}))?", stmt, re.I)
        if table and (not table[2] or _norm_name(table[2]) in created):
            created.add(_norm_name(table[1]))
            continue
        on = re.match(rf"\s*(?:ALTER\s+TABLE\s+(?:ONLY\s+)?|INSERT\s+INTO\s+|CREATE\s+(?:UNIQUE\s+)?INDEX\s+{PG_IDENT}\s+ON\s+(?:ONLY\s+)?"
                      rf"|CREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\s+{PG_IDENT}\s.+?\bON\s+)({PG_QUAL_NAME}){_NAME_END}", stmt, re.I | re.S)
        attached = re.search(rf"\b(?:ATTACH|DETACH)\s+PARTITION\s+({PG_QUAL_NAME})", stmt, re.I)
        if on and _norm_name(on[1]) in created and (not attached or _norm_name(attached[1]) in created):
            continue
        revoke = re.fullmatch(r"\s*REVOKE\s.+?\sON\s+(?:TABLE\s+)?(.+?)\s+FROM\s+(.+?)\s*", stmt, re.I | re.S)
        if revoke and (revoke[2].upper() == "PUBLIC" or all(_norm_name(name) in created for name in _split_top_level_commas(revoke[1]))):
            continue
        if re.match(r"\s*(?:CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)|COMMENT\s+ON|GRANT)\b", stmt, re.I):
            continue
        if re.match(r"\s*CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\b", stmt, re.I):
            view = True
            continue
        stops = _brief_on_existing(stmt)
        if stops is None:
            yield f"it does not take this statement, which may break the running code or last: `{' '.join(stmt.split())[:100]}`. Write no mark: deploy.sh stops the worker first."
            continue
        stops_readers |= stops
    if len(stops_readers) > 1:
        yield f"one file keeps readers from one table: here {', '.join(sorted(stops_readers))}. A reader of two of them would be cancelled (deadlock): one file each."
    if stops_readers and view:
        yield "a view in the file that keeps readers from a table cancels the view's readers (deadlock): write the view in the next file, marked `-- vega:online`."


def _check_migration_text(path_label: str, raw_sql: str, grants: _SelectGrants) -> list[Violation]:
    violations: list[Violation] = []
    clean = strip_sql_comments(raw_sql)
    stmts = split_sql_statements(clean)

    # M1: Positive bounded lock_timeout (1ms..10s, non-zero) before the first DDL statement.
    # CREATE and TRUNCATE in a privilege list are not DDL.
    ddl_sql = ";".join(stmt for stmt in stmts if not re.match(r"^(?:GRANT|REVOKE)\b", stmt, re.I))
    ddl_match = DDL_RE.search(ddl_sql)
    if ddl_match:
        prior = list(LOCK_TIMEOUT_STMT_RE.finditer(ddl_sql[: ddl_match.start()]))
        effective_ms = (
            _parse_pg_duration_ms(prior[-1].group(1) if prior[-1].group(1) is not None else prior[-1].group(2))
            if prior
            else None
        )
        if effective_ms is None or effective_ms <= 0 or effective_ms > MAX_LOCK_TIMEOUT_MS:
            violations.append(
                Violation(
                    "M1",
                    path_label,
                    "DDL migration must declare a positive bounded `SET LOCAL lock_timeout = '3s';` (1ms..10s, non-zero) before the first DDL statement.",
                )
            )

    # M2: Strict `-- vega:online` contract (zero blocking locks on pre-existing tables/indexes).
    if ONLINE_MARKER_RE.search(raw_sql):
        created_tables: set[str] = set()
        created_indexes: set[str] = set()
        for stmt in stmts:
            # Deferred function/procedure bodies do not execute during migration.
            if re.match(r"^\s*CREATE\s+(?:OR\s+REPLACE\s+)?(?:FUNCTION|PROCEDURE)\b", stmt, re.I):
                continue

            create_m = re.match(
                rf"^\s*CREATE\s+(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE\s+(?!IF\s+NOT\s+EXISTS\b)({PG_QUAL_NAME})(?![a-z0-9_\"])",
                stmt,
                re.I,
            )
            new_tbl = _norm_name(create_m.group(1)) if create_m else None

            for pattern, desc in (
                (rf"\bALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:ONLY\s+)?({PG_QUAL_NAME})(?![a-z0-9_\"])", "ALTER TABLE"),
                (rf"\bCREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+NOT\s+EXISTS\s+)?(?:{PG_IDENT}\s+)?ON\s+(?:ONLY\s+)?({PG_QUAL_NAME})(?![a-z0-9_\"])", "blocking CREATE INDEX"),
                (rf"\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:CONSTRAINT\s+)?TRIGGER\b.+?\bON\s+({PG_QUAL_NAME})(?![a-z0-9_\"])", "CREATE TRIGGER"),
                (rf"\bDROP\s+TRIGGER\s+(?:IF\s+EXISTS\s+)?{PG_IDENT}\s+ON\s+({PG_QUAL_NAME})(?![a-z0-9_\"])", "DROP TRIGGER"),
            ):
                for m in re.finditer(pattern, stmt, re.I | re.S):
                    target = _norm_name(m.group(1))
                    if target not in created_tables:
                        violations.append(
                            Violation(
                                "M2",
                                path_label,
                                f"`-- vega:online` migration runs {desc} on pre-existing table `{target}`. Omit `-- vega:online` so deploy.sh stops the worker first.",
                            )
                        )

            idx_m = re.match(
                rf"^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:CONCURRENTLY\s+)?(?:IF\s+NOT\s+EXISTS\s+)?({PG_IDENT})\s+ON\s+(?:ONLY\s+)?({PG_QUAL_NAME})(?![a-z0-9_\"])",
                stmt,
                re.I,
            )
            if idx_m and _norm_name(idx_m.group(2)) in created_tables:
                iname = _norm_ident(idx_m.group(1)).lower()
                owner = _norm_name(idx_m.group(2))
                created_indexes.add(iname)
                if "." in owner:
                    created_indexes.add(f"{owner.split('.', 1)[0]}.{iname}")

            drop_idx_m = re.match(
                r"^\s*DROP\s+INDEX\s+(?!CONCURRENTLY\b)(?:IF\s+EXISTS\s+)?(.+?)(?:\s+(?:CASCADE|RESTRICT)\s*)?$",
                stmt,
                re.I | re.S,
            )
            if drop_idx_m:
                for raw_t in _split_top_level_commas(drop_idx_m.group(1)):
                    im = re.match(rf"^\s*({PG_QUAL_NAME})(?![a-z0-9_\"])", raw_t, re.I)
                    if im and _norm_name(im.group(1)) not in created_indexes:
                        violations.append(
                            Violation(
                                "M2",
                                path_label,
                                f"`-- vega:online` migration runs blocking `DROP INDEX` on pre-existing index `{_norm_name(im.group(1))}`. Omit `-- vega:online`.",
                            )
                        )

            for pattern, desc in (
                (r"^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+?)(?:\s+(?:CASCADE|RESTRICT)\s*)?$", "DROP TABLE"),
                (r"^\s*TRUNCATE\s+(?:TABLE\s+)?(.+?)(?:\s+(?:RESTART\s+IDENTITY|CONTINUE\s+IDENTITY|CASCADE|RESTRICT).*?)?$", "TRUNCATE"),
            ):
                mm = re.match(pattern, stmt, re.I | re.S)
                if mm:
                    for raw_t in _split_top_level_commas(mm.group(1)):
                        tm = re.match(rf"^\s*(?:ONLY\s+)?({PG_QUAL_NAME})(?![a-z0-9_\"])", raw_t, re.I)
                        if tm:
                            tgt = _norm_name(tm.group(1))
                            if tgt not in created_tables:
                                violations.append(
                                    Violation(
                                        "M2",
                                        path_label,
                                        f"`-- vega:online` migration runs {desc} on pre-existing table `{tgt}`. Omit `-- vega:online` so deploy.sh stops the worker first.",
                                    )
                                )
                            elif desc == "DROP TABLE":
                                created_tables.discard(tgt)

            if re.match(r"^\s*(?:CREATE\s+(?:(?:TEMP|TEMPORARY|UNLOGGED)\s+)?TABLE|ALTER\s+TABLE)\b", stmt, re.I):
                for m in re.finditer(rf"\b(?:PARTITION\s+OF|(?:ATTACH|DETACH)\s+PARTITION)\s+({PG_QUAL_NAME})(?![a-z0-9_\"])", stmt, re.I):
                    pt = _norm_name(m.group(1))
                    if pt not in created_tables:
                        violations.append(
                            Violation(
                                "M2",
                                path_label,
                                f"`-- vega:online` migration attaches/partitions pre-existing table `{pt}` (acquires ACCESS EXCLUSIVE lock). Omit `-- vega:online`.",
                            )
                        )
                allowed_refs = created_tables | ({new_tbl} if new_tbl else set())
                for m in re.finditer(rf"\bREFERENCES\s+({PG_QUAL_NAME})(?![a-z0-9_\"])", stmt, re.I):
                    rt = _norm_name(m.group(1))
                    if rt not in allowed_refs:
                        violations.append(
                            Violation(
                                "M2",
                                path_label,
                                f"`-- vega:online` migration adds FK `REFERENCES {rt}` onto pre-existing table `{rt}` (acquires SHARE ROW EXCLUSIVE lock). Use triggers or omit `-- vega:online`.",
                            )
                        )

            if new_tbl is not None:
                created_tables.add(new_tbl)

    if BRIEF_MARKER_RE.search(raw_sql):
        violations.extend(Violation("M2", path_label, f"`-- vega:brief-lock`: {why}") for why in _brief_lock_refusals(stmts, bool(ONLINE_MARKER_RE.search(raw_sql))))

    # M3: SECURITY DEFINER hygiene (safe SET search_path + REVOKE FROM PUBLIC + explicit GRANT EXECUTE).
    # Note: final effective privileges & search_path are also verified live against PG 18 in test_db_guardrails.py.
    revoked_exact: set[tuple[str, tuple[str, ...]]] = set()
    revoked_bare: set[str] = set()
    granted_exact: dict[tuple[str, tuple[str, ...]], set[str]] = {}
    granted_bare: dict[str, set[str]] = {}
    granted_schemas: dict[str, set[str]] = {}

    for stmt in stmts:
        rev_m = re.match(
            r"^\s*REVOKE\s+(?:ALL(?:\s+PRIVILEGES)?|EXECUTE)\s+ON\s+FUNCTION\s+(.+?)\s+FROM\s+(.+)$",
            stmt,
            re.I | re.S,
        )
        if rev_m and "public" in _parse_roles(rev_m.group(2)):
            for entry in _split_top_level_commas(rev_m.group(1)):
                nm = re.match(rf"^\s*({PG_QUAL_NAME})\s*(\(.*\))?\s*$", entry.strip(), re.I | re.S)
                if not nm:
                    continue
                rname = _norm_name(nm.group(1))
                if nm.group(2) is not None:
                    revoked_exact.add((rname, _normalize_func_arg_types(nm.group(2)[1:-1])))
                else:
                    revoked_bare.add(rname)
            continue

        gr_all = re.match(
            r"^\s*GRANT\s+(?:ALL(?:\s+PRIVILEGES)?|EXECUTE)\s+ON\s+ALL\s+(?:FUNCTIONS|ROUTINES)\s+IN\s+SCHEMA\s+(.+?)\s+TO\s+(.+)$",
            stmt,
            re.I | re.S,
        )
        if gr_all:
            roles = _parse_roles(gr_all.group(2))
            for s in _split_top_level_commas(gr_all.group(1)):
                if s.strip():
                    granted_schemas.setdefault(_norm_ident(s).lower(), set()).update(roles)
            continue

        gr_m = re.match(
            r"^\s*GRANT\s+(?:ALL(?:\s+PRIVILEGES)?|EXECUTE)\s+ON\s+FUNCTION\s+(.+?)\s+TO\s+(.+)$",
            stmt,
            re.I | re.S,
        )
        if gr_m:
            roles = _parse_roles(gr_m.group(2))
            for entry in _split_top_level_commas(gr_m.group(1)):
                nm = re.match(rf"^\s*({PG_QUAL_NAME})\s*(\(.*\))?\s*$", entry.strip(), re.I | re.S)
                if not nm:
                    continue
                gname = _norm_name(nm.group(1))
                if nm.group(2) is not None:
                    granted_exact.setdefault((gname, _normalize_func_arg_types(nm.group(2)[1:-1])), set()).update(roles)
                else:
                    granted_bare.setdefault(gname, set()).update(roles)

    overloads: dict[str, int] = {}
    for stmt in stmts:
        fm = re.match(rf"^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+({PG_QUAL_NAME})\s*\(", stmt, re.I)
        if fm:
            k = _norm_name(fm.group(1))
            overloads[k] = overloads.get(k, 0) + 1

    for stmt in stmts:
        fn_m = re.match(rf"^\s*CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+({PG_QUAL_NAME})\s*\(", stmt, re.I)
        if not fn_m:
            continue
        stmt_outer = re.sub(r"\$([A-Za-z_][A-Za-z0-9_]*|)\$.*?\$\1\$", " ", stmt, flags=re.S)
        stmt_outer = re.sub(r"\bAS\s+'(?:[^']|'')*'(?:\s*,\s*'(?:[^']|'')*')*", " AS ", stmt_outer, flags=re.I | re.S)
        if not re.search(r"\bSECURITY\s+DEFINER\b", stmt_outer, re.I):
            continue
        fn_name = _norm_name(fn_m.group(1))
        fn_schema = fn_name.split(".", 1)[0] if "." in fn_name else ""
        sp_matches = list(
            re.finditer(
                r"\bSET\s+search_path\s*(?:=|\bTO\b)\s*(.+?)(?=\s+(?:AS|SET|RESET|BEGIN|LANGUAGE|IMMUTABLE|STABLE|VOLATILE|STRICT|CALLED|RETURNS|SECURITY|PARALLEL|COST|ROWS|SUPPORT|LEAKPROOF|NOT|WINDOW|EXTERNAL)\b|$)",
                stmt_outer,
                re.I | re.S,
            )
        )
        if not sp_matches or not is_safe_search_path(sp_matches[-1].group(1)):
            violations.append(
                Violation(
                    "M3",
                    path_label,
                    f"SECURITY DEFINER function `{fn_name}` must declare a safe `SET search_path = pg_catalog` (or `pg_catalog, pg_temp` / `''`).",
                )
            )
        paren = _extract_paren_group(stmt_outer, fn_m.end() - 1)
        arg_sig = _normalize_func_arg_types(paren[0]) if paren else ()
        sig_str = ", ".join(arg_sig)
        has_revoke = (fn_name, arg_sig) in revoked_exact or (fn_name in revoked_bare and overloads.get(fn_name, 0) == 1)
        if not has_revoke:
            violations.append(
                Violation(
                    "M3",
                    path_label,
                    f"SECURITY DEFINER function `{fn_name}({sig_str})` must include `REVOKE ALL ON FUNCTION {fn_name}({sig_str}) FROM PUBLIC;`.",
                )
            )
        roles = set(granted_exact.get((fn_name, arg_sig), ())) | set(granted_schemas.get(fn_schema, ()))
        if overloads.get(fn_name, 0) == 1:
            roles |= granted_bare.get(fn_name, set())
        if "public" in roles:
            violations.append(Violation("M3", path_label, f"SECURITY DEFINER function `{fn_name}({sig_str})` must not GRANT EXECUTE to `PUBLIC`."))
        is_trigger = bool(re.search(r"\bRETURNS\s+(?:EVENT_)?TRIGGER\b", stmt_outer, re.I))
        if not is_trigger:
            app_roles = roles - {"public"}
            if not app_roles:
                violations.append(
                    Violation(
                        "M3",
                        path_label,
                        f"SECURITY DEFINER function `{fn_name}({sig_str})` must include `GRANT EXECUTE ON FUNCTION {fn_name}({sig_str}) TO <role>;`.",
                    )
                )
            elif fn_schema == "api" and "vega_read" not in app_roles:
                violations.append(Violation("M3", path_label, f"SECURITY DEFINER API function `{fn_name}({sig_str})` must grant `EXECUTE` to `vega_read`."))

    # M4: No WITH ... AS MATERIALIZED fence inside api.* views (breaks season_id partition pruning).
    for stmt in stmts:
        view_m = re.match(rf"^\s*CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+({PG_QUAL_NAME})(?![a-z0-9_\"])", stmt, re.I)
        if view_m and _norm_name(view_m.group(1)).startswith("api.") and re.search(r"\bAS\s+MATERIALIZED\b", stmt, re.I):
            violations.append(
                Violation(
                    "M4",
                    path_label,
                    f"View `{_norm_name(view_m.group(1))}` uses `AS MATERIALIZED`, blocking caller `season_id` partition pruning.",
                )
            )

    violations.extend(_check_table_privileges(path_label, stmts, grants))
    return violations


# What 017_roles.sql gives vega_collect by default on every new table of core and ops.
COLLECTOR_DEFAULT = frozenset({"SELECT", "INSERT", "UPDATE", "DELETE"})


@dataclass
class _CollectorRights:
    """On one table: the rights vega_collect holds, those its GRANTs name, those a file grants then takes back, on the
    whole table; and the file that spoke of it (None: nothing but the default, which is then what is meant)."""
    held: set[str]
    named: set[str]
    undone: set[str]
    source: str | None = None


def _table_rights(privileges: str) -> tuple[set[str], set[str]]:
    """Of the rights in COLLECTOR_DEFAULT, those named for the whole table and those named at all (some columns)."""
    whole, named = set(), set()
    for privilege in _split_top_level_commas(privileges):
        word = privilege.split()[0].upper()
        rights = COLLECTOR_DEFAULT if word == "ALL" else COLLECTOR_DEFAULT & {word}
        named |= rights
        if "(" not in privilege:
            whole |= rights
    return whole, named


def _replay_collector_rights(raw_sql: str, path_label: str, tables: dict[str, _CollectorRights]) -> None:
    """Replay, in order, what a migration does to vega_collect's rights on the tables of core and ops it creates or names."""
    for stmt in split_sql_statements(strip_sql_comments(raw_sql)):
        if made := re.match(rf"^CREATE\s+(?:UNLOGGED\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?({PG_QUAL_NAME})", stmt, re.I):
            if (table := _norm_name(made[1])).startswith(("core.", "ops.")):
                tables.setdefault(table, _CollectorRights(set(COLLECTOR_DEFAULT), set(), set()))
            continue
        if gone := re.match(r"^DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(.+?)(?:\s+(?:CASCADE|RESTRICT))?$", stmt, re.I | re.S):
            for table in _split_top_level_commas(gone[1]):
                tables.pop(_norm_name(table), None)
            continue
        in_block = re.match(r"^DO\b", stmt, re.I)
        for acl in _block_acls(stmt) if in_block else (stmt,):
            words = re.match(r"^(GRANT|REVOKE)\s+(.+?)\s+ON\s+(.+?)\s+(?:TO|FROM)\s+(.+)$", " ".join(_ACL_TOKEN.findall(acl)), re.I)
            if not words or "vega_collect" not in _parse_roles(words[4]):
                continue
            whole, named = _table_rights(words[2])
            bulk = re.match(r"^ALL\s+TABLES\s+IN\s+SCHEMA\s+(.+)$", words[3], re.I)
            if bulk:
                schemas = {_norm_ident(schema) for schema in _split_top_level_commas(bulk[1])}
                targets = [table for table in tables if table.partition(".")[0] in schemas]
            else:
                targets = [_norm_name(re.sub(r"^TABLE\s+", "", table, flags=re.I)) for table in _split_top_level_commas(words[3])]
            for table in filter(None, map(tables.get, targets)):
                if words[1].upper() == "GRANT":
                    table.held |= whole
                    if named and not bulk:
                        table.named |= whole
                        table.undone -= named
                        table.source = path_label
                elif not in_block:  # A block may branch: what it takes back is not proven.
                    if table.source == path_label:
                        table.undone |= whole & table.named
                    table.held -= whole
                    table.named -= whole


def _collector_violations(tables: dict[str, _CollectorRights]) -> Iterator[Violation]:
    for table, rights in sorted(tables.items()):
        if rights.source is None:
            continue
        if rights.undone:
            yield Violation("M6", rights.source, f"`{table}`: a REVOKE takes {', '.join(sorted(rights.undone))} back from `vega_collect` after the GRANT that gives it. Write the REVOKE first.")
        # Every table may be read: only what the GRANT leaves out of the writes counts.
        if excess := rights.held - rights.named - {"SELECT"}:
            names = ", ".join(sorted(excess))
            yield Violation(
                "M6", rights.source,
                f"`{table}`: the GRANT to `vega_collect` names less than the default rights it already has there (017_roles.sql): {names} "
                f"stays on the whole table. Add `REVOKE {names} ON {table} FROM vega_collect;` before the GRANT.",
            )


def _check_migration_series(migrations: Iterable[tuple[str, str]]) -> list[Violation]:
    grants: _SelectGrants = {}
    collector: dict[str, _CollectorRights] = {}
    violations: list[Violation] = []
    for path_label, raw_sql in migrations:
        violations.extend(_check_migration_text(path_label, raw_sql, grants))
        _replay_collector_rights(raw_sql, path_label, collector)
    for (role, table), sources in sorted(grants.items()):
        violations.append(Violation(
            "M5", sources.get(None) or min(sources.values()),
            f"`{role}` retains SELECT on `{table}` in violation of ZERO-ODDS / evaluator isolation.",
        ))
    violations.extend(_collector_violations(collector))
    return violations


def check_migration_text(path_label: str, raw_sql: str) -> list[Violation]:
    return _check_migration_series([(path_label, raw_sql)])


def check_migrations(root: Path = ROOT) -> list[Violation]:
    violations: list[Violation] = []
    # Keep the football, account and Panna migration histories independent.
    for rel_dir, min_num in MIGRATION_BASELINES:
        folder = root / rel_dir
        violations.extend(_check_migration_series(
            (f"{rel_dir}/{path.name}", path.read_text())
            for path in sorted(folder.glob("*.sql"))
            if (m := re.match(r"^(\d{3})_", path.name)) and int(m.group(1)) >= min_num
        ))
    return violations


# ---------------------------------------------------------------------------
# Layer 2: Worker / Calculator / Models / Store hot paths (W1..W6)
# ---------------------------------------------------------------------------


def _has_conflict_update_distinct_guard(scope: str) -> bool:
    """True iff an ON CONFLICT ... DO UPDATE SET scope has a top-level WHERE with IS DISTINCT FROM."""
    m_upd = re.search(r"\bDO\s+UPDATE\s+SET\b", scope, re.I)
    if not m_upd:
        return True
    tail = scope[m_upd.end() :]
    ret_idx = _find_top_level_keyword(tail, "RETURNING")
    if ret_idx is not None:
        tail = tail[:ret_idx]
    where_idx = _find_top_level_keyword(tail, "WHERE")
    if where_idx is None:
        return False
    return bool(re.search(r"\bIS\s+DISTINCT\s+FROM\b|_distinct_guard\s*\(", tail[where_idx + 5 :], re.I))


def _has_col_predicate(tail: str, col: str, alias: str | None) -> bool:
    if re.search(rf"\bUSING\s*\([^)]*\b{col}\b", tail, re.I):
        return True
    if alias:
        ref = rf"{re.escape(alias)}\.{col}"
        return bool(
            re.search(
                rf"(?:\b{ref}\s*(?:=|>=|<=|>|<|\bIN\b|\bBETWEEN\b|\bIS\s+NOT\s+DISTINCT\s+FROM\b)"
                rf"|(?:=|>=|<=|>|<|\bIS\s+NOT\s+DISTINCT\s+FROM\b)\s*{ref}\b)",
                tail,
                re.I,
            )
        )
    clause_m = re.search(r"\b(?:WHERE|ON)\b(.*)$", tail, re.I | re.S)
    if not clause_m:
        return False
    return bool(
        re.search(
            rf"(?:\b(?:[a-z_][a-z0-9_]*\.)?{col}\s*(?:=|>=|<=|>|<|\bIN\b|\bBETWEEN\b|\bIS\s+NOT\s+DISTINCT\s+FROM\b)"
            rf"|(?:=|>=|<=|>|<|\bIS\s+NOT\s+DISTINCT\s+FROM\b)\s*(?:[a-z_][a-z0-9_]*\.)?{col}\b)",
            clause_m.group(1),
            re.I,
        )
    )


def _worker_sql_issues(path_label: str, source: str) -> Iterator[tuple[_SqlLiteral, list[Violation]]]:
    for literal in _extract_python_sql_literals(ast.parse(source)):
        violations: list[Violation] = []
        clean = strip_sql_comments(literal.text)
        # W1: No unscoped cross-season agg.* view joins inside calculator / preview_insights.
        for bad_view in UNSCOPED_AGG_VIEWS:
            if re.search(rf"\b(?:FROM|JOIN)\s+{re.escape(bad_view)}\b", clean, re.I):
                violations.append(
                    Violation(
                        "W1",
                        path_label,
                        f"Query joins unscoped cross-season view `{bad_view}`. Scope to `picked_matches` instead.",
                    )
                )

        scopes = [sc for s in split_sql_statements(clean) for sc in _split_sql_scopes(s)]
        for scope in scopes:
            # W2: Every INSERT INTO agg.* or ml_shadow.* ... ON CONFLICT ... DO UPDATE SET must guard in its WHERE clause.
            if re.search(r"\bINSERT\s+INTO\s+(?:agg|ml_shadow)\.[a-z_][a-z0-9_]*\b", scope, re.I) and re.search(
                r"\bON\s+CONFLICT\b.*\bDO\s+UPDATE\s+SET\b", scope, re.I | re.S
            ):
                if not _has_conflict_update_distinct_guard(scope):
                    violations.append(
                        Violation(
                            "W2",
                            path_label,
                            "Upsert `INSERT INTO agg.*|ml_shadow.* ... ON CONFLICT DO UPDATE SET` is missing a `WHERE ... IS DISTINCT FROM` no-op guard.",
                        )
                    )
            # W5: core.opta_lineup_details probes must gate on `match_source = 'opta'` (or `source = 'opta'`).
            if re.search(r"\b(?:FROM|JOIN)\s+core\.opta_lineup_details\b", scope, re.I):
                if not re.search(
                    r"(?:\b(?:[a-z_][a-z0-9_]*\.)?(?:match_source|source)\s*=\s*'opta'|'opta'\s*=\s*(?:[a-z_][a-z0-9_]*\.)?(?:match_source|source)\b)",
                    scope,
                    re.I,
                ):
                    violations.append(
                        Violation(
                            "W5",
                            path_label,
                            "Query probes `core.opta_lineup_details` without a `match_source = 'opta'` provider gate.",
                        )
                    )
            # W3 & scoped W1: inspect each UNION/INTERSECT/EXCEPT branch independently for partition pruning.
            for branch in re.split(r"\b(?:UNION|INTERSECT|EXCEPT)(?:\s+(?:ALL|DISTINCT))?\b", scope, flags=re.I):
                for m_part in PARTITIONED_CORE_RE.finditer(branch):
                    tbl = m_part.group(1)
                    raw_alias = m_part.group(2)
                    alias = raw_alias if raw_alias and raw_alias.lower() not in SQL_CLAUSE_KEYWORDS else None
                    tail = branch[m_part.end() if alias else m_part.end(1) :]
                    if not _has_col_predicate(tail, "season_id", alias):
                        violations.append(
                            Violation(
                                "W3",
                                path_label,
                                f"Query reads partitioned table `core.{tbl}` without a constraining `season_id` predicate.",
                            )
                        )
                for m_agg in SCOPED_AGG_VIEWS_RE.finditer(branch):
                    vname = m_agg.group(1)
                    raw_alias = m_agg.group(2)
                    alias = raw_alias if raw_alias and raw_alias.lower() not in SQL_CLAUSE_KEYWORDS else None
                    tail = branch[m_agg.end() if alias else m_agg.end(1) :]
                    for col in ("season_id", "match_id"):
                        if not _has_col_predicate(tail, col, alias):
                            violations.append(
                                Violation(
                                    "W1",
                                    path_label,
                                    f"Query reads `agg.{vname}` without a constraining `{col}` predicate.",
                                )
                            )
        if violations:
            yield literal, violations


def check_calc_sql_text(path_label: str, source: str) -> list[Violation]:
    return [v for _, issues in _worker_sql_issues(path_label, source) for v in issues]


def check_probable_source(path_label: str, source: str) -> list[Violation]:
    violations: list[Violation] = []
    fn = _find_function_node(ast.parse(source), "_sheets_signature")
    if fn is None:  # renamed or gone: the rule must follow the function, not pass for want of one
        return [Violation("W4", path_label, "`_sheets_signature()` was not found: name here the function that hashes the inputs.")]
    for lit in _extract_python_sql_literals(fn):
        if re.search(r"\bGROUP\s+BY\b", strip_sql_comments(lit.text), re.I):
            violations.append(
                Violation(
                    "W4",
                    path_label,
                    "`_sheets_signature()` must not use `GROUP BY` (spills temp blocks on 180k+ groups); use streaming scalar aggregates.",
                )
            )
    return violations


def check_store_source(path_label: str, source: str) -> list[Violation]:
    violations: list[Violation] = []
    fn = _find_function_node(ast.parse(source), "_save_matches_once")
    if fn is None:
        return violations

    safe_statuses = frozenset({"finished", "awarded"})
    safe_flags = frozenset({"moved", "linked_opta_match"})

    def _is_safe_guard(expr: ast.expr) -> bool:
        if isinstance(expr, ast.Name):
            return expr.id in safe_flags
        if isinstance(expr, ast.BoolOp):
            if isinstance(expr.op, ast.Or):
                return bool(expr.values) and all(_is_safe_guard(v) for v in expr.values)
            if isinstance(expr.op, ast.And):
                return any(_is_safe_guard(v) for v in expr.values)
        if isinstance(expr, ast.Compare) and len(expr.ops) == 1 and len(expr.comparators) == 1:
            op, left, right = expr.ops[0], expr.left, expr.comparators[0]
            if isinstance(op, ast.In) and isinstance(right, (ast.Tuple, ast.List, ast.Set)):
                vals = [e.value for e in right.elts if isinstance(e, ast.Constant) and isinstance(e.value, str)]
                return bool(vals) and len(vals) == len(right.elts) and set(vals).issubset(safe_statuses)
            if isinstance(op, ast.Eq):
                return (isinstance(right, ast.Constant) and right.value in safe_statuses) or (
                    isinstance(left, ast.Constant) and left.value in safe_statuses
                )
        return False

    def _walk(node: ast.AST, guards: tuple[ast.expr, ...] = ()) -> None:
        if (
            isinstance(node, ast.Call)
            and isinstance(node.func, ast.Attribute)
            and node.func.attr == "_dirty"
            and isinstance(node.func.value, ast.Name)
            and node.func.value.id == "self"
        ):
            if not any(_is_safe_guard(g) for g in guards):
                desc = " and ".join(ast.unparse(g) for g in guards) if guards else "<none>"
                violations.append(
                    Violation(
                        "W6",
                        path_label,
                        f"`Store._save_matches_once()` calls `self._dirty(...)` under weak guard `{desc}`; gate on moved/linked_opta_match/finished/awarded.",
                    )
                )
            return
        if isinstance(node, ast.If):
            for child in node.body:
                _walk(child, (*guards, node.test))
            for child in node.orelse:
                _walk(child, guards)
            return
        for child in ast.iter_child_nodes(node):
            _walk(child, guards)

    _walk(fn)
    return violations


# Frozen legacy debt by file and rule. Each entry covers one occurrence of the exact
# SQL literal in the named function or module constant (see _SqlLiteral.fingerprint).
# Remove entries when fixing the SQL. Never exempt W1, new modules or changed queries.
LEGACY_WORKER_SQL_ALLOWLIST: dict[str, dict[str, tuple[str, ...]]] = {
    "backend/vega/actions.py": {"W2": ("5b36770b8521d421",)},  # refresh
    "backend/vega/archive_attestations.py": {"W3": ("c3b773b1b969ac12",)},  # apply_existing
    "backend/vega/archives.py": {"W3": ("b6fd3aa7c69440e0",)},  # Loader.bind
    "backend/vega/arrival_grades.py": {
        "W2": ("ae854c880f32776d",),  # refresh
        "W5": ("85fd9a254e2963fe",),  # YEAR_SLOTS
    },
    "backend/vega/breakout.py": {"W2": ("5a0a4f475271ef99",)},  # refresh
    "backend/vega/forecast.py": {
        "W2": (
            "618303835dcb282b",  # LOG
            "f5cd98bf89bf92b9", "ffd310e29e5a0c91",  # refresh
        ),
    },
    "backend/vega/inplay.py": {"W3": ("2187285482e10aa0",)},  # EVENTS
    "backend/vega/lineup.py": {
        "W2": (
            "1301692eea3bffb9",  # refresh_usuals
            "63f97072ffb65f3b",  # forecast_matches
        ),
    },
    "backend/vega/models.py": {"W2": ("93bec45b0f1ab869",)},  # _upsert_cohort
    "backend/vega/panna/identity_cli.py": {"W3": ("faee1561f25d671d",)},  # list_identity_reviews
    "backend/vega/panna/ingest.py": {
        "W3": (
            "94881a97a7106fd5", "0eddafcdb259f1e7",  # repair_shot_coords
            "04fb96e613cacc52",  # repair_shot_situations
            "0295f840098f85b8",  # load_player_stats
            "aee258e551173b90",  # load_xmetrics
            "ca24fd3d93f2c545",  # _match_player_index
            "18a00aee52f431a7",  # load_fbref_asset
            "4a6580eec48d6a5d", "aa1ac39b1f4c8e56",  # load_understat_asset
        ),
        "W5": (
            "76997329d5aa6f4f",  # _reconcile_players_two_pass
            "d8f131c37bd3f757", "f68f804baa340763",  # load_lineups._write_lineups_batch
            "d4646fef208aa5c8",  # load_events
            "aee258e551173b90",  # load_xmetrics
            "aa1ac39b1f4c8e56",  # load_understat_asset
        ),
    },
    "backend/vega/panna/ownership.py": {
        "W3": (
            "60321194a9dc7f82",  # _collect_player_sid_mids
            "500a18d0335b28ec",  # _adoption_reep_compatible
            "353796b4696a2117",  # _sweep_residual_unindexed_refs
            "2a34ef4b91ad59c9",  # _repair_player_ownership_impl._collect_local_scopes
            # _repair_player_ownership_impl
            "7968b5933132e69f", "965aa37bdf6e6c0b", "7968b5933132e69f", "b6ae4453d3cef537",
            "6220720f2cc5a25b", "dfd5a1442b2c7a74", "9930d3491333cc8e", "26331e01f42d8f79",
            "3d214219a14cc811", "915676dbf100e37e", "a2fc6b4771d27354",
            "df987487e61ef1a1",  # merge_reep_zero_fact_stubs._stub_has_zero_facts
            "e9b287370959d68a", "abd82954f398857b",  # repair_false_dob_merges
        ),
        "W5": (
            "9162fd165a9bd3d3", "9162fd165a9bd3d3",  # _move_match_scoped_player_facts
            "60321194a9dc7f82",  # _collect_player_sid_mids
            "3dcf773c87e26c5c",  # _classify_joint_match_separation
            # _repair_player_ownership_impl
            "ba5d280cbcdd4b7a", "7968b5933132e69f", "7d7b3a3629a196b5", "7968b5933132e69f",
            "115824c8c002bc41", "688824a79a488970", "f64826289d9cbdb0", "ed0a81fe732f463f",
            "4c826674aa87249b", "b6ae4453d3cef537", "6220720f2cc5a25b", "9930d3491333cc8e",
            "df987487e61ef1a1",  # merge_reep_zero_fact_stubs._stub_has_zero_facts
            "56ecbdbed67ed944", "9768c72b443b25d3",  # purge_phantom_pms
            "e9b287370959d68a", "60c863b9c2621d7e",  # repair_false_dob_merges
            "b4f851c8dbff702f",  # repair_pitchapi_lineup_duplicates
        ),
    },
    "backend/vega/panna/reconcile.py": {
        "W3": (
            "73d89e2220131eee",  # reconcile_players_for_appearances
            "882ae3fc35cd229e",  # _find_opta_colisted_pairs
            "1753dcf1074cb1bb",  # _find_shirt_conflict_pairs
            # _repair_duplicate_players_impl
            "428260855d0c92db", "3ca7e069eb316ec3", "803081a24176d6e0", "105f4829f3bd28de",
            "be635a4b033c504b",
            "47acd53275d1506c", "47acd53275d1506c",  # unmerge_incompatible_merges
        ),
        "W5": (
            "7b7476a12a676684",  # _find_played_fact_mids
            # reconcile_players_for_appearances
            "73d89e2220131eee", "942086cad0af9ba0", "a8f0aa422a90b064", "a0acb4db77926b03",
            "882ae3fc35cd229e",  # _find_opta_colisted_pairs
            # _repair_duplicate_players_impl
            "8953985bbae51f1e", "428260855d0c92db", "b8d479ea76f67b76", "803081a24176d6e0",
            # unmerge_incompatible_merges
            "47acd53275d1506c", "47acd53275d1506c", "690e4c5a61e90491",
            # repair_opta_over11_starters
            "82e6c378034349ef", "50c8f9c24afe5588", "d1c00450894a2387", "3bc768bc0fbce142",
            "9a8c7ab55c568f26", "4e722a2845166d3d", "9a8c7ab55c568f26", "18961e9dfed5756c",
            "7deade40cc1f67f2",
        ),
    },
    "backend/vega/panna/reep.py": {
        "W3": (
            "ad25a90b61e2179d",  # load_unverified_reep_opta_players
            "6424c0403f59be1c",  # _player_gender_signal_from_db
        ),
        "W5": ("ad25a90b61e2179d",),  # load_unverified_reep_opta_players
    },
    "backend/vega/panna/repair_outfield_and_uefa.py": {
        "W3": ("45bfcdd7e976d4aa",),  # _OUTFIELD_POLLUTED_PREDICATE
        "W5": (
            "d9902c96727c5e25", "3ee7f9a855b34ea4",  # repair_outfield_keeper_pollution
            "4ab2c3a20dc2fa9a",  # repair_outfield_keeper_pollution._apply_chunk
        ),
    },
    "backend/vega/power.py": {
        "W2": ("f718eae05e64e008",),  # write_grade_exclusions
        "W5": ("993fece8fc69df68",),  # PLAYER_MATCHES
    },
    "backend/vega/probable.py": {"W5": ("9b4e35e8063de0f0",)},  # SHEETS_BY_SEASON
    "backend/vega/scope.py": {"W3": ("8ee616f232a32713",)},  # purge
    "backend/vega/sources/international_goals.py": {"W3": ("205ab8213b3aeb5e",)},  # link
    "backend/vega/sources/wikidata.py": {"W3": ("022996e4e93ccc50",)},  # _prepare_portraits
    "backend/vega/transfermarkt.py": {
        "W3": (
            "c912791840cdedf6", "efc99e67fd716ed3",  # Reader.enqueue
        ),
    },
    "backend/vega/worker.py": {"W3": ("a78ce179d2b19f37",)},  # due_seasons
    "backend/vega/xg.py": {"W3": ("3fee6fd05b88398d",)},  # _SHOTS
}


def check_worker_files(root: Path = ROOT) -> list[Violation]:
    violations: list[Violation] = []
    vega_dir = root / "backend/vega"
    if vega_dir.is_dir():
        for p in sorted(vega_dir.rglob("*.py")):
            rel = p.relative_to(root).as_posix()
            remaining = {rule: Counter(keys) for rule, keys in LEGACY_WORKER_SQL_ALLOWLIST.get(rel, {}).items()}
            for literal, issues in _worker_sql_issues(rel, p.read_text()):
                # One legacy query can have multiple findings for the same rule (e.g. UNION branches).
                key = literal.fingerprint()
                exempt = {rule for rule, counts in remaining.items() if counts[key]}
                for rule in exempt:
                    remaining[rule][key] -= 1
                for v in issues:
                    if v.rule not in exempt:
                        violations.append(Violation(v.rule, rel, f"{v.message} (line {literal.line})"))
    for rel, checker in (
        ("backend/vega/probable.py", check_probable_source),
        ("backend/vega/store.py", check_store_source),
    ):
        p = root / rel
        if p.is_file():
            violations.extend(checker(rel, p.read_text()))
    return violations


# ---------------------------------------------------------------------------
# Layer 3: Read API hot paths (A1..A3)
# ---------------------------------------------------------------------------


def _extract_js_function_body(clean_js: str, fn_name: str) -> str | None:
    m = re.search(rf"\bfunction\s+{re.escape(fn_name)}\s*\(", clean_js)
    if not m:
        return None
    paren = _extract_paren_group(clean_js, m.end() - 1)
    if paren is None:
        return None
    brace_start = clean_js.find("{", paren[1] + 1)
    if brace_start == -1:
        return None
    depth, i, n = 0, brace_start, len(clean_js)
    while i < n:
        ch = clean_js[i]
        if ch in ("'", '"', "`"):
            q = ch
            i += 1
            while i < n:
                if clean_js[i] == "\\":
                    i += 2
                    continue
                if clean_js[i] == q:
                    i += 1
                    break
                i += 1
            continue
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return clean_js[m.start() : i + 1]
        i += 1
    return clean_js[m.start() :]


def check_api_route_source(path_label: str, source: str) -> list[Violation]:
    violations: list[Violation] = []
    clean = strip_js_and_sql_comments(source)

    # A1: No bare EXISTS(SELECT 1 FROM api.match_shots|api.match_actions) — use JOIN LATERAL (... LIMIT 1).
    m_ex = re.search(r"\bEXISTS\s*\(\s*SELECT\s+1\s+FROM\s+api\.(match_shots|match_actions)\b", clean, re.I)
    if m_ex:
        violations.append(
            Violation(
                "A1",
                path_label,
                f"Bare `EXISTS(SELECT 1 FROM api.{m_ex.group(1)} ...)` can decorrelate into a full-partition scan; use `LEFT JOIN LATERAL (... LIMIT 1) ... ON true`.",
            )
        )

    # A2: Strict split-role boundary — Read API must only query api.*, never core.*, agg.*, or ml_shadow.* directly.
    m_raw = re.search(r"\b(?:FROM|JOIN)\s+(core|agg|ml_shadow)\.[a-z_][a-z0-9_]*\b", clean, re.I)
    if m_raw:
        violations.append(
            Violation(
                "A2",
                path_label,
                f"Read API queries `{m_raw.group(0).strip()}` directly; use `api.*` views/functions to respect `vega_read` isolation.",
            )
        )

    # A3: home.mjs must keep bound season pruning & returnMeta in homeVersion.
    if path_label.endswith("/routes/home.mjs") or path_label == "backend/api/src/routes/home.mjs":
        hv_body = _extract_js_function_body(clean, "homeVersion")
        if hv_body is not None:
            for token in ("peekEditions", "returnMeta", "$1::smallint"):
                if token not in hv_body:
                    violations.append(
                        Violation(
                            "A3",
                            path_label,
                            f"`homeVersion()` is missing `{token}` (required for partition pruning and zero redundant `resolveEditions` calls).",
                        )
                    )
    return violations


def check_api_files(root: Path = ROOT) -> list[Violation]:
    violations: list[Violation] = []
    api_src = root / "backend/api/src"
    if not api_src.is_dir():
        return violations
    for path in sorted(api_src.rglob("*.mjs")):
        violations.extend(check_api_route_source(path.relative_to(root).as_posix(), path.read_text()))
    return violations


def run_all(root: Path = ROOT) -> list[Violation]:
    return [*check_migrations(root), *check_worker_files(root), *check_api_files(root)]


def main(argv: list[str] | None = None) -> int:
    root = Path(argv[1]) if argv and len(argv) > 1 else ROOT
    violations = run_all(root)
    if violations:
        print(f"DB guardrails FAILED ({len(violations)} violation(s)):", file=sys.stderr)
        for v in violations:
            print("  " + v.format(), file=sys.stderr)
        return 1
    print("DB guardrails passed (migrations, worker SQL, Read API SQL).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv))
