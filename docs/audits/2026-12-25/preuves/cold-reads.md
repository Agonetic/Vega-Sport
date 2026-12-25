# The directory at the 8-second limit: what was measured

25 December 2026. Failure modes: [`../FAILURE_MODES_COLD_READS.md`](../FAILURE_MODES_COLD_READS.md). "Before" is `main` at `ddae0f95f0`, "after"
the same with this change.

## Production, from outside

One plain request at a time through the distribution; the base's time is the answer's own `Server-Timing`. No plan and no table of production was
read. The last two came after the Deploy that lightened the home (migrations 263 to 273).

| UTC | Read | Answer | Base |
|---|---|---|---|
| 03:04–03:09 | directory, home matches, 2026/2027, every competition | 503, then 200 | 8,018 ms, then 3,281 ms |
| 03:04–03:09 | the same, 2025/2026 | 503, 503 | – |
| 03:04–03:09 | the same, 2025/2026, one competition | 200, 200 | 3,381 ms, then 722 ms |
| 03:04–03:09 | directory without a filter | 200 | 989 ms |
| 06:03 | directory by goals, 2026/2027, every competition | 200 | 7.1 s in all |
| 06:03 | players in form, 2026/2027, every competition | 200 | 7.1 s in all |
| 06:41 | directory, a search for « a », 2026/2027, every competition | 200 | 7,961 ms |
| 06:41 | the same for « jo », then « ma » | 200, 200 | 396 ms, 891 ms |
| 12:51 | directory by goals, 2026/2027, every competition | 200 | 5,720 ms |
| 12:51 | players in form, 2026/2027, every competition | 503 | 8,012 ms |

## The local base

PostgreSQL 18.6 with the production settings that matter here (`statement_timeout` 8 s, `jit` off, no parallel worker, `random_page_cost` 1.1,
`effective_io_concurrency` 200), 1 GB of buffers, the whole schema up to migration 273, and three seasons filled to production's counts for what
the home and the directory read: matches, appearances, grades, season totals, prepared appearances. Line-ups, events, standings and ratings are
empty. The local disk answers about ten times faster than production's: pages are compared, not seconds. "Empty" is a server restarted just before
the statement.

### After a day of matches

7,273 rows rewritten in each of `agg.player_season_stats` and `agg.player_list_editions`, as two days of matches do, then the home of Sunday 6
December, every competition, empty buffers.

| | From the disk |
|---|---|
| all pages marked | 3,410 |
| after the matches, before any `VACUUM` | 9,586 |
| after a `VACUUM` | 3,411 |

This says what a late `VACUUM` costs, not when it starts. With the former settings it starts above 2 % of the table: 3,278 rows in the first and
10,256 in the second on this base of three seasons, so these matches reach the first alone; more in production, whose tables hold more seasons. With
migration 275, above 500 rows whatever the seasons.

`backend/tests/test_index_only_tables.py` holds the reason for `vacuum_index_cleanup`: without it, the `VACUUM` of a few rows leaves 3 pages
unmarked, and they stay so.

### The directory, "home matches", every competition, empty buffers

| Season | Appearances | From the disk | Temporary blocks | Time |
|---|---|---|---|---|
| 2026/2027 | prepared | 4,502 | 0 | 0.4 s |
| | not prepared | 12,563 | 25,400 | 2.1 s |
| 2025/2026 | prepared | 7,164 | 0 | 0.7 s |
| | not prepared | 23,177 | 48,488 | 3.7 s |

Line-ups are missing from this base: production's unprepared read is longer.

### A whole season over every competition, on a slow disk

The same base on a simulated disk: each read of a file waits 1.3 ms, plus its size at 125 MB/s, so that pages asked for together wait once.
Production's planner settings, nothing in memory, no time limit; the lists of positions and clubs filled from the appearances, as the calculator does.
"In memory": the same read again. A model of the disk, not production: it compares two plans.

| Every competition | | Before | After | In memory |
|---|---|---|---|---|
| players in form | 2026/2027 | 18.4 s | **2.8 s** | 567 → 522 ms |
| players by goals | 2026/2027 | 10.0 s | **3.0 s** | 173 → 165 ms |
| | 2025/2026 | 11.8 s | **3.2 s** | 232 → 205 ms |
| a position, by goals | 2026/2027 | 10.3 s | **3.3 s** | 528 → 528 ms |
| no filter | 2026/2027 | 2.4 s | 2.5 s | 146 → 147 ms |
| by grade | 2026/2027 | 2.5 s | 2.5 s | 145 → 158 ms |
| a search: « martin » | 2026/2027 | 1.9 s | 1.8 s | 26 → 28 ms |
| a search that finds nearly everyone: « a » | 2026/2027 | 10.9 s | 10.1 s | 423 → 423 ms |

The pages are about as many, but asked for ahead and up to 16 at a time. Players by goals: 5,991, then 5,765, for 2026/2027; 6,941, then 6,643, for
2025/2026. Players in form: 11,103 pages and 5,174 temporary blocks, then 10,061 and none.

The server process holds more memory while it answers: 32 MB at most for the players by goals (25 before), 52 for the players in form (25), 28 for a
position (26), 42 for the search that finds nearly everyone (the same).

**Same answers:** 109 requests of the directory and of the players in form (scopes, orders, positions, searches, pages, clubs, whole selections)
through both versions of the code: 109 identical bodies.

`infra/aws/database.yaml` sets no `io_method`: PostgreSQL 18's default, `worker`, was used here. Not checked on RDS, whose disk gives the real gain
after the Deploy.

### The preparation itself

Measured before migrations 263 to 273. One pass of the calculator, buffers empty: 12 to 23 ms to look at 2,000 matches already prepared (62 to 497
pages), 13 to 71 ms to prepare 64 (405 pages at most). About 99,000 finished matches from 2021/2022 to 2025/2026: some 1,550 passes of the 15-second
loop, 7 hours after the Deploy at the least (a correction that waits takes the whole pass), and 0.5 to 0.7 GB in the 120 GB already allocated. A page
with a match that is refused, its 64 matches then tried one by one: 0.17 s.

## After the Deploy

- the worker's log ends the first round with `dated_player_round prepared=…`; six hours later the next one prepares only the matches finished since
  that nobody queued (without a line-up or a figure), and says nothing when there is none;
- `/api/read/players?...&venue=home` of 2025/2026 with every competition: its first read may still reach the limit (about 7,000 pages), the next
  answers in less than a second or two;
- `/api/read/players?season=2026/2027&leagues=all&sort=goals` and `/api/player-form?season=2026/2027`, on a `Miss` early in the morning: about 3 s, for
  6 to 8 before.
