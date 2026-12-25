# Failure modes: the page of a club that plays a calendar-year season, from January to June

Written before the code (25 December 2026). Tests: `backend/api/test/club-calendar-year.test.mjs`, `tests/club-season.test.mjs`.

From January to June the site is on 2026/2027 (`../2026-12-24/FAILURE_MODES_DEFAULT_SEASON.md`) while Brazil, MLS, Norway… play their 2027
season, filed under 2027/2028. The page of a league opens on that season, and the home page shows its matches. The page of a club did not:
Palmeiras opened on its finished 2026 season until July, and every link of the site to it named 2026/2027.

**The rule.** A club's page opens on the next season once the statistics of a match it played there are in, if it has more matches there than in
the site's season between 1 January and 30 June. The manifest names those clubs (`clubsAhead`); no other read changes.

The number of matches decides, not the competition: Liga MX plays the CONCACAF Champions Cup (January to May, filed under the next season) in
the middle of its own season, and the base does not say which competition is a cup.

## A. The clubs the manifest names

- **A1.** A Brazilian club from its first result of 2027. Not the day before, with its 2027 calendar already published.
- **A2.** A club of a league that has started, but whose own first match is still to come: not yet.
- **A2b.** A club whose first result is known without its statistics: not yet. Its page said « les statistiques de match ne sont pas disponibles »
  in place of the whole of 2026 (seen in the browser; in 2026, 298 of the 412 matches of the Suomen Cup, which opens the Finnish season, have
  none).
- **A3.** A Mexican club with CONCACAF results in the next season: its championship is in the site's season, it stays there.
- **A4.** A Norwegian club still in the Champions League (site's season) when its 2027 championship is on: the next season.
- **A5.** A European club: never, the calendar of its autumn championship being published in June or not.
- **A6.** A club relegated to a league the base does not hold: it stays on its last season.
- **A7.** From August to December, and in a base without the next season: no field, and the same statement as before, to the byte.
- **A8.** From the day the site opens the next season (July): no field.
- **A9.** One statement, no temporary block, and no reading of the seasons before.

## B. The season a club's page opens on

- **B1.** An address without a season: the next one for a club that is named, the site's for the others.
- **B2.** A season in the address is kept, 2026/2027 included: the visitor chose it, or followed the table of that season.
- **B3.** The first HTML is on the right season: the page does not open on 2026 and then move.
- **B4.** A season chosen earlier in the directory (2024/2025) is kept, as before.
- **B5.** The season of a Brazilian club is not remembered for the other clubs, nor for the directory.
- **B6.** The squad's value and age, shown for the season in progress only, are those of 2027 for these clubs, and leave 2026.

## C. The links

- **C1.** From a page on the site's season (home, calendar, search, favourites): 2027/2028 for a named club, 2026/2027 for the others.
- **C2.** From a page on a past season: that season.
- **C3.** From Palmeiras on 2027: its players and its matches on 2027, a European club on 2026/2027, the directory and the other lists on 2026/2027.
- **C4.** From Palmeiras on 2026, chosen by the visitor: its tabs and the other clubs stay on 2026.
- **C5.** Nothing to change (no named club): every link is the same as before, to the byte.

## Not covered

- The page of a player opens on the site's season when the link does not come from his club's page. The manifest cannot name thousands of
  players: it needs another way.

## Checked in the browser (25 December 2026)

The site of this branch on the public API, its manifest set as in March 2026: the site on 2025/2026, the 20 clubs of Brazil's Serie A and the
30 of MLS named on 2026/2027, which holds their 2026 season. The clubs were named by hand: the naming itself is covered by the tests, on a base.

| Step | Seen |
|---|---|
| Palmeiras, address without a season | first HTML on 2026/2027 (2nd, 75 points, 38 matches, strength 76), and the page stays there |
| Season selector, 2025/2026 | kept, with its own figures |
| Directory of the clubs | 2025/2026; Palmeiras's link on 2026/2027, Arsenal's on 2025/2026 |
| Links of Palmeiras's page | its matches and its report on 2026/2027; home, calendar, competitions, clubs and players on 2025/2026 |
| « Fiche club » | 206 M€ and 27.8 years on 2026/2027, neither on 2025/2026 |
| Paris Saint-Germain | 2025/2026 |

A first version named a club from its first result: on a base without statistics, Palmeiras's page became an empty one. Hence A2b.

**The read.** 132,000 matches over six seasons, on a laptop: the manifest takes 21 to 25 ms from January to July and 6 to 7 ms the rest of the
year, without a temporary block. It is kept 60 seconds at the edge.
