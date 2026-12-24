# Failure modes: the fifteen leagues without a table

Written before the code (24 December 2026). Tests: `backend/tests/test_leagues_without_table.py`, `tests/leagues-without-table.test.mjs`.

On 24 December, fifteen leagues of the site had no table: PrvaLiga (Slovenia), Bosnia, Azerbaijan, Armenia, Malta, Cyprus, the National League of New
Zealand, Tunisia, Bulgaria, Ukraine, Hungary, Iceland, Ireland, North Macedonia and the UAE. Only Opta's files bring them (`backend/vega/panna`). Three causes:

1. **No official source was read.** SportScore gives a table for eleven of these countries. The collector asked only for PitchAPI's leagues.
2. **Matches stored in the wrong copy.** Open-matchday also publishes Bulgaria, Ukraine, Hungary, North Macedonia and Bosnia. Opta's import linked a fixture to
   open-matchday's match of the same day and score, in open-matchday's edition, which the league's page does not read. The league kept the rest: 82 matches of
   175 in Bulgaria, 65 of 239 in Ukraine, 1 of 197 in Hungary, none of 85 in North Macedonia. All 93 missing Bulgarian matches are in the other copy.
3. **A league listed twice.** Iceland, Ireland and the UAE have their PitchAPI league, with its table, and an empty Opta one.

## A. The official tables

- **A1.** Opta's leagues are read from SportScore like PitchAPI's: Armenia, Azerbaijan, Bosnia, Bulgaria, Hungary, North Macedonia, Tunisia, Ukraine.
- **A2.** Opta never marks an edition current: the current one is the last with a result. A calendar published ahead does not take its place.
- **A3.** Opta gives a day without an hour: the match counts as kicked off from that day. Without it, every table was refused as last season's.
- **A4.** A name SportScore writes otherwise ("KF Arsimi", "FK Gilan Gabala") is accepted once reviewed, never guessed.
- **A5.** Every check stays: a table that lacks a club, or that the results contradict, is refused and nothing is shown.
- **A6.** A result that arrives in the day has the table read again.
- **A7.** PitchAPI's leagues: nothing changes.

## B. The matches stored in the wrong copy

- **B1.** A match of the copy the league lacks goes to the league, with its id, its statistics and its line-ups.
- **B2.** A match the league already holds is not doubled, even when the copy knows a club under another identity ("Ludogorets"): the club is recognised by
  its results, three at least and three quarters of those that can be compared (the two sources sometimes give two scores of one match). Bosnia shares no
  club at all between its two copies, and is not doubled. A fixture the copy leaves on a day gone by is not added.
- **B3.** A club the league does not know at all (Honvéd, Vasas) comes with its matches.
- **B4.** A club that cannot be told (fewer than three results, or results that disagree): its matches stay where they are, and the reason is traced.
- **B5.** The next reads of open-matchday do not take the matches back, do not write Opta's, and still update those Opta lacks.
- **B6.** Run again: nothing is written.
- **B7.** Opta later brings its own match of a club that came from the copy: the copy's goes back to its edition.
- **B8.** The league has no edition this season, or the folder copies no Opta league: nothing moves.
- **B9.** The 35 restored matches of open-matchday never move.

## C. The site

- **C1.** One entry a league: the empty twins (Iceland, Ireland, UAE) and the copies the league has absorbed are not listed.
- **C2.** An old address of one of them opens the league.
- **C3.** A copy that still holds more matches than the league stays listed: between the site's deployment and the collector's, nothing disappears.
- **C4.** PrvaLiga has no official source. Its rules are plain (ten clubs, four meetings, no split): the table is computed from the results and says so.

## D. The leagues that split

SportScore has Malta's opening round only, Cyprus's new season only (its matches are not collected) and New Zealand's national championship. Their
tables are worked out from the matches (`backend/api/src/split-tables.mjs`), all points kept from one phase to the next.

- **D1.** Malta: an opening and a closing round, each eleven matches then two groups of six. Checked line by line against RSSSF's tables of 2025/26.
- **D2.** Before the split, one table; the closing round appears with its first result.
- **D3.** Cyprus: twenty-six matches, then the first six and the eight others. A club of the second group is never above one of the first.
- **D4.** New Zealand: the national championship alone. The regional leagues and the final do not count.
- **D5.** The calendar has a hole, or does not follow the format: no table rather than a wrong one.
- **D6.** A result is missing for more than a week: no table. Malta 2025/26 lacks twelve results of May at the source.
- **D7.** Another league: the statement and the answer of `/api/standings` do not change.
