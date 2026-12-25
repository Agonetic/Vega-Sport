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
- Python lint: `uvx ruff check --select E9,F63,F7,F82 backend/ infra/aws/*.py`

## Waiting
- CI of a pull request: `gh pr checks <number> --watch --fail-fast --interval 10`, as a background command. It ends at the first failed job, or when the last one passes. Then read a failed job's log at once, the run still going: `gh api --allow-escape-sequences 'repos/{owner}/{repo}/actions/jobs/<job id>/logs'` (`gh run view --log` waits for the whole run). Skip it when your app already watches the pull request.
- A Deploy or a run of main: `gh run watch <run id> --exit-status --interval 10`, as a background command.
- Anything else longer than a minute (a suite, a build): a background command whose own end wakes you.
- Never a fixed `sleep` (command or tool) before looking, nor a loop that greps a log. A sleep is for a time of day: a scheduled import, a kick-off.

## Pull request reviews (Codex and Claude)
- Before merging a pull request (and after pushing follow-up commits), check all automated review comments on the PR.
- Independently verify every finding against the codebase and tests; fix every relevant bug or concrete edge case on the PR branch before merging.
- Reply on each review thread stating what was fixed (with commit SHA) or why a non-relevant finding was intentionally not changed, and resolve every addressed thread so no handled review comment remains open.
