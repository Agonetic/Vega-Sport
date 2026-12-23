# A text searched in the directory with a venue, role, result or period: before and after, 23 December 2026

Branch `claude/directory-name-search`, compared with main (`175305a3`). Failure modes, written first:
[`FAILURE_MODES_DIRECTORY_SEARCH.md`](../../FAILURE_MODES_DIRECTORY_SEARCH.md). Tests: `backend/api/test/directory-search.test.mjs`.

## In production, before

Read API, `total` of `server-timing`, not held by the CDN, 23 December, one request each.

| Search | Players found | Time |
|---|--:|--:|
| 2026/2027, rare name | 2 | 6.6 s |
| 2026/2027, common name | 109 | 4.1 s |
| 2026/2027, full name | 0 | 4.0 s |
| 2026/2027, club | 46 | 4.2 s |
| 2026/2027, league | 493 | 4.0 s |
| 2026/2027, two letters | 15,134 | 4.3 s |
| 2025/2026, name, wins | 208 | 4.8 s |
| 2026/2027, name, since Sept | 8 | 4.0 s |
| 2026/2027, name, forwards | 25 | 4.2 s |
| 2026/2027, name, seven leagues | 5 | 0.5 s |
| 2026/2027, name, one league | 1 | 1.4 s |
| 2026/2027, name, no filter | 119 | 0.7 s |

## Measured here

The API's real handler, in process, as `vega_read`, PostgreSQL 18, **synthetic data at production's size**, everything in memory. One
warm-up, three timed runs, the median. Pages are what a cold request must fetch.

| Request | Before (ms) | After (ms) | Faster | Pages before | after | Temp blocks before | after | Status, answer |
|---|--:|--:|--:|--:|--:|--:|--:|---|
| 2026 home, a name | 1292 | 223 | 5.8× | 19,730 | 6,468 | 40,693 | 0 | 200/200 identical |
| 2026 home, a club | 1502 | 260 | 5.8× | 20,207 | 9,962 | 56,627 | 0 | 200/200 identical |
| 2026 home, two letters | 1507 | 286 | 5.3× | 20,624 | 12,576 | 56,627 | 0 | 200/200 identical |
| 2025 home, a name | 1943 | 318 | 6.1× | 29,595 | 14,061 | 66,182 | 38 | 200/200 identical |
| 2025 home, a club | 2275 | 387 | 5.9× | 30,065 | 24,869 | 94,370 | 38 | 200/200 identical |
| 2025 home, two letters | 2305 | 418 | 5.5× | 30,451 | 27,484 | 94,370 | 38 | 200/200 identical |
| 2026 home, one letter | 1581 | 369 | 4.3× | 20,645 | 12,946 | 61,273 | 0 | 200/200 identical |
| 2026 home, a full name | 1453 | 81 | 17.9× | 19,806 | 6,934 | 56,627 | 0 | 200/200 identical |
| 2026 home, club of two words | 1498 | 193 | 7.8× | 20,207 | 10,458 | 56,627 | 0 | 200/200 identical |
| 2026 home, a competition | 1516 | 217 | 7.0× | 20,279 | 12,264 | 56,627 | 0 | 200/200 identical |
| 2026 home, nobody | 1270 | 220 | 5.8× | 19,730 | 6,458 | 40,693 | 0 | 200/200 identical |
| 2026 wins, a name | 1100 | 206 | 5.3× | 19,639 | 6,468 | 31,344 | 0 | 200/200 identical |
| 2026 since 1 Sept, a name | 1848 | 238 | 7.8× | 19,827 | 6,468 | 68,553 | 46 | 200/200 identical |
| 2026 home forwards, a name | 1895 | 217 | 8.7× | 19,582 | 6,468 | 56,946 | 0 | 200/200 identical |
| 2026 home by goals, a name | 1390 | 63 | 22.2× | 19,730 | 3,720 | 42,381 | 0 | 200/200 identical |
| 2026 home by goals, two letters | 1592 | 336 | 4.7× | 20,331 | 21,062 | 58,494 | 568 | 200/200 identical |
| 2026 home, a name, Europe | 231 | 90 | 2.6× | 9,024 | 4,386 | 5,080 | 0 | 200/200 identical |
| 2026 home, a name, one league | 390 | 59 | 6.6× | 177,388 | 3,144 | 0 | 0 | 200/200 identical |
| 2026 home, no search | 301 | 300 | 1.0× | 10,391 | 10,391 | 0 | 0 | 200/200 identical |
| 2026 a name, no filter | 71 | 71 | 1.0× | 97,693 | 97,693 | 0 | 0 | 200/200 identical |
| 2026 a club of two words, no filter | 953 | 82 | 11.6× | 1,641,167 | 101,639 | 2,825 | 0 | 200/200 identical |

Beyond the tests, 331 random fragments of players' texts (names, clubs, competitions, across them) with seven sets of filters over a
short period gave the same answers on main and on the branch.

## Cause and changes

Whatever was typed, the clubs, competitions, latest match and forty statistics of all 37,000 players were worked out and copied to
disk, to build the text each one is compared with.

| Search | Change |
|---|---|
| One word | It lies in one field. Each player gets a yes or no from his clubs and competitions as his appearances are summed, the read the ranking already does; names and aliases come from their index. No text is built, for two players found or for everyone |
| Several words | Which field can hold the longest word, and what that field then looks like (`fieldPatterns`), finds the players first; their appearances alone are read, and the whole text still decides |
| One word, ordered by another statistic | The same, beyond two letters: the statistic is read for the players found |
| One league | The prepared facts, as several leagues already did, instead of the live tables |

The phrase patterns serve the unfiltered search too: a club of two words there is 11 times faster.

No migration.

## Not changed

A name with no filter; a whole selection or named clubs with a text that almost everyone has.

## Reproduce

`../../../2026-12-22/preuves/read-api-10x/seed.sql` and `seed_rollups.sql` on a migrated empty base, the prepared facts of 2025
(`agg.refresh_dated_player_facts`), 3,000 aliases, then `node bench.mjs <tree> <label> <out>` for each tree and
`node bench.mjs --compare <out> before after`. The script and raw results stay on the machine that made them: `.gitignore` keeps only the
Markdown of an audit.
