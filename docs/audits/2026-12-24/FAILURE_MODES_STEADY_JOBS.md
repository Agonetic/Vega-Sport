# Failure modes: a job that meets a database conflict, and test clocks

Written before the code (24 December 2026). Tests: `backend/tests/test_worker.py`. Part B is held by the
`test_ml_*` suites that take their stamps from the database (`template_base.database_now`).

PostgreSQL ends one of two transactions that wait for each other (`40P01`), or that cannot be put in order (`40001`), and asks for it
to be tried again. The worker filed both with the errors that never succeed: the job waited a day for the plan to give it a new try, and
a summary's match was no longer followed. Three jobs in 30 days: shots on 13 December, a summary at 17:34 and events at 17:41 on 23
December.

## A. The job

- **A1.** A job ended by a deadlock goes back to the queue, later and later, as after a provider's 503; the next try stores the match.
- **A2.** For a summary, the match is still followed: only a failure that can never succeed stops its watch.
- **A3.** What the job had written before the conflict is not kept: the next try starts from what was there.
- **A4.** The tries are counted as the others' are: after five, the job fails, and the next day's plan gives it a new one.
- **A5.** A database error that would come back the same (a constraint, a missing column) still fails at once, for a day.

## B. The clocks of tests

- **B1.** A stamp taken from the test database is never later than this machine's clock when the test uses it, even when the database
  runs in a virtual machine a few tens of milliseconds ahead.
- **B2.** A database far ahead is refused with its gap, not waited for.
