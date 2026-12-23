# Read API: before and after, 22 and 23 December 2026

Branch `claude/perf-read-api-10x`, compared with main (`de25b3ce`). Failure modes, written first:
[`FAILURE_MODES_READ_API_10X.md`](../../FAILURE_MODES_READ_API_10X.md). Tests: `backend/api/test/read-10x.test.mjs`.

## What was measured

The API's real handler, in process, as the role `vega_read`, on PostgreSQL 18 in a local container with **synthetic data at
production's size** (121,000 matches, 2.2 million player rows, 40,000 players listed this season). Nothing here was measured
in production: the ratios carry over better than the milliseconds, since a cold page there also waits for the disk.

- Each request: a new handler (no memory cache), one warm-up, five timed runs, the median.
- Three rounds, main then the branch each time; the table gives the median of the three.
- The original definition of `api.competitions` was restored before each of main's runs.
- "Answer" compares the bodies. *Last digit*: sums of decimals added in another order, equal to one part in a billion.
- `home`, `match summary` and `team absences` were not changed: they show the noise. `nation`, `player style` and `team passing` were
  changed on 23 December: this table has them before that change, the next one after it.

## Results

| Request | Before (ms) | After (ms) | Faster | Pages read before | after | Disk blocks before | after | Answer |
|---|--:|--:|--:|--:|--:|--:|--:|---|
| rankings.level p1 | 402 | 8.2 | 48.7× | 11,663 | 1,368 | 7,514 | 0 | identical |
| rankings.level p80 | 407 | 8.5 | 47.8× | 11,678 | 1,410 | 7,514 | 0 | identical |
| rankings.level position | 399 | 8.0 | 50.0× | 11,663 | 1,394 | 7,514 | 0 | identical |
| rankings.level women | 390 | 8.3 | 47.1× | 11,662 | 1,412 | 7,514 | 0 | identical |
| rankings.award p1 | 431 | 6.8 | 63.1× | 11,743 | 846 | 7,672 | 0 | identical |
| rankings.award p40 | 426 | 6.6 | 64.1× | 11,748 | 845 | 7,672 | 0 | identical |
| rankings.power all | 488 | 10.2 | 48.0× | 11,381 | 1,557 | 6,996 | 0 | identical |
| rankings.power top | 456 | 19.1 | 23.9× | 13,046 | 2,728 | 6,996 | 0 | identical |
| players all grade | 265 | 159 | 1.7× | 224,382 | 5,568 | 4,593 | 0 | identical |
| players all page 3 | 270 | 160 | 1.7× | 224,393 | 5,918 | 4,593 | 0 | identical |
| players all score | 287 | 202 | 1.4× | 233,485 | 14,686 | 3,590 | 0 | identical |
| players all goals | 374 | 192 | 1.9× | 233,767 | 15,154 | 6,389 | 2,469 | identical |
| players europe goals | 51.4 | 45.4 | 1.1× | 40,093 | 25,277 | 0 | 0 | identical |
| players league | 26.4 | 25.8 | 1.0× | 8,474 | 3,615 | 0 | 0 | identical |
| players search | 81.6 | 83.9 | 1.0× | 111,300 | 111,300 | 0 | 0 | identical |
| players dated all | 3,049 | 614 | 5.0× | 1,866,615 | 74,662 | 80,917 | 3,059 | identical |
| players dated europe | 495 | 336 | 1.5× | 55,062 | 55,444 | 12,200 | 767 | identical |
| players dated finishing | 6,744 | 1,344 | 5.0× | 3,819,082 | 72,531 | 184,488 | 15,347 | identical |
| players home all | 3,304 | 761 | 4.3× | 1,412,369 | 74,947 | 113,907 | 12,058 | last digit |
| players starters all | 4,457 | 727 | 6.1× | 1,409,653 | 72,420 | 135,312 | 10,748 | last digit |
| players home venue | 489 | 104 | 4.7× | 101,437 | 167,850 | 0 | 0 | last digit |
| players group whole | 381 | 396 | 1.0× | 164,178 | 164,178 | 0 | 0 | identical |
| home | 139 | 138 | 1.0× | 41,346 | 41,488 | 0 | 0 | identical |
| nation | 41.4 | 36.9 | 1.1× | 53,147 | 53,415 | 0 | 0 | identical |
| player style opta | 385 | 400 | 1.0× | 324,757 | 324,757 | 0 | 0 | identical |
| player style pitch | 24.1 | 22.9 | 1.1× | 9,253 | 9,253 | 0 | 0 | identical |
| europe summary | 377 | 197 | 1.9× | 156,397 | 107,413 | 0 | 0 | identical |
| europe pool | 28.6 | 16.9 | 1.7× | 30,292 | 13,828 | 0 | 0 | identical |
| club full | 143 | 49.8 | 2.9× | 194,325 | 25,881 | 0 | 0 | identical |
| club preview | 98.1 | 39.1 | 2.5× | 146,761 | 23,590 | 0 | 0 | identical |
| player | 53.1 | 34.0 | 1.6× | 45,176 | 20,390 | 0 | 0 | identical |
| fixtures season upcoming | 346 | 30.2 | 11.5× | 288,487 | 31,162 | 0 | 0 | identical |
| fixtures season played | 220 | 27.5 | 8.0× | 330,630 | 3,889 | 0 | 0 | identical |
| fixtures day | 36.2 | 14.2 | 2.6× | 3,475 | 1,078 | 0 | 0 | identical |
| fixtures leagues | 65.9 | 28.1 | 2.3× | 53,984 | 7,351 | 0 | 0 | identical |
| match summary | 23.9 | 20.6 | 1.2× | 1,408 | 1,408 | 0 | 0 | identical |
| team passing | 48.8 | 42.4 | 1.1× | 32,352 | 32,352 | 0 | 0 | identical |
| team absences | 7.0 | 6.6 | 1.1× | 287 | 287 | 0 | 0 | identical |

