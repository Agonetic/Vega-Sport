# Agonetic-Sport

Linear · Agonetic · team `VI` · `repo:vega-sport`. Material frontend changes require design approval.

Football analytics dashboard (Next.js), Node Read/Account APIs, Python worker, and AWS infra.

## Working in subdirectories

- Before editing a migration, worker or calculator query, or Read API query, read `backend/AGENTS.md` and run `python3 backend/ci/db_guardrails.py`. The backend file defines the SQL rules and additional pre-PR checks.

## Verification
- Site tests: `node --test tests/*.test.mjs`
- Site build: `(cd dashboard && bun run build)`. CI then enforces the gzip budgets of `tests/support/bundle_budget.py`. Run it on your build before pushing frontend changes: `python3 tests/support/bundle_budget.py dashboard/frontend/.next`.
- Changed frontend files: `dashboard/node_modules/.bin/prettier --check <files>`
- API check: `node --test backend/api/test/route-neutrality.test.mjs`
- Python tests (no DB): `PYTHONPATH=backend:backend/tests python3 -m unittest backend/tests/test_ci_zones.py backend/tests/test_db_guardrails.py`
- Suites that need a base: `python3 backend/ci/run_suites.py <part, module or test file>...` (`python-2`, `test_store`, `backend/api/test/home.test.mjs`). It starts a PostgreSQL 18 with CI's settings for each target, removes it at the end, and waits when the machine already runs its limit, all sessions together. Do not start a server or a container by hand, and run the modules your change touches rather than whole parts: CI runs those.
- Python lint: `uvx ruff check --select E9,F63,F7,F82 backend/ infra/aws/*.py`

## Pull request reviews (Codex and Claude)
- Before merging a pull request (and after pushing follow-up commits), check all automated review comments on the PR.
- Independently verify every finding against the codebase and tests; fix every relevant bug or concrete edge case on the PR branch before merging.
- Reply on each review thread stating what was fixed (with commit SHA) or why a non-relevant finding was intentionally not changed, and resolve every addressed thread so no handled review comment remains open.
