# Failure modes: the player directory by venue, role, result or period

Written before the code (23 December 2026). Tests: `backend/api/test/directory-filters.test.mjs`. Measurements:
`preuves/directory-filters/`.

"Home matches" over a whole season took 2.2 to 2.8 s in production once its data was in memory, 3.5 to 6.5 s when it was
not. Starters, wins and periods cost the same: the first filter asked pays for the disk. Three causes, for all of them:

1. The planner expects one appearance and gets 230,000: it hashes the wider side of the join and sorts it, on disk.
2. The page's twenty players are joined to every player, photo and Vega score of the season.
3. Every appearance is read from its whole row (forty columns) when the default ranking and a position need six of them.

## A. The same answer

- **A1.** Each filter, alone and combined (venue, role, result, period), keeps the players, order, total, matches and
  minutes of a plain statement over `api.player_appearances`.
- **A2.** An appearance whose club is unknown, or is neither of the match's two clubs, and a match whose home club is
  unknown, are neither at home nor away. A rewritten comparison must not turn "unknown" into "no", then into "away".
- **A3.** Nothing prepared, half the matches, all of them, or one corrected since: the same answer, to the last digit.
  A match is read from one side only, never from both and never from none.
- **A4.** Ties at a page's edge: the pages put end to end are the whole list, no player twice or missing, on both sides
  of the depth where the names stop being read player by player. A page past the end is empty, with the right total.
- **A5.** An order by a statistic the index does not hold (goals, xG) gives the same players as before.
- **A6.** Named leagues, a short period and a long one take different reads: the same matches must give the same answer.
- **A7.** A player with several competitions is counted once, with the sum of them, and shows his latest club.

- **A8.** A position or a group of positions with these filters: a player's position is the one he played most in the
  matches kept, not over the season. One who has none there (unknown position) takes the position of his latest match.

## B. What it may read

- **B1.** Nothing is written to disk, even with an eighth of production's memory for this seed.
- **B2.** Players, photos and Vega scores are read for the page alone, not for the season.
- **B3.** The default ranking, with or without a position, reads the appearances from the index alone (no table row, once vacuumed).

## C. The index

- **C1.** One index, not two: the primary key itself carries the six columns. It stays unique on season, match, player.
- **C2.** The calculator's refresh still recognises an unchanged row (same `xmin`), and still replaces a changed one.
- **C3.** Readers keep reading while it is built: the exclusive lock is only the exchange of the two indexes.
- **C4.** The migration touches an existing table: it is not `vega:online`, so the deploy stops the worker first.

## D. The tests of B3 themselves

The index alone answers only for the pages `VACUUM` marked visible to all; for the others it goes to the table. On 23 December, in CI, the
four tests of B1-B3 read 326 rows from the table, for a change that did not touch their statement.

- **D1.** `VACUUM` leaves the indexes alone when dead rows lie on fewer than 2 % of the pages, and never marks those pages, however often it
  runs: four pages of 275, about 80 rows each, when two matches are corrected. How many dead rows are left depends on when the automatic
  `VACUUM` last passed. It is the likely cause of the failure in CI, whose four tests read the same number of rows after four `VACUUM`.
- **D2.** Nor does it mark a page whose rows another session may still miss: an automatic `ANALYZE` running since before they were written
  is enough. It is asked again until they are.
- **D3.** Pages that never become visible are an error that names the table, not an endless wait nor a pass.
