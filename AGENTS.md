# Vega-Sport

Football analytics dashboard (Next.js), Node Read/Account APIs, Python worker, and AWS infra.

## Verification
- Site tests: `node --test tests/*.test.mjs`
- Site build: `(cd dashboard && bun run build)`
- API check: `node --test backend/api/test/route-neutrality.test.mjs`
- DB anti-slop guardrails (no DB): `python3 backend/ci/db_guardrails.py`
- Python tests (no DB): `PYTHONPATH=backend:backend/tests python3 -m unittest backend/tests/test_ci_zones.py backend/tests/test_db_guardrails.py`
- Python lint: `uvx ruff check --select E9,F63,F7,F82 backend/ infra/aws/*.py`

## Database & Performance Guardrails (RDS `db.t4g.medium`, 4 GB RAM)
Before modifying any SQL migration (`backend/sql/`, `backend/account/sql/`, `backend/panna/sql/`), worker/calculator query (`backend/vega/`), or Read API query (`backend/api/src/`), read `backend/AGENTS.md` and run `python3 backend/ci/db_guardrails.py`.
- Never join unscoped cross-season `agg.*` views from scoped calculator/worker queries; always materialize `picked_matches` and filter partitioned `core.*` tables on `season_id` + `match_id = ANY(...)`.
- Every recurring `INSERT ... ON CONFLICT DO UPDATE` on `agg.*` must guard writes with `IS DISTINCT FROM` (no-op rewrites cause MVCC bloat and autovacuum churn).
- Never use bare `EXISTS(SELECT 1 FROM api.match_shots ...)` / `api.match_actions` in Read API routes (use `LEFT JOIN LATERAL (... LIMIT 1)`), never put `WITH ... AS MATERIALIZED` in `api.*` views over partitioned tables, and always bind `season_id` as `$N::smallint`.
- Never mark a migration `-- vega:online` if it acquires table/index locks (`ALTER TABLE`, `CREATE INDEX`, `DROP TABLE`, `TRUNCATE`, or `REFERENCES` FK) on pre-existing tables; always set `SET LOCAL lock_timeout = '3s';` before DDL.
- Any `SECURITY DEFINER` function must set `SET search_path = pg_catalog` and explicit `REVOKE ALL ... FROM PUBLIC` + `GRANT EXECUTE`; never grant `core.*` directly to `vega_read`.
- Any refactored or new heavy SQL query must include PG 18 tests verifying bidirectional `EXCEPT ALL` parity (on refactors), `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` (0 `Temp Written Blocks`, bounded partition/row scans), and no-op `xmin` stability.

## Pull request reviews (Codex)
- Before merging a pull request (and after pushing follow-up commits), check all automated Codex review comments on the PR.
- Independently verify every Codex finding against the codebase and tests; fix every relevant bug or concrete edge case on the PR branch before merging.
- Reply on each review thread stating what was fixed (with commit SHA) or why a non-relevant finding was intentionally not changed, and resolve every addressed thread so no handled Codex review comment remains open.

## Optimization and research

Use neither tool by default. Assess each goal independently. A project name or a word like “optimize” or “research” alone never triggers either tool. For mixed tasks, apply each workflow only to the part that qualifies. Keep secrets and restricted data out of external prompts and uploads.

### Neon — software performance only

Use Neon only to make software measurably faster or more resource-efficient. Examples include reducing backend latency, speeding up page loads or model inference, increasing throughput, and cutting memory use. Skip Neon for front page redesigns, visual or UX improvements, writing, general cleanup, and model accuracy alone.

- Run Gemini 4 Neon (XHigh) as lead via `agy --model gemini-4-neon-xhigh --effort xhigh -p "<task brief>"`. Neon owns the strategy and primary solution. In parallel, use Astra 6.3 (`gpt-6.3-astra`) in Codex to measure the baseline, test an alternative or check for regressions. Keep edits separate and verify gains and correctness under comparable conditions.
- Start this pair only once per task. If `agy` or Neon XHigh is unavailable at any stage, continue with Astra 6.3 alone as lead and report why. The separate `$delegate-workflow` still requires explicit per-task authorization.

### Flywheel — experimental research only

Use Paradigma Flywheel (`$flywheel`) only for systematic research that investigates a hypothesis or evaluates models through experiments, such as testing a quant signal or comparing Agonetic Research models. Skip Flywheel for looking up a name, checking facts or documentation, brainstorming, routine debugging, CI, and ordinary performance benchmarks.

- Use private nodes by default. Review prior findings and find or create the project's question node. Before each experiment, add a child node with the hypothesis or exploratory goal, baseline, metric and stopping rule.
- After each attempt, record the outcome (including failures or inconclusive results), commands, configuration and evidence. Use the findings to choose the next experiment. Verify the saved node and link it in the report. If Flywheel is unavailable, log locally as pending sync and reconcile when access returns.
