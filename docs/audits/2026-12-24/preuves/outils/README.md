# The analysis tools' studies (24 December 2026)

Failure modes: `docs/FAILURE_MODES_TOOLS.md`. Data: the site's public API, read on 24 December 2026.

## What a figure is worth

`docs/audits/2026-12-24/preuves/fiabilite/README.md`.

## The forecasts (`kick.mjs`, `dashboard/scripts/build-forecast-record.mjs`)

2,495 matches of five leagues, August 2025 to December 2026. The forecasts are the first point of `/api/forecasts/live`, worked out today with the present model: they are not a record made before the matches.

| | Both seasons | 2025/2026 | 2026/2027 |
|---|---:|---:|---:|
| Log loss | 0.9955 | 1.0023 | 0.9795 |
| Of someone who only knows the averages | 1.0693 | 1.0716 | 1.0631 |
| A perfect model would look worse | 0.2 % | 15 % | 0.5 % |

**The model is too cautious with favourites.** Said 64 %, happened 70 % (310 cases, 65 to 75 %). Said 74 %, happened 83 % (114 cases, 75 to 89 %). Said 16 %, happened 14 % (754 cases, 11 to 16 %).

## The styles (`style.py`)

288 club-seasons, 5,253 matches, ten style axes. Style accounts for 79 % of the levels in the sample. Once the levels are known, the match-ups of styles explain nothing: out-of-sample R² between −0.8 and −0.1 %, and the strongest of 45 match-ups (r = 0.037) stays under what chance reaches one time in twenty (0.043).

### Would a bolder model do better? (`bold.py`)

Chances raised to a power k, then scaled back to 1. Fitted on one season, judged on the other.

| | k | Log loss |
|---|---:|---:|
| Fitted on 2025/2026, judged on 2026/2027 | 1.08 | 0.9795 → 0.9785 |
| Fitted on 2026/2027, judged on 2025/2026 | 1.11 | 1.0023 → 1.0019 |

Gain on the seasons not seen: 0.0006 per match, 95 % range [−0.0011; +0.0021]. **Nothing is proven.** The best k is under 1 in the Premier League (0.89) and above 1 in the four others (1.11 to 1.16). The model is left as it is; « Précision » lets the reader try.

## Checks (24 December 2026)

- `node --test tests/*.test.mjs`: 1,577 pass.
- `tests/e2e/analysis-tools.e2e.mjs`, on the production build and real data, in two halves (each tool; every way from a page to a tool and back): Chromium 1440 and WebKit 390 in French, Chromium 1100 in English (ways) and WebKit 1440 (tools) on the final layout; before the last layout changes also Chromium 1440 in German, WebKit 390 in Russian and 320.
- `tests/e2e/layout-gaps.e2e.mjs`: no column stops over 60 px short of its neighbour, on 68 pages at 1280, 1440 and 1920 px.
- Older journeys on the pages touched: `match-preview`, `analysis-tabs`, `analysis-simulators`, `opposition`, `match-turns`, `season-board`, `club-evolution`, `player-reliability`, `nation-profile`, `match-network-review` pass. `calendar-review`, `match-gaps` and `match-studio-review` fail at the same line in production.
- Not tried: a physical iPhone; Spanish, Italian, Dutch and Portuguese in the journeys.

The journeys found three defects, fixed since: « Recruter » pressed before the squad was read asked for the player « null »; the comparison had lost the clubs' crests; the link under a league's table pushed its side panel out of line.
