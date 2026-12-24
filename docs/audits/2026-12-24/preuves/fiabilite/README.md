# « Fiabilité » in a player's « Analyse » tab (24 December 2026)

Failure modes: `docs/FAILURE_MODES_RELIABILITY.md`. Data: the site's public API, read on 24 December 2026.

## What a figure is worth (`rel.py`, `rel2.py`, `prev.py`)

Five leagues, 2025/2026, match by match: 2,122 outfield players with 5 matches or more. For each measure and role: the average, the spread between players (DerSimonian–Laird) and the noise of one unit of play. `rel.json` holds the result. The play that gives a player's own figure half the weight:

| Measure, forwards | Minutes |
|---|---:|
| Shots | 704 |
| xG | 917 |
| Goals | 2,872 |
| Assists | 11,992 |
| Goals minus xG per shot | never: no spread between players is found |

Against the second half of the season, the belief's squared error is 57 to 95 % of the raw figure's, whatever the measure and the role. Against the next season, 60 to 100 %. Goals minus xG correlate at 0.02 from one season to the next (272 forwards).

Last season counts for 60 % of its minutes: over 1,031 players and 12 measures the error falls by 10 % on average; 30 and 100 % do slightly worse (`prev.py`).

## Checks (24 December 2026)

- `node --test tests/*.test.mjs`: 1,533 pass.
- `tests/e2e/player-reliability.e2e.mjs`, on the production build and real data, an outfield player and a goalkeeper: Chromium 1440 (French, German) and 1100 (English), WebKit 390 (French, Russian) and 320.
- JavaScript: 1,439,057 bytes for a budget of 1,441,792.
- Not tried: a physical iPhone; Spanish, Italian, Dutch and Portuguese in the journey.
