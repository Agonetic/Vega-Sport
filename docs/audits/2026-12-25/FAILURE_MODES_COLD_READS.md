# Failure modes: the reads that end at the 8-second limit when the disk answers

Written before the code (25 December 2026). Tests: `backend/api/test/home-cold-reads.test.mjs`, `backend/tests/test_index_only_tables.py`,
`backend/tests/test_dated_players.py`. Measurements: [`preuves/cold-reads.md`](preuves/cold-reads.md).

In the night of 25 December, the home page with every competition answered 503 at 01:38, in 8.1 s at 02:00, 503 at 02:10, in 0.8 s at 02:24, 503 at
02:28 (UTC). The player directory's "home matches" of 2025/2026 answered 503 twice in a row. The same requests take a few hundred milliseconds once
their data is in memory: what differs is the number of pages the disk gives, somewhat under a millisecond each. Three causes, found on a local base of
production's size:

1. The home joins the week's matches to the week's grades as two lists. The planner expects one match, then looks each graded player up by his
   identifier and reads all his season: 130,000 page reads, 7,400 of them from the disk, for the 625 results of a week.
2. An index answers alone only for the pages `VACUUM` marked visible to all. Every match played rewrites its players' rows in the two widest tables,
   three and twelve rows a page. The automatic `VACUUM` waits for 2 % of the table, several days of matches; under 2 % of the pages, it leaves them
   unmarked, to spare the indexes. After a weekend (7,300 rows corrected) the home reads 5,900 pages more. `agg.dated_player_facts` had no setting:
   20 % of its rows.
3. The directory's filters read prepared appearances, one row a player and match. The matches of before the preparation (migration 249) are prepared by
   a command, a season and a window at a time; until then their four sources are read: 30,000 pages for a past season.

Production was read from outside only: the times above, not its plans nor the state of its tables. That past seasons were never prepared there is
the likely cause of the directory's errors, not a fact established.

## A. The same answers

- **A1.** The home of any scope, season, day or archive, one season or two: the same body, byte for byte.
- **A2.** An appearance in the week's matches counts on its minutes of today (`core.player_match_stats`), not on those of its grade: sixty or more.
- **A3.** A player with two matches in the week keeps his best one; a tie is settled as before.
- **A4.** A leader's last match and club are those of the chosen competitions.
- **A5.** The Champions League's stages are read in its own edition, and in the season in progress when the home reads two.

## B. What the home may read

- **B1.** The week's grades: the appearances of the week's matches, not their players' season.
- **B2.** The previous week, when this one has no performance to show: the same.
- **B3.** A leader's match is found by its key: no comparison of every appearance with every match (1.2 million for one page).
- **B4.** The Champions League's stages: its matches, not the season's index.
- **B5.** Whatever the planner expects: no list of matches it could size wrongly decides the plan.
- **B6.** Two statements on a cold miss, one on a 304, no temporary block (backend/AGENTS.md, A3).

## C. The pages an index-only read needs

- **C1.** A few rows rewritten on few pages: the next `VACUUM` marks them all again. This is what the automatic one runs, with no option.
- **C2.** At most 500 rewritten rows wait for it in `agg.player_season_stats` and `agg.player_list_editions`, 10,000 in `agg.dated_player_facts` (a
  match's thirty rows hold together), whatever the table's size.
- **C3.** Rows only added count too: the appearances of the last weeks.
- **C4.** The settings of before stay: fill factor, statistics.
- **C5.** Existing tables: the migration is not `vega:online`. Its lock lets reads and writes go on.

## D. The matches nobody queued

- **D1.** A finished match without a usable preparation is prepared by the calculator, without a command: the newest season first, 64 at most a pass, one
  season a page, 2,000 looked at.
- **D2.** The corrections that wait go first: a pass that had one does nothing else.
- **D3.** Nothing left: a new round six hours later, and nothing written.
- **D4.** A page that fails says so, does not stop the calculator, and leaves its place to the others until the next round.
- **D5.** A match whose source tables are stored anew (`TRUNCATE`, a rewrite) is prepared again.
- **D6.** A match that waits for its new attempt after a failure is left to the queue.
- **D7.** A match without appearances counts as prepared. A match not finished, or of a season kept in the archive partition (until 2020/2021), is left.
- **D8.** A base without the migration, or a role without the right: nothing, as before.
- **D9.** The calculator's count of the work done does not change.

## Not covered

- The first read of a filter over a whole past season still takes its pages from the disk: about 7,000 to 10,000, 5 to 7 s. The next ones are fast.
- `core.player_match_stats` keeps the default settings: 250 pages more for the home after three weeks without `VACUUM`.
