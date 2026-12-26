# Failure modes: the calendar's statements, planned at each request

Written with the code (25 December 2026). Tests: `backend/api/test/read-10x.test.mjs` (CP1, CP2), `matches.test.mjs` (CP3 to CP5), `db.test.mjs`
(CP6) and `abuse.test.mjs` (what is sent, and for which reads). The search by text: `read-10x.test.mjs` (D8, CP1).

A page of the calendar (`GET /api/fixtures`) and a league's season (`/api/fixtures/season`) read `api.fixtures`, a view of 18 relations. PostgreSQL
compared the orders in which to join them again at each request: 20 to 60 ms on the synthetic bases, for reads that take 5 to 10 ms.

**The rule.** The two statements make their joins in the order the view writes them, the matches first and then what each of them names
(`PLANNER_SETTINGS.writtenJoins`, `join_collapse_limit = 1`), and the setting costs no round trip.

- **CP1.** The view gains a table, or the statement loses its setting: the planner compares orders again, and nothing says so but a slower page. The
  memory it takes is counted, for eight kinds of page: it does not vary from one run to the next, as a time does.
- **CP2.** The written order is a bad one for some page. The answers and the blocks read were compared with `main` for 64 kinds of page on four
  bases, then with the statistics of each table missing in turn. Two cases are not as good:
  - A search by text reads names over a whole season. The planner's own order was sometimes a quarter lighter: it kept it, until CP7.
  - `core.provider_ids` alone never analysed: the planner took it for one row, kept it in memory and compared every match with its 90,000 keys. On
    a busy test machine a league's season of 180 matches took 5.3 s, one of 690 took 11.7 s: past the 8 s limit. The two statements
    keep no such list (`noKeptLists`, `enable_material = off`): 0.05 s. With statistics, 159 statements read the same blocks with and without it (26 December 2026).
- **CP3.** Settings asked one after the other cost a round trip each: BEGIN, SET LOCAL, the statement, COMMIT. They leave together
  (`pipeline`, `db.mjs`). A base that answers nothing before the COMMIT has left proves it.
- **CP4.** A setting stays on the connection, and the next read is planned with it: the home takes ten times longer that way. `SET LOCAL` ends with its
  transaction.
- **CP5.** The statement is refused, or stopped by its time limit, with a COMMIT already sent behind it: PostgreSQL rolls a failed transaction back on
  COMMIT, the reader gives the statement's own error, and the connection serves the next read. The connection lost under it is dropped, and all of it is
  asked again once on another, as before.
- **CP6.** The COMMIT itself is refused: a cancel that arrives as the statement ends lands on it. The transaction stays open and failed, and the
  next request of the connection was refused for it (25P02), 10 times in 44,000 statements cancelled without pause. The connection is dropped.
  The same runs (wire cut and split, TLS, sessions killed, time limits, four connections) found no row of another statement and no setting left
  behind.
- **CP7.** A search by text (`q`) looked up the round, the ids and the crests of every match of its scope before it compared
  the names: 300,000 blocks for a page of 20 over a season. The names are now compared first, on `api.home_match_dates`, and the page's matches
  alone are read whole: as written, with CP2's bound. What could go wrong, and what was tried (26 December 2026):
  - Another answer: a text across two names, a name that is missing, a sign of the pattern (`%`, `_`), a tie on the last day, a cursor. The pages
    are those of a plain statement over `api.fixtures` (D8).
  - A cursor's public id looked up in the WHERE: its price hides the difference between a join by key and one that reads every club for each
    match (0.9 s instead of 0.07). It is a join, after the names.
  - The statistics of one table missing: not slower than before, and the search over a season with `core.provider_ids` never analysed, which passed
    30 s, takes 0.2 s. Those of all eight missing at once: a week takes 0.33 s, where the planner's own order took 0.06, and a whole season is
    stopped at 3 s, before as after.

## Left as they are

- The other statements. The home, a club, a player and the search read up to fifty times more with the written order. A match's own statements would
  gain 2 to 6 ms, for a setting to keep right.
- Plans kept by the connection (named statements): as fast once warm, but each connection of the pool has to meet each statement first, and
  keeps its plan in memory.
