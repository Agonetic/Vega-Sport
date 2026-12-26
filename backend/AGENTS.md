# Backend & Database Engineering Guardrails

Production runs PostgreSQL 18 on AWS RDS **`db.t4g.medium`** (2 vCPU, 4 GB RAM, ~2 GB OS page cache, gp3/EBS burst balance). A single unscoped scan, temp-file spill, or no-op write storm can evict the working set, drain `EBSByteBalance%`, and trigger Read API `503` timeouts (`statement_timeout = 8000ms`, `work_mem`: `read=4MB`, `collect=16MB`, `calc=32MB`).

Run checks from the Agonetic-Sport root. The static checker accepts additional search paths. Follow the stricter M3 rule below for new functions and changes. Before opening or updating a PR that touches SQL, worker code or Read API routes, rerun the guardrail check in section 4. CI enforces it in `Static lint and repo hygiene`.

---

## 1. SQL Migrations (`backend/sql/`, `backend/account/sql/`, `backend/panna/sql/`)

- **Immutable history**: Never edit an already-deployed migration file (checksums are verified by `ops.schema_migrations` / `*.applied`). Always add a new numbered migration.
- **Lock timeout (`M1`)**  Every new migration containing DDL (`CREATE`, `ALTER`, `DROP`, `TRUNCATE`, `REINDEX`) MUST declare `SET LOCAL lock_timeout = '3s';` before its first DDL statement. Use this exact setting even when the checker accepts alternatives.
- **Strict `-- vega:online` contract (`M2`)**:
  - Only mark a migration `-- vega:online` if it is 100% additive and acquires **zero blocking locks on pre-existing tables or indexes** (e.g. `CREATE OR REPLACE VIEW/FUNCTION`, `GRANT`/`REVOKE`, or creating brand-new tables + indexes on those new tables only, using triggers instead of `REFERENCES` foreign keys onto live `core.*` tables).
  - Mark it `-- vega:brief-lock` instead when the previous code keeps working with it and it locks a pre-existing table for an instant: `ADD COLUMN` with a constant default or none, `SET`/`RESET` of storage settings, a non-unique `CREATE INDEX` on a small table, `DROP INDEX` of a non-unique one, `CREATE TRIGGER`, a new table's `REFERENCES`. It applies while the worker runs, in 6 s at most, else the Deploy stops the worker for it. Unmarked, each of these costs a Deploy about 4 more minutes with the worker stopped.
  - One such file keeps readers from one table (`ADD COLUMN`, `DROP INDEX`) and replaces no view: put the view that reads the new column in the next file, marked `-- vega:online`. In one file, PostgreSQL cancels readers of the view (deadlock), marked or not.
  - For anything else on a pre-existing table (a column or constraint dropped, a type changed, a unique index, `DROP TABLE`, `TRUNCATE`), **write neither mark** so `deploy.sh` quiesces the worker and backfill cleanly before applying it.
- **`SECURITY DEFINER` hygiene (`M3`)**: Every `SECURITY DEFINER` function MUST declare `SET search_path = pg_catalog` AND include `REVOKE ALL ON FUNCTION ... FROM PUBLIC;` + explicit `GRANT EXECUTE ... TO <role>;`.
- **No optimization fences in `api.*` views (`M4`)**: Never put `WITH ... AS MATERIALIZED` inside `CREATE [OR REPLACE] VIEW api.*` over partitioned `core.*` tables — PostgreSQL cannot push caller `season_id` predicates past a materialized CTE (see `222_perf_and_role_fixes.sql` / `api.keeper_shot_totals`).
- **Split-role boundary (`M5`)**: Never `GRANT SELECT ON core.* TO vega_read`. Public Read API reads go strictly through `api.*` views or `SECURITY DEFINER` functions with `SET search_path = pg_catalog`. Any non-`IMMUTABLE` helper function invoked by an `api.*` view that reads `core.*`/`agg.*`/`ops.*` MUST be `SECURITY DEFINER` with `EXECUTE` granted to `vega_read` (verified automatically by `test_db_guardrails.py`).
- **The collector's rights (`M6`)**: `017_roles.sql` gives `vega_collect` read and write on every new table of `core` and `ops`. A migration that means less MUST write `REVOKE ALL ON <table> FROM vega_collect;` before its `GRANT`: the `GRANT` alone takes nothing back.

---

## 2. Worker, Calculator & Model SQL (`backend/vega/`)

