# The reads that end at the 8-second limit: what was measured

25 December 2026. Failure modes: [`../FAILURE_MODES_COLD_READS.md`](../FAILURE_MODES_COLD_READS.md).

## Production, from outside

One plain request at a time through the distribution; the base's time is the answer's own `Server-Timing`. No plan and no table of production was
read.

| UTC | Read | Answer | Base |
|---|---|---|---|
| 01:38:22 | home 2026/2027, every competition (last check of a Deploy) | 503 | not said |
| 02:00:44 | the same | 200 | 8,130 ms |
| 02:01:14 | home 2025/2026, every competition | 200 | 2,138 ms |
| 02:10:58 | home 2026/2027, every competition | 503 | 8,082 ms |
| 02:13:10 | home 2026/2027, the site's ten competitions | 200 | 3,748 ms |
| 02:24:23 | home 2026/2027, every competition | 200 | 822 ms |
| 02:28:51 | the same | 503 | 8,276 ms |
| 03:04–03:09 | directory, home matches, 2026/2027, every competition | 503, then 200 | 8,018 ms, then 3,281 ms |
| 03:04–03:09 | the same, 2025/2026 | 503, 503 | – |
| 03:04–03:09 | the same, 2025/2026, one competition | 200, 200 | 3,381 ms, then 722 ms |
| 03:04–03:09 | directory without a filter | 200 | 989 ms |

## The local base

PostgreSQL 18.6 with the production settings that matter here (`statement_timeout` 8 s, `jit` off, no parallel worker, `random_page_cost` 1.1,
`effective_io_concurrency` 200), 1 GB of buffers, the whole schema up to migration 262, and three seasons filled to production's counts for what
the home and the directory read: matches, appearances, grades, season totals, prepared appearances. Line-ups, events, standings and ratings are
empty: the parts of the home that read them cost nothing here, so production's totals are higher. The local disk answers about ten times faster
than production's: pages are compared, not seconds. "Empty" is `pg_buffercache_evict_all()` before the statement.

### The home, empty buffers

| Home read as of | Competitions | | Pages touched | From the disk | Time |
|---|---|---|---|---|---|
| Sunday 6 December, 22:30 | every one | before | 171,945 | 10,373 | 764 ms |
| | | after | **47,893** | **3,696** | 353 ms |
| | the site's ten | before | 39,328 | 2,413 | 147 ms |
| | | after | **18,894** | **1,167** | 135 ms |
| 25 December, 02:28 | every one | before | 41,602 | 3,845 | 853 ms |
| | | after | **38,931** | **2,824** | 488 ms |
| | the site's ten | before | 12,078 | 1,107 | 178 ms |
| | | after | 15,731 | **899** | 223 ms |

No temporary block in any of the eight. The last line touches more pages in memory and fewer on the disk; the disk is what production waits for.

An estimate, to check after the Deploy: if production reads as many pages as this base, the 8.1 s of 02:00 are 0.8 ms a page, and 3,696 pages about
3 s.

**Same answers:** 70 requests (scopes, seasons, days, archives, one season or two) read through both versions of the code on this base: 70 identical
bodies, 0 different; 23.2 s in all before, 16.6 s after.

### After a day of matches

7,273 rows rewritten in each of `agg.player_season_stats` and `agg.player_list_editions`, as two days of matches do; the home of 6 December, every
competition, empty buffers.

| | From the disk |
|---|---|
| all pages marked | 3,696 |
| after the matches, before any `VACUUM` | 9,607 |
| after the `VACUUM` that migration 264 lets start | 3,806 |

`backend/tests/test_index_only_tables.py` holds the reason for `vacuum_index_cleanup`: without it, the `VACUUM` of a few rows leaves 3 and 2 pages
unmarked, and they stay so.

### The directory, "home matches", every competition, empty buffers

| Season | Appearances | From the disk | Temporary blocks | Time |
|---|---|---|---|---|
| 2026/2027 | prepared, pages marked | 4,203 | 0 | 0.63 s |
| | prepared, no page marked | 9,756 | 0 | – |
| | not prepared | 16,441 | 25,400 | 2.5 s |
| 2025/2026 | prepared, pages marked | 6,526 | 0 | 0.75 s |
| | not prepared | 30,086 | 48,488 | 5.1 s |

Line-ups are missing from this base: production's unprepared read is longer.

### The preparation itself

One pass of the calculator, buffers empty: 12 to 23 ms to look at 2,000 matches already prepared (62 to 497 pages), 13 to 71 ms to prepare 64 (405
pages at most). About 99,000 finished matches from 2021/2022 to 2025/2026: some 1,550 passes of the 15-second loop, about 7 hours after the Deploy,
and 0.5 to 0.7 GB in the 120 GB already allocated.

## After the Deploy

- the worker's log ends the first round with `dated_player_round prepared=…`; a second round, six hours later, writes nothing;
- `/api/read/players?...&venue=home` of 2025/2026 with every competition answers under 8 s on its first read, and in less than a second on the next;
- the home of 2026/2027 with every competition, on a `Miss`: `Server-Timing` below 4 s, twice, a few hours apart.
