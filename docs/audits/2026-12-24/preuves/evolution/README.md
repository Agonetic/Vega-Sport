# « Évolution »: does a change of level last? (24 December 2026)

The study behind `HISTORY` in `dashboard/frontend/src/services/club-evolution.js`, and the checks of the view. Failure modes: `docs/FAILURE_MODES_CLUB_EVOLUTION.md`.

**Data.** The site's public API, read on 24 December 2026: Premier League, LaLiga, Ligue 1, Bundesliga and Serie A, 2023/2024 to 2025/2026, 5,253 matches, all with xG. `get.sh` holds the requests.

**Method.** For each club at 12, 14… 26 matches: levels from the matches known at that date only, the sharpest split (4 matches or more on each side), then the mean level of the next 8 matches. The share kept is the coefficient of (after − season mean) once the season mean is known. Ranges: bootstrap by club and season.

| Measure | Result |
|---|---|
| Cases, club-seasons | 2,298, 288 |
| Share of a change kept over the next 8 matches | −1.4 % [−7.1; +4.2] |
| By season: 2025/2026, 2024/2025, 2023/2024 | −2.2 %, −0.3 %, −2.5 % |
| Splits under 5 % | 4.6 % of the cases; chance alone gives 5 % |
| Rises of at least 1 xG (245) | −0.63 → +0.60 → −0.05 [−0.17; +0.09] |
| Drops of at least 1 xG (203) | +0.52 → −0.75 → −0.03 [−0.18; +0.14] |

**Positive control** (`control.py`): a lasting change added to half of the 2025/2026 series is found again. Share kept: 0.01 without any, 0.09 at 0.5 xG, 0.49 at 1 xG, 0.63 at 1.5 xG, 0.82 at 2 xG. Found under 5 %: 8, 31, 67 and 95 % of the changed clubs, 2 to 5 % of the others.

**Outlook.** The simulated places stay within 2.1 points of the published ones (a third of the clubs of the five leagues). With nothing kept, the page shows the published ones.

**Limits.** The split is chosen on the xG gap, so the measures of play tied to chances gain a little from that choice. The average does not know who was injured. Head-to-head tie-breaks are not simulated.

**JavaScript.** `src/shared-modules.js` loads small shared modules with the root: the bundle falls by 22.8 KB (gzip) before this view. Over a visit of five pages the browser downloads 6.2 KB less; a first page takes −2.3 to +2.2 KB, the legal pages +3.7 KB.
