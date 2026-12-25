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
| 06:03 | directory by goals, 2026/2027, every competition | 200 | 7.1 s in all |
| 06:03 | players in form, 2026/2027, every competition | 200 | 7.1 s in all |
| 06:41 | directory, a search for « a », 2026/2027, every competition | 200 | 7,961 ms |
| 06:41 | the same for « jo », then « ma » | 200, 200 | 396 ms, 891 ms |

## The local base

PostgreSQL 18.6 with the production settings that matter here (`statement_timeout` 8 s, `jit` off, no parallel worker, `random_page_cost` 1.1,
`effective_io_concurrency` 200), 1 GB of buffers, the whole schema up to migration 262, and three seasons filled to production's counts for what
the home and the directory read: matches, appearances, grades, season totals, prepared appearances. Line-ups, events, standings and ratings are
empty: the parts of the home that read them cost nothing here, so production's totals are higher. The local disk answers about ten times faster
than production's: pages are compared, not seconds. "Empty" is a server restarted just before the statement.

### The home, empty buffers

| Home read as of | Competitions | | Pages touched | From the disk |
|---|---|---|---|---|
| Sunday 6 December, 22:30 | every one | before | 175,176 | 10,486 |
| | | after | **34,873** | **3,392** |
| | the site's ten | before | 42,068 | 2,444 |
| | | after | **20,153** | **1,149** |
| 25 December, 02:28 | every one, two seasons | before | 44,000 | 3,958 |
| | | after | **25,078** | **2,380** |
| | the site's ten | before | 13,624 | 1,137 |
| | | after | 15,796 | **879** |

"Two seasons": since 20 December this home also reads the calendar-year leagues' 2027 editions, and production has three of them. With one season
(no such edition), 3,960 and 2,525. No temporary block anywhere. The last line touches more pages in memory and fewer on the disk; the disk is what
production waits for.

On the Sunday nearly all the gain comes from the week's grades (7,399 pages, now 714). On 25 December also from the Champions League's own matches
(240 pages) and from the season's ten best grades, which no answer carried: their 435 pages and the matches of ten more leaders are no longer read.
The largest part left is the season's totals, read whole from two indexes: about 800 of the 2,380 pages.

An estimate, to check after the Deploy. The 8.1 s of 02:00, less the 0.8 s the same answer takes from memory, are at most 1.8 ms a page: production
reads more than this base, whose empty tables cost nothing. In the same state the home would take 5.2 s at most, and 7.1 s on a Sunday evening with
nothing in memory: under the limit, not far under it.

**Same answers:** 140 requests (scopes, seasons, days, archives), 70 on a base with one season in progress and 70 on one with a 2027 edition, read
through both versions of the code: 140 identical bodies, 0 different; 38.6 s in all before, 24.6 s after.

### After a day of matches

7,273 rows rewritten in each of `agg.player_season_stats` and `agg.player_list_editions`, as two days of matches do; the home of 6 December, every
competition, empty buffers, before the last correction of the grades.

| | From the disk |
|---|---|
| all pages marked | 3,696 |
| after the matches, before any `VACUUM` | 9,607 |
| after a `VACUUM` | 3,806 |

This says what a late `VACUUM` costs, not when it starts. With the former settings it starts above 2 % of the table: 3,300 rows on this base of three
seasons, which these matches exceed; more in production, whose tables hold more seasons. With migration 264, above 500 rows whatever the seasons.

`backend/tests/test_index_only_tables.py` holds the reason for `vacuum_index_cleanup`: without it, the `VACUUM` of a few rows leaves 3 pages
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

### A whole season over every competition, on a slow disk

The same base on a simulated disk: each read of a file waits 1.3 ms, plus its size at 125 MB/s, so that pages asked for together wait once.
Production's planner settings, nothing in memory, no time limit; the lists of positions and clubs filled from the appearances, as the calculator does.
"In memory": the same read again. A model of the disk, not production: it compares two plans.

| Every competition | | Before | After | In memory |
|---|---|---|---|---|
| players by goals | 2026/2027 | 10.0 s | **3.1 s** | 184 → 169 ms |
| | 2025/2026 | 12.0 s | **3.5 s** | 218 → 203 ms |
| players in form | 2026/2027 | 15.3 s | **3.5 s** | 533 → 510 ms |
| | 2025/2026 | 10.5 s | **2.8 s** | 301 → 290 ms |
| a position, by goals | 2026/2027 | 12.6 s | **4.9 s** | 481 → 415 ms |
| a search: « martin » | 2026/2027 | 8.9 s | **2.4 s** | 42 → 40 ms |
| a search that finds nearly everyone | 2026/2027 | 17.1 s | **8.1 s** | 979 → 962 ms |
| home matches, a result, a period (F2) | 2025/2026 | 11.4 s | 11.4 s | – |
| ten competitions, one competition, chosen clubs | both | 1.1 to 3.8 s | the same | – |

The pages are as many or more, but asked for ahead and up to 16 at a time. Players by goals: 5,822 pages, then 5,595, for 2026/2027; 7,055, then
15,530, for 2025/2026, where the planner reads the table whole, its three seasons in a row. With nine seasons in the table, as production has more
than three, it takes the season's pages alone: 5,487 and 6,643, in 2.9 and 3.2 s for 10.0 and 11.7 before.

Without the memory setting these sorts write 759 to 2,405 temporary blocks; the players in form wrote up to 5,174 before, none now. The server
process holds more memory while it answers: 36 MB at most for the players by goals (25 before), 52 for the players in form (24), 63 for a search that
finds nearly everyone (45).

**Same answers:** 109 requests of the directory and of the players in form (scopes, orders, positions, searches, pages, clubs, whole selections)
through both versions of the code: 109 identical bodies.

`infra/aws/database.yaml` sets no `io_method`: PostgreSQL 18's default, `worker`, was used here. Not checked on RDS, whose disk gives the real gain
after the Deploy.

### The preparation itself

One pass of the calculator, buffers empty: 12 to 23 ms to look at 2,000 matches already prepared (62 to 497 pages), 13 to 71 ms to prepare 64 (405
pages at most). About 99,000 finished matches from 2021/2022 to 2025/2026: some 1,550 passes of the 15-second loop, 7 hours after the Deploy at the
least (a correction that waits takes the whole pass), and 0.5 to 0.7 GB in the 120 GB already allocated. A page with a match that is refused, its 64
matches then tried one by one: 0.17 s.

## After the Deploy

- the worker's log ends the first round with `dated_player_round prepared=…`; six hours later the next one prepares only the matches finished since
  that nobody queued (without a line-up or a figure), and says nothing when there is none;
- `/api/read/players?...&venue=home` of 2025/2026 with every competition: its first read may still reach the limit (about 7,000 pages), the next
  answers in less than a second or two;
- the home of 2026/2027 with every competition, on a `Miss`: no 503, `Server-Timing` below 6 s, a few hours apart;
- `/api/read/players?season=2026/2027&leagues=all&sort=goals` and `/api/player-form?season=2026/2027`, on a `Miss` early in the morning: about 3 s, for
  7 before.
