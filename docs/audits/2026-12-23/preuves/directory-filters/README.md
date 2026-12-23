# The directory by venue, role, result or period: before and after, 23 December 2026

Branch `claude/home-away-filter`, compared with main (`64c8fece`). Failure modes, written first:
[`FAILURE_MODES_DIRECTORY_FILTERS.md`](../../FAILURE_MODES_DIRECTORY_FILTERS.md). Tests: `backend/api/test/directory-filters.test.mjs`.

## In production, before

Read API, `total` of `server-timing`, not held by the CDN, 23 December. The home filter is not slower than the others: the first one
asked reads the season from the disk.

| Season | First filter asked | The next ones |
|---|--:|--:|
| 2025/2026, starters first, then home | 5.0 s | 2.5 to 2.8 s |
| 2026/2027, starters first, then home | 3.5 s | 1.8 to 2.2 s |
| 2026/2027, home + forwards | 7.3 s | 4.7 s |

## Measured here

The API's real handler, in process, as `vega_read`, PostgreSQL 18, **synthetic data at production's size**, six seasons of prepared
facts (4.1 million appearances). One warm-up, three timed runs, the median; everything in memory. Main ran with the former key.
Pages are what a cold request must fetch: the disk is what the milliseconds below do not show.

| Request | Before (ms) | After (ms) | Faster | Pages before | after | Temp blocks before | after | Status, answer |
|---|--:|--:|--:|--:|--:|--:|--:|---|
| 2026 home | 859 | 296 | 2.9× | 78,219 | 10,451 | 12,058 | 0 | 200/200 identical |
| 2026 starters | 711 | 304 | 2.3× | 85,604 | 10,291 | 7,732 | 0 | 200/200 identical |
| 2026 wins | 738 | 280 | 2.6× | 75,643 | 10,595 | 11,299 | 0 | 200/200 identical |
| 2026 since 1 Sept | 764 | 325 | 2.4× | 80,353 | 10,461 | 5,940 | 0 | 200/200 identical |
| 2026 home by goals | 748 | 353 | 2.1× | 67,532 | 18,840 | 15,458 | 1,487 | 200/200 identical |
| 2026 home forwards | 2117 | 917 | 2.3× | 70,475 | 13,239 | 84,967 | 9,648 | 200/200 identical |
| 2025 home | 1136 | 410 | 2.8× | 85,207 | 15,563 | 23,830 | 0 | 200/200 identical |
| 2025 starters | 872 | 412 | 2.1× | 82,693 | 15,525 | 15,550 | 0 | 200/200 identical |
| 2025 wins | 1106 | 384 | 2.9× | 95,146 | 15,452 | 22,740 | 0 | 200/200 identical |
| 2025 since 1 Sept | 1173 | 480 | 2.4× | 86,512 | 15,562 | 10,211 | 0 | 200/200 identical |
| 2025 home by goals | 1110 | 530 | 2.1× | 78,054 | 30,851 | 28,911 | 2,327 | 200/200 identical |
| 2025 home forwards | 2950 | 1359 | 2.2× | 84,210 | 20,800 | 157,079 | 13,384 | 200/200 identical |
| 2026 one week | 417 | 142 | 2.9× | 58,003 | 6,688 | 1,689 | 0 | 200/200 identical |
| 2026 home, page 60 | 788 | 328 | 2.4× | 78,252 | 14,654 | 12,058 | 0 | 200/200 identical |
| 2026 home, page 1500 | 835 | 409 | 2.0× | 71,297 | 14,764 | 13,631 | 1,573 | 200/200 identical |
| 2026 home wins, defenders | 1572 | 507 | 3.1× | 72,936 | 13,347 | 50,506 | 3,007 | 200/200 identical |
| 2026 home, by name search | 2001 | 1611 | 1.2× | 76,024 | 20,573 | 87,084 | 56,683 | 200/200 identical |
| 2026 home by score | 754 | 326 | 2.3× | 76,854 | 17,985 | 12,058 | 0 | 200/200 identical |
| 2026 home, Europe | 309 | 89 | 3.5× | 56,270 | 4,862 | 0 | 0 | 200/200 identical |
| 2026 since August, Europe | 328 | 107 | 3.1× | 56,093 | 4,686 | 777 | 677 | 200/200 identical |
| 2026 home, one league | 101 | 104 | 1.0× | 167,850 | 167,216 | 0 | 0 | 200/200 identical |
| 2026 Europe, whole profile | 748 | 808 | 0.9× | 13,297 | 13,604 | 13,429 | 13,779 | 200/200 identical |
| 2026 no filter | 153 | 153 | 1.0× | 5,568 | 5,568 | 0 | 0 | 200/200 identical |

## Causes and changes

| Cause | Change |
|---|---|
| The planner expects ten matches from a list it has not read, one appearance in two hundred at home, 16 matches since September: it hashes the season's appearances and sorts them, on disk | Readiness is a flag of the picked matches; a wide read names the season alone; venue, result and long periods are a `CASE`, half of the rows for the planner |
| Sums by player and competition, then by player | By player at once; by competition for the page only |
| Without nested loops (which the rest of the statement needs), names, photos and scores are read whole for twenty players | Four functions (257), planned apart, given the page's ids |
| Whole rows of forty columns | The primary key carries the six the default ranking and a position need (257): 192 MB here, 2 s to build |
| A position asked: every player's clubs, latest matches and all forty columns | Every player's minutes by position, from the index |

The calculator's refresh of 32 matches costs what it did: 9.3 ms against 9.1 when nothing changed, 18.8 against 18.7 when every row
did (medians of twelve).

## Not changed

A name searched with these filters (1.2×), one league named, a whole selection, no filter.

## Reproduce

`../../../2026-12-22/preuves/read-api-10x/seed.sql` and `seed_rollups.sql` on a migrated empty base, the prepared facts of the five past
seasons (`agg.refresh_dated_player_facts`), then `node bench.mjs <tree> <label> <out>` for each tree and `node bench.mjs --compare <out> before after`.
`bench.mjs` and both runs' raw results stay beside this file on the machine that made them: `.gitignore` keeps only the Markdown of an audit.
