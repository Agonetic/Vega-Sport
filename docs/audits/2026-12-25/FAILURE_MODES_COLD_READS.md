# Failure modes: the reads that end at the 8-second limit when the disk answers

Written before the code (25 December 2026). Tests: `backend/api/test/home-cold-reads.test.mjs`, `backend/tests/test_index_only_tables.py`,
`backend/tests/test_dated_players.py`, `backend/api/test/data-versions.test.mjs` (E), `backend/api/test/{db,players-rollup,player-form}.test.mjs` (F). Measurements: [`preuves/cold-reads.md`](preuves/cold-reads.md).

In the night of 25 December, the home page with every competition answered 503 at 01:38, in 8.1 s at 02:00, 503 at 02:10, in 0.8 s at 02:24, 503 at
02:28 (UTC). The player directory's "home matches" of 2025/2026 answered 503 twice in a row. The same requests take a few hundred milliseconds once
their data is in memory: what differs is the number of pages the disk gives, up to 1.8 ms each. Three causes, found on a local base of production's
size:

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
- **B7.** The season's grades: those of the leaders shown. The home also worked out the ten best grades of the season, and read these players'
  matches, for a board no answer has carried since the compact cards (`presentHome`): a third of the leaders' matches.

## C. The pages an index-only read needs

- **C1.** A few rows rewritten on few pages: the next `VACUUM` marks them all again. This is what the automatic one runs, with no option.
- **C2.** At most 500 rewritten rows wait for it in `agg.player_season_stats`, `agg.player_list_editions` and `agg.player_grade_editions`, 10,000 in
  `agg.dated_player_facts` (a match's thirty rows hold together), whatever the table's size.
- **C3.** Rows only added count too: the appearances of the last weeks.
- **C4.** The settings of before stay: fill factor, statistics.
- **C5.** Existing tables: the migration is not `vega:online`. Its lock lets reads and writes go on.
- **C6.** No new index that no read can use: since PostgreSQL 17 a read loses the condition `x IS NOT NULL` on a column that is never null, and a
  partial index that has it is out of reach.

## D. The matches nobody queued

- **D1.** A finished match without a usable preparation is prepared by the calculator, without a command: the newest season first, 64 at most a pass, one
  season a page, 2,000 looked at.
- **D2.** The corrections that wait go first: a pass that had one does nothing else.
- **D3.** Nothing left: a new round six hours later, and nothing written.
- **D4.** A page that fails says so, does not stop the calculator, and leaves its place to the others. One match the preparation refuses does not keep
  its 63 neighbours: each is then tried alone, in the queue too, where the same page came back every minute. The refused one waits: a minute in the
  queue, the next round otherwise. A lock or a time limit is no match's fault: the page waits whole or, when one comes on the way, what is left of
  it does, and the log says which. A lost connection is no refusal either: nothing of the pass is kept, and the calculator says it.
- **D5.** A match whose source tables are stored anew (`TRUNCATE`, a rewrite) is prepared again.
- **D6.** A match that waits for its new attempt after a failure is left to the queue.
- **D7.** A match without appearances counts as prepared. A match not finished, or of a season kept in the archive partition (until 2020/2021), is left.
- **D8.** A base without the migration, or a role without the right: nothing, as before.
- **D9.** The calculator's count of the work done does not change.

## E. A read nobody asks for

- **E1.** `/api/players/facts-coverage` counted every known birth date, contract and market value. It answered 503 on 19 November and on 25 December;
  no page of the site, no check and no script reads it. It is no longer a read: 404, without a statement. The view `api.player_fact_coverage` stays.
- **E2.** Its name leaves the two lists of `infra/aws/api.yaml`: `edge-logs.test.mjs` refuses a family without its route.

## F. A whole season over every competition

Production prices a page read alone as one read in a row (`random_page_cost` 1.1), which suits the pages of a few rows. For the season's rows of
every competition the planner then walks an index: 5,000 pages, asked from the disk one after the other. The players by goals took 7.1 s in
production on 25 December, the players in form 7.1 s, a search for « a » 8.0 s, for a limit of 8.

- **F1.** The directory read on the season's rows and the players in form, over every competition: read in groups of pages, asked for ahead.
- **F2.** Chosen competitions, one match, the filters on the appearances: planned as before.
- **F3.** Rows read in groups come unsorted: they are sorted in memory (16 MB), without a temporary block.
- **F4.** Both settings end with their statement: the next one on the connection has production's own.
- **F5.** The same players, in the same order, page after page.
- **F6.** Nothing slower once the data is in memory.

## Not covered

- The first read of a filter over a whole past season still takes its pages from the disk: about 7,000, instead of 30,000 and as many temporary
  ones. It may still end at the limit once; the next ones are fast. Grouped reads (F) would not change it: its time goes to an index read alone,
  which PostgreSQL 18 does not ask for ahead.
- `core.player_match_stats` keeps the default settings: 250 pages more for the home after three weeks without `VACUUM`.
- `agg.player_match_grades_home_week` (201) can serve no read (C6): 39 MB here, written with every grade. Its removal waits for every reader of the
  table and would hold the next ones meanwhile, up to the three seconds after which the Deploy fails: `DROP INDEX CONCURRENTLY`, by hand, on a quiet day.
