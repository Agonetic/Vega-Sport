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

## 4. What the base keeps: action counts, autovacuum, indexes, level digests (265 to 267)

| ID | Failure mode | Expected |
|---|---|---|
| **WR-17** | A club's season is read from kept action counts while the match's actions have changed, are not counted yet, or are gone. | `core.match_actions` stays the only truth. A write on a match's actions makes its counts stale in the same transaction (255's marks); a stale or missing match is counted from its actions, as before. One view defines the counts, for both. |
| **WR-18** | The two seasons to fill after the Deploy hold the worker back. | 32 matches a pass, 5 seconds at most, newest first; until then the former cost, the same figures. |
| **WR-22** | That first fill concerns matches whose links are already filled. Marked as counted on the links' own row, each pass changes a table the API follows (182): the answers it keeps from those links are dropped every 15 seconds, 25 minutes for 3,000 matches, and no figure moved. | The matches still to count are listed in `agg.match_action_sums_due`, which no read of the API follows; the links' rows are locked, not written. A write during the first fill is seen like any other: the match being written is left alone, and a writer that arrives during the count waits, then makes it stale. The list empties once. |
| **WR-23** | Two records of one club are merged (`--mode rotate-team-key`) after their matches were counted: the old club stays in `agg.match_action_sums`, the final check says `incomplete`, and the editions touched are not queued. | The counts of the club that goes are deleted with its other calculated rows. They were already stale, so not served, and the worker counts the match again under the club that stays. |
| **WR-19** | A season's table is vacuumed after 20 % of inserts, a month of matches: a read that stays in an index opens the table for each page written since. The option set on this season's tables is forgotten for the next one. | 1 %, on the tables of the seasons from the one before the current, and in `core.ensure_season_partitions` for those to come. |
| **WR-20** | An index is dropped as a duplicate while a sort, a foreign key or a wide read used it. | Only three go: same first columns, order and condition as a longer one, and as many pages. Four narrower ones stay, listed in the test with the reason. |
| **WR-21** | The digest of a year's level, kept with its run, survives a change of the year's rows: the next year is not computed again. The rows of a published run do change (`panna/identity_cli.py` moves a player's club). | The tables empty it themselves, in the transaction that writes, whoever writes. A digest computed while a writer is at work is not kept. A run without one is hashed as before. |

The sums of `real` columns depend on the order the rows are read in, before this change as after: the kept counts change some
plans, so the last digit of some figures of `agg.team_season_stats` can move once.

Tests: `test_opta_pass_links.py` (WR-17: k8; WR-22: k9, k10), `test_gh418_db_duplicates_and_team_rotation.py` (WR-23: pn110),
`test_bdd_optimisations.py` (WR-19, 20), `test_vague2_worker_optimisations.py` (WR-21).

## 5. The Deploy

None of 264 to 268 is online: the worker and the backfill are stopped first, the base is migrated, then the new worker starts.
The former worker runs on the migrated base (a rollback of the code needs no migration). The new worker does not run on a base
without 265 and 267: the migrations go first, as always.

| ID | Failure mode | Expected |
|---|---|---|
| **WR-24** | A migration meets a long read of the API. 264, 266 and 267 change a table the API reads: they wait 3 seconds at most (`lock_timeout`), a read can last 8. The migration fails, and the Deploy leaves the worker and the backfill stopped until the next one succeeds. | Not while matches are played, nor at 23:00 or 02:00 in Paris (22:00 and 01:00 UTC: the Panna sync and the daily task, which the Deploy waits for, up to 60 minutes each). After a failure, start the Deploy again: each file is committed alone, those already applied are skipped. 265 no longer waits for the readers. |

## 6. The final whistle: two clubs, their players and the table, not the whole edition

A match that ended queued its two clubs and its whole edition, only so that the table was written again: every season row of
the league was read and counted, 8 leagues that end together waited for one another. The first whistle of a match now queues its
clubs and the players of the match (`store.save_matches`), and the pass by club writes the table when it finds it behind the
results (`calculator.TABLE_BEHIND_SQL`). Everything else still takes the edition whole.

| ID | Failure mode | Expected |
|---|---|---|
| **WR-25** | The pass by club leaves a row the whole pass would have written: a table, a season's statistics, a histogram, the players' list, a percentile. | Once the queue is empty, a whole pass finds nothing to change, whether the statistics are stored before the whistle, after it, or never. |
| **WR-26** | A write that is no first whistle is taken for one: a corrected score, a result taken back or awarded, extra time played after a final whistle, a match first seen finished, a club or an edition that changes with it, a match linked to another source's. | The edition whole, as before. A first whistle is a known match between its two known clubs, in its own edition, never finished before (`first_finished_at`). |
| **WR-27** | The table of an archive, of another source's cup, or of an old edition whose matches the base no longer has in full is written again from what is left. | Archives and those cups are taken whole, as before. A pass by club looks at a table only where a match of these clubs ended in the last 7 days. |
| **WR-28** | Groups, a final played after the groups, the first match of a season (no row yet), its last one. | The table's own query, not a copy of it: the same groups, the same order, the same rows. |
| **WR-29** | The edition was never calculated, or its table was already wrong for a club that did not play. | A row that differs and that no queued club explains asks for the whole pass, at the next call. |
| **WR-30** | Two matches end together; a club plays twice in a few days; a whistle arrives while the same clubs are calculated. | The marks carry a revision: a mark made during the pass stays and is taken by the next one. A club still queued explains its row: no whole pass for it. |
| **WR-31** | What followed the whole pass no longer happens: versions, `ops.dirty_editions` (previews, projections, the home page, publication), the cohorts' percentiles, the run's record. | The same rows are marked. The histogram and the players' list follow when the edition has been quiet for 30 s, 120 s at most, as they do for a match's statistics; the request is stored (`ops.deferred_edition_rollups`). |
| **WR-32** | The worker is killed in the middle. | One transaction per edition: nothing is written, the marks stay, the next worker does it all again. |
| **WR-33** | A case nobody thought of leaves a wrong row until the next correction. | Every night (`models.refresh_daily`), each edition where a match ended since the last daily pass is taken whole. It is asked for before anything else of the daily pass, so that a step that fails night after night does not take it away. |
| **WR-34** | The whole passes are many (the night's round, a day of corrections), or one of them fails. | Clubs go first, then the editions where a match has also just ended, then the longest asked for; past 60 s the others wait for the next call. By number, an edition corrected again and again held back all those after it. An edition whose pass or whose players' list fails keeps its marks; the others, their lists and the cohorts are done. Three failures past the 60 s end the call: the database is in trouble, and the next call reads the matches that ended since. |

Points a league takes from a club are not in `agg.standings`, before as after: they come from the official table, which the views
set beside ours. The rows being the same, so is the choice.

A `real` sum depends on the order the rows are read in (§4). The pass by club and the whole pass read them by different plans, so
the last digit of a figure can differ between the two, as it already does after each match's statistics.

The former worker reads these marks as a pass by club, without the table: after a rollback, the matches that ended in the last
minutes enter the table at the next final whistle of their edition, or at once with a `competition_season` mark.

Tests: `test_final_whistle.py` (WR-25 to 34), `test_audit_club_aggregates.py` (WR-26).
