# Failure modes: what a red Deploy has published, and what the CI and Vercel rebuild for nothing

Written before the code (25 December 2026). Tests: `backend/tests/test_deploy_state.py`, `backend/tests/test_deploy_flow.py` (DC1),
`tests/vercel-ignore.test.mjs`, `backend/tests/test_ci_zones.py`, `backend/tests/test_calculator.py`, `tests/bundle-budget.test.mjs`.

A Deploy ends on three checks of what it has published: the release and the services in service (11b), the public reads of the deployed
function (11c), the home's personal read (12). The state recorded what is deployed (`deployed.*`) after the three. A failure of 11c or 12 left
everything in service and nothing recorded: the next Deploy published everything again, and a Deploy of one component was refused.

**The rule.** `deployed.*` says what is in service, and is written once 11b has seen it there. `checks` says for which commit of the read API
the checks passed, or not. The run is red whenever one of them fails.

## A. What the state records

- **A1.** 12 or 11c fails after a full Deploy: `deployed.*` names the commit, the migrations, the logins and the live settings; `checks` says not
  passed. The run is red, without « done ».
- **A2.** The same after a Deploy of the read API alone: `deployed.api` alone moves.
- **A3.** 11b fails (the release is not served, a service is not up): nothing is recorded as published, as before.
- **A4.** The run stops before 11b (a stack fails, the machine dies, another run takes the state): `dirty`, as before. Never « published ».
- **A5.** The run dies between the record and the last check: published, not passed. The next Deploy checks again.
- **A6.** The three pass: `checks` says passed, for that commit.
- **A7.** A state written before this change has no `checks`: `deployed.*` was written after the checks, so they passed.
- **A8.** An older `deploy.sh` (a rollback) writes `deployed.api` and leaves `checks` as it was, on another commit: it is not read.

## B. Who reads the state, when the checks have not passed

- **B1.** `auto`, nothing to publish: it must not end green on a read API whose checks failed. It deploys the read API again, alone, and checks it.
- **B2.** `auto`, the read API changed: the read API alone.
- **B3.** `auto`, the worker or the alerts changed: a full Deploy, as before (two components).
- **B4.** `auto`, back to the previous commit: the read API differs from the one in service, it is deployed.
- **B5.** The checks fail again: red again, however many times.
- **B6.** `api`: accepted (the migrations and the live settings are those in service). It was refused.
- **B7.** `worker`, `alerts`: accepted, and the run says that the checks of the read API have not passed. They stay so in the state.
- **B8.** `all`: it does not skip the migrations and the logins, as before: a full Deploy is the repair of a failed check.
- **B9.** `api` over a full Deploy that did stop before its end: refused, as before.

## C. The site is not built again when nothing it is made of has changed

Vercel runs `ignoreCommand` before the build: 0 cancels it, 1 builds, any other code is an error.

- **C1.** Only the server, its deployment, the tests or the notes changed since the site in service: no build.
- **C2.** The site changed in an earlier commit, whose build was cancelled, failed or was overtaken, and the last commit changes the server alone:
  build. The comparison is with the last site in service, not with the previous commit.
- **C3.** No previous deployment (a new branch), a commit that the clone (10 commits) does not hold, a clone without its history, an error of git:
  build.
- **C4.** The same commit deployed again (an environment variable changed): build.
- **C5.** A file that nobody has classified (a new folder, a file at the root): build.
- **C6.** A file moved out of the site: build.
- **C7.** The site starts to read a file of `backend/`, `infra/`, `docs/` or `tests/`: a test fails before the site goes stale.
- **C8.** `.vercelignore` removes `.git` before the command runs: it would build every time. A test forbids it.

## D. The parts of the CI

- **D1.** A test in no part, or in two: the parts cover each test once.
- **D2.** A part much longer than the others: less than 1.25 times the mean, on measured times.
- **D3.** A part that no job runs, or a job for a part that does not exist.
- **D4.** A view that a migration creates and that is missing from the base: found from the migrations' own text, not from a number to update by hand.

## E. The JavaScript budget

- **E1.** The total counted the polyfills of browsers without modules, which no supported browser downloads. They leave the total, and the cap goes
  down by their size: the site has no more room than before.
- **E2.** The polyfill file cannot be found in the build's manifest: the check fails, it does not pass with less.
- **E3.** A page gets heavier while the total stays under its cap (a chunk added to every page): the check of each page fails.

## Not covered

- A final check that fails for a passing reason (a read answered 503 once) keeps the run red. Whether it is read again is a separate decision.
- The site and the read API are deployed apart: this changes nothing of their order.
