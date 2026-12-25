# Failure modes: a migration that locks for an instant no longer stops the worker

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_brief_lock.py`, `test_db_guardrails.py` and `test_deploy_flow.py` (the numbers in the names).

A migration that touches an existing table is not `-- vega:online`: the Deploy stops the worker and the backfill for it, applies it, and starts them again. Step 4 then takes about 300 s, against 82 to 93 s online.
Four Deploys of 24 and 25 December did so. Two of them only added a column with a constant default (272, 273) or changed a table's storage settings (275): a lock held for an instant.

**The rule.** A migration may say `-- vega:brief-lock`: the previous code keeps working with it, and it holds a lock on an existing table for an instant. `vega.migrate --online` applies it while the worker runs.
Its transaction, waits included, lasts 6 s at most (`transaction_timeout`; the read API gives up at 8 s). A lock another session holds is asked for again, five times in all. Refused for good, or too long, it is not applied and the Deploy stops the services for it, as it did.

| # | What could go wrong | What must happen |
|---|---|---|
| BL1 | Nothing holds the table | applied while the worker runs, no service stopped |
| BL2 | A calculation reads or writes the table when it comes | the attempt gives up after 3 s, nothing of the file is applied; a later attempt applies it |
| BL3 | The table stays held | after the fifth attempt: exit 3, nothing of the file is applied, the Deploy stops the services and applies it |
| BL4 | The file is longer than an instant (a large index) | ended at 6 s, rolled back, exit 3 at once: no other attempt, the services are stopped for it |
| BL5 | The file is wrong (an SQL error) | exit 1 as for any online migration: the services are never stopped for a file that cannot apply |
| BL6 | Files of several kinds are pending | in the order of their numbers; those applied before a refused one stay applied; one unmarked file stops the services before anything is applied |
| BL7 | Readers and writers of the table come while it is held | they wait and go on: none fails, no write is lost |
| BL8 | The mark is on a file that breaks the previous code, or locks for long (a dropped column or constraint, a type changed, a unique index, a rewritten table, a table dropped or emptied) | refused by the guardrail (`M2`) before the merge |
| BL9 | The file lifts its own limit, or carries both marks | refused by the guardrail |
| BL10 | Services already stopped (the full migrate) | the file applies like any other, without the limit |
| BL11 | An older Deploy script or image meets the mark | it reads an unmarked migration: the services are stopped |
