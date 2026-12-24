# Failure modes: MLS plays two seasons that start in 2027

Written before the code (24 December 2026). Tests: `backend/tests/test_mls_sprint_season.py`, `tests/mls-sprint-season.test.mjs`.

MLS plays a "Sprint Season" from February to May 2027 (14 matches a club, two conferences, play-offs), then moves to the European calendar:
2027-28 runs from July 2027 to May 2028, 34 matches, one table. Vega holds one edition per competition and season, and "2027" and
"2027/2028" are both the season 2027/2028: the second would take the first one's place, and their matches would share one table.

**The choice.** The Sprint Season is a competition of its own, `MLS Sprint Season`, as MLS names it, shown under MLS in one selector. The World
Cup and its archive already work that way. No season, partition, read or statistic changes its rule, and MLS keeps one edition a season
for good.

**The date decides, not the label.** PitchAPI's label cannot be trusted across a change of calendar: for Japan's first split season it gave 199
matches as "2026" and 181 as "2027" (`150_sportscore_standings_quarantine.sql`).

## A. Which season a match belongs to

- **A1.** MLS from January to June 2027: the Sprint Season. From 1 July 2027: the season that starts that July. Whatever the label: "2027" then
  "2027/2028"; "2027" then "2028", by calendar year; "2027/2028" for everything.
- **A2.** "2027" without a date: the Sprint Season.
- **A3.** MLS 2026 and before, and the other leagues' "2027": nothing changes.
- **A4.** The catalogue lists "2027": MLS gets no such edition, the Sprint Season does. The current edition is the one of the day.
- **A5.** The calendar and the profile of the Sprint Season are asked to the provider under MLS's own key.
- **A6.** The same answers read twice: no second match, no match that moves.

## B. The tables

- **B1.** SportScore's table of 2027 goes to the Sprint Season, split into the conferences of MLS 2026.
- **B2.** Meanwhile MLS 2026 keeps its final table.
- **B3.** From July, MLS 2027/2028 has its own single table and the Sprint Season keeps its two.

## C. The second source

- **C1.** An Opta match of the Sprint Season never opens MLS 2027/2028 before July.

## D. The site

- **D1.** The MLS page offers 2027/2028, 2027, 2026 and before in one selector, each with its own matches and table.
- **D2.** Opened without a season, it shows the last one that started: the Sprint Season from February 2027, 2027/2028 from July.
- **D7.** The page's catalogue holds the competitions of the season open on the site, and MLS's two 2027 seasons are not in the same one as
  MLS 2026: the sister is taken from the whole catalogue, either way.
- **D3.** MLS appears once in the lists of competitions and in the search.
- **D4.** A link to the Sprint Season opens the MLS page on 2027.
- **D5.** The other competitions: nothing changes.
- **D6.** Before February 2027, or as long as the Sprint Season is not collected, the MLS page opens on 2026.

## Checked in the browser (24 December 2026)

On the site of this branch, with the public API plus the two seasons as the base will hold them, the clock set to each date:

| Date | The MLS page opens on | The selector offers |
|---|---|---|
| 28 December 2026 | 2026, East and West | 2027, 2026, 2025… |
| 10 March 2027 | Sprint Season 2027, East and West | 2027, 2026, 2025… |
| 10 August 2027 | 2027/2028, one table of 30 | 2027/2028, 2027, 2026… |

Each season of the selector opens its own table. The Sprint Season's own address, a phone and another league (Eliteserien) were opened too.

## Not covered

- Where the provider gives the Sprint Season a key of its own, it comes in as one more competition, outside the MLS selector.
- The site's default season is a question apart: today it moves to 2027/2028 for every page with the first match of a 2027 league, in January.