- **No unscoped cross-season `agg.*` view joins (`W1`)**: Never join `agg.team_match_stats_enriched`, `agg.match_zonal_ppda`, `agg.match_scoring`, or `agg.match_xpts` directly from scoped `calculator.py` or `preview_insights.py` queries. Always materialize `picked_matches` first, then read partitioned `core.*` tables using `season_id = %(sid)s AND match_id = ANY(ARRAY(SELECT match_id FROM picked_matches))`.
- **Partition pruning required (`W3`)**: Every query touching partitioned `core.*` tables (`match_actions`, `shots`, `player_match_stats`, `lineup_players`, `lineups`, `team_heatmaps`, `opta_lineup_details`, `player_match_advanced`) MUST bind `season_id`. Every partitioned `core.*` table with `match_id` MUST keep an index/PK starting with `(season_id, match_id)`.
- **No-op write discipline (`W2`)**: Every recurring `INSERT INTO agg.* ... ON CONFLICT ... DO UPDATE SET` MUST guard updates with `WHERE (...) IS DISTINCT FROM (...)` (or `_distinct_guard`). Avoid full-season `DELETE` + `INSERT` rebuilds when a diff upsert + targeted stale `DELETE` preserves `xmin` and avoids MVCC/autovacuum churn.
- **Gate provider-specific scans (`W5`)**:
  - Gate `core.opta_lineup_details` probes on `match_source = 'opta'` so PitchAPI-only editions perform 0 probes.
  - Evaluate PL/pgSQL functions (`core.tactical_slot`, `core.opta_position_id`) once per distinct key: over the keys' own window (`opp_first` in `preview_insights`), or over a `SELECT DISTINCT` of the exact normalized join keys, so `0` vs `NULL` can never fan out.
- **Zero temp-file disk spills (`W4`)**: Never `GROUP BY` 100k+ rows solely to hash or count inputs (e.g. `probable._sheets_signature`); use single-row streaming scalar aggregates (`count(*)`, `count(*) FILTER (...)`, `bit_xor(hashtext(...))`) that run in O(1) memory with 0 `Temp Written Blocks`.
- **Dirty-queue discipline (`W6`)**: Do NOT enqueue `ops.dirty_scopes` (`competition_season`) for non-finished fixture changes (`not_started`, `kickoff_at` reschedules, `postponed`, `in_play` live scores) in `Store.save_matches()`. Still bump `ops.resource_versions` (`match`, `competition_season`, `home`, `team`) so `ops.dirty_editions` and ETags update immediately. A match's first final whistle enqueues its two clubs and its players, whose pass writes the table; a correction, a cancelled result or a changed club enqueues the edition whole (`docs/FAILURE_MODES_WORKER_REWRITES.md` §6).

---

## 3. Read API SQL (`backend/api/src/`)

- **No bare `EXISTS` on heavy partitioned views (`A1`)**: Never write `EXISTS(SELECT 1 FROM api.match_shots ...)` or `EXISTS(SELECT 1 FROM api.match_actions ...)` in `backend/api/src/routes/*.mjs` — PostgreSQL can decorrelate `EXISTS` into a full-partition scan. Always use `LEFT JOIN LATERAL (SELECT 1 FROM ... WHERE ... LIMIT 1) ... ON true`.
- **Strict `api.*` boundary (`A2`)**: Read API routes and helpers in `backend/api/src/` must ONLY query `api.*` objects, never `core.*` or `agg.*` directly.
- **Bind `season_id` as `$N::smallint` & cap query counts (`A3`)**: Resolve and pass scalar `season_id::smallint` (and edition `int[]`) for plan-time partition pruning on hot endpoints. Keep `/api/read/home` at `<= 2` queries on cold miss and `1` query on conditional `304`, and never increase the Read API `statement_timeout` or weaken smoke checks to hide a slow query.
- **Whole seasons (`A4`)**: With production's `random_page_cost = 1.1`, a statement over every competition of a season walks an index page by page: 7 s on a cold disk. Give `read` the plan of `seasonPlan(scope)` (`publication.mjs`): pages read in groups, and `work_mem` at 16MB instead of 4MB, for that statement alone.

---

## 4. Mandatory Verification Checklist for DB/SQL PRs

1. Run `python3 backend/ci/db_guardrails.py` locally (must exit 0).
2. Run offline tests:
   - `PYTHONPATH=backend:backend/tests python3 -m unittest backend/tests/test_db_guardrails.py backend/tests/test_ci_zones.py`
   - `node --test backend/api/test/route-neutrality.test.mjs backend/api/test/gh374-home-scale.test.mjs`
   - `uvx ruff check --select E9,F63,F7,F82 backend/ infra/aws/*.py`
3. For any refactored or newly added heavy SQL query, add PG 18 DB tests, run with `python3 backend/ci/run_suites.py <module>`, covering:
   - **Exact parity** (bidirectional `EXCEPT ALL` = empty on refactors — zero silent data or chart loss),
   - **Execution plan** (`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` asserting 0 `Temp Written Blocks`, 0 cross-season partition scans, and bounded row/index scans),
   - **Idempotence** (no-op second run preserves `xmin` and `updated_at`).
