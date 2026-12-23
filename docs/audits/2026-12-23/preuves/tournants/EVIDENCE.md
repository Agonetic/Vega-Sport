# « Tournants »: evidence

Observed on 2026-12-23 against the public API, before the merge. Rules: `docs/FAILURE_MODES_MATCH_TURNS.md`.

## Recent finished matches

`node docs/audits/2026-12-23/preuves/tournants/matchs-reels.mjs 25` reads the last 25 finished matches of six competitions.

| Measure | Result |
|---|---:|
| Matches read | 150 |
| Matches where the view is offered | 144 |
| Refused: no probabilities | 4 |
| Refused: a shot without Vega xG | 2 |
| Matches whose parts do not add up to the result | 0 |
| Largest gap to the page's own curve, minutes 0 to 89 | 0.00007 |

The API rounds its probabilities to four decimals: the gap is that rounding.

## Workflow

`tests/e2e/match-turns.e2e.mjs`, local production build, live data. Passed on Chromium 1440 (French, Russian) and 1024, WebKit 1440, simulated iPhones 390 (French, German) and 320 (French, English).

A tap on « Essayer » did not always bring the curve back on a simulated iPhone: WebKit ignored the smooth scroll. 6 misses in 96 taps before the fix, 0 in 96 after.

## Build

Total JavaScript 1,435,921 bytes gzipped (budget 1,441,792), CSS unchanged. Loaded apart from « Menace », the view took the total to 1,450,780: the build copied a shared module into five files. The two views now load together.

## Not covered

- No physical iPhone.
- Extra time: the view is not offered.
- `match-analysis-review` and `match-studio-review` fail on production as they do here. `match-gaps` expects an empty match that has been collected since.
