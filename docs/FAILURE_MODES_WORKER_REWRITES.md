# Failure modes: what the worker reads and writes again for nothing (25 Dec 2026)

Written before the code. The worker's calculations take more than half of the database's load, and most of it reads or writes
again rows that did not change: it also pushes the site's pages out of the database's cache. Nothing here changes a formula or a
published figure. Each row below is a way for a saving to publish a wrong or an old figure, or to stop a writer.

## 1. The queue of the calculator and the collector

| ID | Failure mode | Expected |
|---|---|---|
| **WR-1** | The collector and the calculator wait for each other (23 Dec, 18:34 and 18:41, `40P01`): each marks an edition in `ops.dirty_editions`, one row per edition behind a primary key, at the opposite end of its transaction. | A mark never waits (264: a plain insert, no unique key). The view of the API and both readers take each edition once. A mark made while another is uncommitted is not lost. |
| **WR-2** | The queue rows and versions of a match, written in one statement, take their locks in another order than the other writers. | One statement each, its rows in the sorted order the row by row version had; never twice the same key in one statement. |
| **WR-3** | The queue is read 500 rows at a time: an edition of 800 rows is computed twice, the second time for nothing. | The limit picks the editions; each is taken whole. A correction that arrives during the calculation stays queued (`revision`). |
| **WR-4** | A family queues what it cannot change (momentum recomputes the clubs). The other way round, an aggregate that starts to read a family that does not queue it keeps old figures. | `store.CALCULATED` says what each family queues, `UNCALCULATED_CELLS` which cells of a match queue nothing. A test runs the calculations and compares the tables and cells they read with these two lists: a missing entry fails. Versions still move, so the pages are up to date. |
| **WR-5** | The highlight channels are polled again at each start of a worker process. Kept across a restart, a pass that ran out of time would wait 30 minutes instead of 2. | The time of the last poll is read at the start; a pass cut short keeps the time of its retry. |
| **WR-6** | Results wait for the probable line-ups and the daily check (up to 30 seconds) before they are published. | What is ready is published first, then once more after them. |

Tests: `test_worker_dirty_queue.py` (WR-1, 3, 4), `test_store.py` (WR-4), `test_worker.py` (WR-5, 6).
