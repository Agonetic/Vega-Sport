# Failure modes: the home page and the calendar-year leagues, from January to June

Written before the code (24 December 2026). Tests: `backend/api/test/home-calendar-year.test.mjs`.

From January to June the site is on 2026/2027 (`FAILURE_MODES_DEFAULT_SEASON.md`) while Brazil, MLS, Colombia… play their 2027 season, filed
under 2027/2028. The home page reads one season. With all competitions, or a bar of calendar-year leagues only, it showed no match of a 2027
league until July. In a local base set on 10 February 2027, a home of three such leagues gave the week of 30 November and no match to come.

**The rule.** From 20 December to 31 July, a home that is not an archive also reads the editions of the next season that start before 1 July:
the calendar-year leagues'. The read stays one statement, over two seasons instead of one. The request of the site does not change.

## A. What the page shows

- **A1.** All competitions: the week's results, the matches to come and « À l'affiche » hold the 2027 matches, ordered with the others.
- **A2.** Calendar-year leagues only: the current week, not December's.
- **A3.** The season's cards (leaders) of a league are those of its season in progress: 2027 from its first result, 2026 until then. Never the two
  added together.
- **A4.** The title race, the ranks, the streak, the defences, the season's progress and the Ballon d'Or race stay those of 2026/2027.
- **A5.** MLS chosen: its Sprint Season too (a competition of its own, `l_MLS27S`).
- **A6.** An autumn league's 2027/2028 calendar, published in June, brings nothing: no competition, no table at zero, no leader.
- **A7.** The importance of a 2027 match is worked out, not empty: it is read in its own season.

## B. What must not change

- **B1.** Top 7 Europe + UEFA: the same main statement, to the byte, whatever the day. It is the most requested query of the API.
- **B2.** From August to 19 December, an archive, or a season other than one of the form 2026/2027: one season.
- **B3.** The next season is not in the base, or none of the chosen leagues plays in it: the same main statement as before.
- **B4.** Two statements at most on a cold miss, one on a 304 (backend/AGENTS.md, A3).
- **B5.** A result of a 2027 match changes the page's version: no page kept without it.
- **B6.** No temporary block, and only the two seasons' partitions are read.

## C. The two reads beside the home

- **C1.** The visitor's country (`home-local`): Brazil's 2027 matches, each competition once, and the table of the season in progress (2026's until the
  first 2027 result).
- **C2.** A country without such a league: the same answer as before.
- **C3.** A followed player's matches of the week (`home-favourites`) hold his 2027 matches, whatever the leagues chosen.

## Not covered

- The page of a club or a player opens on the site's season: a Brazilian club on 2026, with 2027/2028 in its selector.