`players dated finishing` is at the edge of the API's 8-second limit on main: 6.7 s with the machine quiet, and a 503 in two other
runs the same day. The same request over 2025/2026, whose facts are not projected, was a 503 on main and answered here.

### Nations and passing, 23 December

Same method, three rounds of seven runs, on data closer to production where the first seed was too poor: ten matches per nation in
its latest edition (it had two), and in one Opta league about 300 pass links a match (it had 40). Answers identical, also over 156
style, partners and passing pages with no match filled, half of them, and all of them.

| Request | Before (ms) | After (ms) | Faster | Pages read before | after |
|---|--:|--:|--:|--:|--:|
| player style, Opta league | 291 | 13.5 | 21.6× | 201,157 | 5,015 |
| player style, PitchAPI league | 25.7 | 23.0 | 1.1× | 9,088 | 4,195 |
| team passing | 33.2 | 11.8 | 2.8× | 27,398 | 764 |
| player partners, Opta league | 27.8 | 12.6 | 2.2× | 11,454 | 3,192 |
| nation | 95.1 | 41.2 | 2.3× | 202,367 | 43,778 |

"After" for passing is with the matches filled. Until the worker has filled a match, its reads cost what they did. The worker fills 32
matches a pass: 42 ms for 32 matches, 2.6 s for 950 here. The table takes about 1.5 kB a match. Writing 96,000 actions took 596 ms with
the new trigger and 708 ms without: no cost that shows above the noise.

## What changed

| Read | Cause | Change |
|---|---|---|
| Rankings (level, award, power) | A view of nine relations joined to the page's keys passes `join_collapse_limit` (8): the whole season was ranked for 50 players | The view is read per key, behind `OFFSET 0` |
| Player directory | Names, ids and photos of 40,000 players for a page of 20 | Only for the players who can be on the page, ties included |
| Directory by dates, venue, role or result | "Every competition" missed the projection made for wide scopes; clubs, positions and last matches of everyone | The projection is used; details are read after the page |
| Fixtures of a season | Seventeen joins for 9,000 matches, and every forecast joined to its match for the entity tag | The page's matches first; a lean view for the tag |
| Club and player | Appearances read again for each of the 25 matches; every competition's seasons | Read once; seasons of the competitions asked |
| Nation | A player's career was read once for each of his matches in the latest edition | Read once per player (254) |
| Player style, team passing, partners | The pass links of 190 matches rebuilt from 300,000 raw actions | One stored row per match, filled by the worker (255) |
| Europe summary and pool | Names, logos, referees and whole statistics rows of 1,600 matches | The fields the summary keeps |

## Not changed

- **Home**: no single cause; a third of its time is planning one very large statement.

## Reproduce

The scripts (`seed.sql`, `seed_rollups.sql`, `seed_actions.sql`, `bench.mjs`, `compare.mjs`) and both runs' raw results stay beside this file on the
machine that made them: `.gitignore` keeps only the Markdown of an audit. `seed.sql`, `seed_rollups.sql`
then `seed_actions.sql` (for the passing) on a migrated empty base, then:

```sh
TIMEOUT_MS=8000 RUNS=5 node bench.mjs <main's tree> before out
TIMEOUT_MS=8000 RUNS=5 node bench.mjs <this tree> after out
node compare.mjs out before after
```

## Independent check

On 22 December, before 254 and 255, Astra compared 602 requests with main, in its own checkout: no slower request survived repeated timings, and one wrong answer was
found, in the nation change since dropped. It also confirmed the two accepted changes of entity tags (failure modes, G2 and I1).
