# Failure modes: one command runs a suite on its own base, a few at a time

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_run_suites.py` (the numbers in the names).

What the agents' history shows on the Mac (10 cores, 16 GB):

- 23 December, 23:06 UTC: a load of 97, several sessions each running whole suites on up to five PostgreSQL servers; statements then timed out and tests failed for no fault of the code. 24 December: 58.
- `out of shared memory` in at least four sessions: a server started by hand has 64 locks per transaction, and the partitioned schema needs more once several tests share it.
- `No space left on device` on 23 December. Docker's machine has 2 CPUs and 4 GB, and still holds 26 stopped test containers and 73.6 GB of volumes.

**The rule.** `python3 backend/ci/run_suites.py <part, module or file>...` starts a server for each target with CI's settings, creates the bases the target reads,
runs it, and removes the server and its files, whatever the end. The machine runs a few targets at once, all sessions together; the others wait.

| # | What could go wrong | What must happen |
|---|---|---|
| RS1 | Two sessions start more targets than the limit | never more at once than the limit; the others wait and say so |
| RS2 | A run is killed (SIGKILL) | its place is free at once; the next run removes its server and its files |
| RS3 | One target of several fails | the others finish, each one's output is whole, the exit code is 1 |
| RS4 | The run ends: success, failure, SIGTERM | no server, no process and no file left |
| RS5 | The server differs from CI's, or runs out of locks | CI's settings, a password asked, 1,024 locks per transaction; only the target's bases |
| RS6 | A target is misspelt | refused before anything starts, exit code 2 |
| RS7 | No PostgreSQL 18 on the machine | said in one line, exit code 2; never a green run that skipped everything |
| RS8 | Two targets of one run read the same base name, or write the same temporary file | a server and a temporary folder each, gone with the run |
| RS9 | A target reads no base | no server |
| RS10 | The file that names a killed run's temporary folder is damaged | only a folder the runner makes is deleted: `vs-…`, directly in a temporary folder, no link |
| RS11 | A module takes its base's address from another module and names none itself | the base is created, here and in CI: 11 tests of `test_missed_matches` were skipped there |
| RS12 | The runner is killed while a suite runs | the suite and what it started end at once |
| RS13 | `VEGA_SUITE_SLOTS` is not a number from 1; or a target ends without a result | refused before anything starts, exit code 2; never a green run |
