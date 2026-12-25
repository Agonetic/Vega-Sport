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

## 2. The probable line-ups (every 15 minutes)

The run was skipped while the fingerprint of three whole seasons was the last run's: while matches are played, a match of any
club moved it, and all the elevens were computed and written again with the same rows.

| ID | Failure mode | Expected |
|---|---|---|
| **WR-7** | An input of the calculation is not in the fingerprint: a stale eleven stays on the page. | The fingerprint holds everything the calculation reads and nothing else: the rows of each club's last elevens, what the base holds of their sheets and the matches' revisions (`_sheets_signature`, hashed there), and the facts as read (roles, appearances, absences, clubs, squads, links). |
| **WR-8** | A sheet changes while the run reads. | The signature is taken before the sheets are read: the next run sees another one and computes. |
| **WR-9** | A page read again at Transfermarkt with nothing new in it moves the fingerprint (61ap). | A suspension's reading counts as recent or not, a squad's by the last appearances it is not before: what the calculation asks of the date. |
| **WR-10** | The stored rows were changed or emptied by someone else. | Computed again (as before). |

Tests: `test_probable_lineups.py`, `test_gh394_speed_and_worker.py`, `test_audit_club_aggregates.py`, `test_score_vega_role_readers.py`.
The rule W4 of `db_guardrails.py` names the function that hashes the inputs. It now names `_sheets_signature`, and fails when
that function is not found: renamed, the old rule would have passed for want of a function to read.

## 3. The calculations of an edition, its cohorts and the grades

| ID | Failure mode | Expected |
|---|---|---|
| **WR-11** | Goals conceded by position: the opponents' line-ups are read again for every player, 9 million comparisons an edition. Joined another way, a side without a formation, a player without a line-up or a position 0 is lost or counted twice. | The same rows as the former query, both ways. The position is computed once per distinct key, over the keys' own window: no join can multiply a player. |
| **WR-12** | Grades on arrival: every finished match is read 1,356 times a day to find none due. Found by index, a match without a kick-off time, or played far from its season's dates, is missed. | The same matches in the same order as the former query, whatever the clock (69m). |
| **WR-13** | Percentiles: a cohort's rows are deleted and written again, unchanged. | Only the rows that moved are written; those that no longer belong are deleted. A second pass writes and locks nothing. |
| **WR-14** | The four cohorts of an edition share one reading of the players' position groups: a match written during the pass leaves the last ones with the old groups. | The groups are kept with the version of their editions, asked before each cohort. Another version: read again. |
| **WR-15** | Match grades and the player index: `ON CONFLICT ... WHERE` refuses an unchanged row, but locks it, which is a write (70 MB of WAL a run). | The unchanged rows are left out before the upsert, by the upsert's own condition. |
| **WR-16** | A cohort's role scores are deleted without an index on the cohort. | 268 adds it; the key of the table and its rows do not change. |

Tests: `test_audit_club_aggregates.py` (WR-11), `test_grades_on_arrival.py` (WR-12), `test_models.py` (WR-13, 14),
`test_scoring_coherence_fixes.py` (WR-15), `test_deploy_migrations.py` (WR-16).
