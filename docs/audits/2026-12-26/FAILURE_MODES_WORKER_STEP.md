# Failure modes: the Deploy goes on while AWS replaces the worker

Written before the tests and the code (26 December 2026). Tests: `backend/tests/test_deploy_flow.py` (the numbers in the names).

What the full Deploy of 25 December, 23:42 shows (471 s, run 51859056278):

- Step 5 waited 234 s for the worker's stack. The new container had started after 16 s; ECS calls a replacement complete about 90 s later at the earliest, even for the backfill, which has no task. Nothing in our hands shortens that.
- Only then came the live stack (43 s), the read API and the alerts (11 s, 81 s when the API changes) and the account API (19 s). None reads anything of the worker's update: they use its image, pushed at step 3, and the base, migrated at step 4.

**The rule.** When the worker was not stopped for a migration, its stack is updated in the background from step 5 on, and steps 6 to 11 go on. The Deploy waits for it before the final checks (11b to 12), which are the same.

| # | What could go wrong | What must happen |
|---|---|---|
| WS1 | The worker's update lasts | steps 6 to 11 go on meanwhile; the final checks wait for its end |
| WS2 | The worker's update fails and rolls back | the read API and the others are updated all the same: their checks run and the release is recorded, as after an `api` Deploy; then the Deploy fails, names the worker, and never says `done`; the next Deploy starts normally |
| WS3 | Another step fails while the worker is updated | the Deploy fails at once and says what became of the worker's update, with its own lines: it goes on in CloudFormation (the next Deploy awaits its end before any change), it had ended, or it had failed too |
| WS4 | The services were stopped for a migration, or an earlier run left a change unsettled | one step after the other, as before: the saved counts are cleared only once the services run |
| WS5 | A first install, or the archive import (its task's definition comes with this update) | one step after the other, as before |
| WS6 | The run is stopped (SIGTERM) meanwhile | no process of it is left when the lock is released |
| WS7 | Two lines written at once | the worker's lines are printed whole, when the Deploy waits for them |
| WS8 | A count or the PannaData schedule changes, and the worker's update fails | one step after the other: the alarms, which follow them (`WatchWorker`), never say what is not true |
| WS9 | The worker's template changes: another stack may import what it exports | one step after the other |
