# Failure modes: standings at a season change, and between a match and the night

Written before the code (24 December 2026). Tests: `backend/tests/test_standings_season_change.py`, `tests/match-standings-served.test.mjs`,
`tests/competition-standings.test.mjs`.
Measurements, and the verdict on each of the 145 competitions: `preuves/standings-season-change/`.

Four defects, each reproduced on real data before its correction:

1. MLS and USL Championship: a new edition adopts the single table SportScore now sends, and loses its conferences.
2. The page of a season without a table shows the table of the season before under the new season's name.
3. SportScore is read at night only since 7 December (`e3980e1d`), while its rules count on two hours. From a match to the next night, the
   site serves Vega's own table: the points deductions vanish (Marseille 27 for 26, Southampton 39 for 35), and a league whose clubs meet
   three times (Scotland, Switzerland, Australia, Canada) shows no table at all.

4. The table the page works out from the results leaves out a match decided by a ruling (`awarded`), which Vega's own table counts: KF
   Ballkani (Kosovo) shows 26 points and the fifth place for 29 and the third, FK Altay (Kazakhstan) 25 for 28.

## A. One table for a league of conferences

MLS keeps its two conferences in the 2027 "Sprint Season" (February to May, each club against its 14 conference opponents once), then
drops them in July 2027 for one table of 30 clubs (mlssoccer.com, both formats). The rule must hold for 2027 and give way after it: the
calendar of the edition decides, never the year.

The conferences are those of the last accepted table that had them. **Proof**: every club is scheduled against more than half of its
conference, and against a larger share of it than of the other. In the real calendars of 2025 and 2026 that share is 1.00 against 0.47 at
most (MLS), and 1.00 against 0.54 (USL 2026).

- **A1.** 2027 opens, SportScore sends 30 clubs at zero in one table: two tables of 15 are stored and served, East and West.
- **A2.** The same after some rounds: each club's figures are SportScore's, only its rank is worked out in its conference.
- **A3.** The rank in a conference is not the order of the single table, which breaks ties on goal difference. MLS counts the wins first.
  Witness: the single table of 24 December 2026 gives back the two tables SportScore itself published until 6 December, rank for rank.
- **A4.** The conferences come back after matches were played, under their names or others: accepted.
- **A5.** An edition that had already adopted the single table: the conferences are accepted although matches were played since. A club's
  record only grows; a lower figure is still refused.
- **A6.** The calendar is missing, or gives less than half of a conference (the first rounds of a season without conferences may all be
  derbies): nothing is adopted, `UNVERIFIED_TABLE`.
- **A7.** Every club is scheduled against every other: no conferences any more, the single table is accepted.
- **A8.** A club new to the league, or that changed conference: it goes where the calendar places it.
  Scheduled as much against one conference as the other, it has no place: nothing is adopted, never a guess.
- **A13.** The calendar moves so many clubs that a club would follow rivals who left themselves: no split fits it, nothing is adopted.
- **A9.** A club is missing from the single table: `INCOMPLETE_TABLE`, as before.
- **A10.** Last season's final table is still sent once the new edition is open: refused, nothing stored.
- **A14.** SportScore opens the next season, all at zero, while Vega's finished edition is still the current one and has the same clubs (MLS,
  USL, Canada): the final table stays, `WRONG_EDITION`. A lower count opens a new phase only when the edition still has matches to play, or
  when it is exactly what was played since the last table (Liga MX between its two halves).
- **A11.** The other leagues: nothing changes, same rows, same codes.
- **A12.** Today's edition: the single table, refused every night since 20 December, is a plain repeat of the stored conferences.

## B. A season without a table

- **B1.** Brazil, Colombia, Ecuador: the 2027 page shows the final table of 2026. It must say that there is no table yet.
- **B2.** The labels differ and the season is the same ("2026" and "2026/2027", "2026-2027" and "2026/2027"): the table stays.
- **B3.** The bracket of the page follows the same rule. The page of a club without a profile asks for its own season: it read the latest
  table whatever the season in its title.
- **B4.** An answer that does not name its season stays.

## C. Between a match and the night

- **C1.** A match of a counted round finishes: the table of its competition is read within minutes, at any hour, and only that one.
- **C2.** SportScore does not have the result yet: nothing is written, and it is asked again half an hour later, for six hours at most.
- **C3.** No result since the last table: no request.
- **C4.** A refused answer keeps the accepted table and waits half an hour too.
- **C5.** A new edition without an accepted table: its first result asks for one.
- **C6.** A knock-out match changes no table: no request. A split or play-off round has its own table: one.
- **C7.** The worker is asked to stop: no further competition is started.
- **C8.** The night import still reads every competition.

## D. A match decided by a ruling

- **D1.** Awarded with a score: it counts as that score, for both clubs.
- **D2.** Awarded without a score: it counts for nobody, and is announced with the results left out.
- **D3.** Canceled, postponed or suspended with a score: it does not count.

## Not covered

- `core.table_results` (138) still counts finished matches only. In Israel's league, the one official table concerned, the consequence is that
  Vega's own table never replaces SportScore's between a match and its reading.

- MLS 2027 and MLS 2027/2028 both start in 2027, and Vega holds one edition per competition and starting year: the second would overwrite
  the first in July 2027. That is the storage of editions, not a table.
- In the minutes before SportScore is read, Vega's own table is still served without the deductions.
- Leagues without an official source whose clubs meet three or four times (Slovenia, Bosnia, Azerbaijan, Armenia, Malta): no table, by the
  rule of the site. Showing Vega's own is a product decision.
