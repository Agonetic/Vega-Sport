# Failure modes: the home page that answers 503

Written with the code (25 December 2026). Tests: `backend/api/test/home.test.mjs` and `home-calendar-year.test.mjs` (HR-A…).

`GET /api/read/home` is two statements: its version, then the page in one statement of some sixty lists. On a cold cache, or on a connection
that has never planned it, the second one came close to the 8 s limit, and past it on 25 December 2026 at 02:38 and 02:42 UTC: the first
visitor waited, then got a 503. Its cost was in lists the planner misjudged, and in the memory a connection takes to plan it.

## A. The statement, lighter

- **A1.** A list rewritten to be estimated right loses, adds or repeats a row. Each one is compared with the text it replaced, `EXCEPT ALL` both
  ways, for all competitions, one league, calendar-year leagues, no league and an archive.
- **A2.** From 20 December to 31 July two seasons are read: a list that takes one season at a time forgets the other, or keeps the last result
  of each instead of the latest of both. Same comparison on 10 December, in February, on the last minute of 30 June and the first of 1 July.
- **A3.** The covering index of the weekly grades (201) is written with each grade and never read: its predicate is one the column's `NOT NULL`
  already proves, which PostgreSQL 17 and later drop. The same index without the predicate is read, and alone.
- **A4.** `api.fixtures` joins 18 relations. Named four times, it was planned four times, on every connection of the pool: planning took
  51 to 63 MB a connection. It is read once, for the matches the page shows.
- **A5.** A Monday, or a week whose only results came without grades: the page shows the week before, through lists of its own. They take the
  same form as the week's.
- **A6.** A source that does not measure expected goals leaves a total of 0, not an absence. The « clinical » board ranked such a scorer first
  (« 6 goals, 0.0 xG »). Four goals never come from 0.0 xG: he leaves the board. A real total, even of 0.1, stays. This is the only change of the
  answer.
- **A7.** No match at all (no league, a season without a result): the same empty page as before, 200 and not an error.

## Not covered

- Planning still takes 34 to 44 MB on a connection's first home. Reading the views' text less often is what lowered it; the planner's settings
  (`join_collapse_limit`, `geqo`) gain 6 MB at best and make the statement slower, and a prepared statement with a generic plan
  (`plan_cache_mode`) keeps the plan in memory and reads the partitions of every season.
- The lists of the season's scorers still write 474 temporary blocks for all competitions (`season_stats`, more rows than `work_mem` holds), as
  before.
