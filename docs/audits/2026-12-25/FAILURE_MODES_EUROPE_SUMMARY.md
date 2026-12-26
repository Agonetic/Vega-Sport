# Failure modes: the summary of the big clubs, rebuilt for each first visitor

Written with the code (25 December 2026). Tests: `backend/api/test/read-10x.test.mjs` (F1 to F6), `home-snapshots.test.mjs` (ES-B…, ES-C…),
`edge-logs.test.mjs` (GH149-a), `backend/tests/test_home_snapshots.py` (ES-D…), `tests/europe-pool.test.mjs`.

`GET /api/clubs/europe/summary` is read by `/clubs` and by the club pages: the clubs of the seven big leagues, their figures and their ranks,
worked out of every match of ten competitions (some 1,600 on 25 December). A browser or the distribution that holds it is answered in one light
statement. The others, about 70 a week, waited for the whole of it: 1.4 s on average, 3.3 s for one in twenty (the week before 25 December).

**The rule.** The statement reads each table once, whatever the number of matches (A). The summary of the season the site opens on is kept ready by
the means of the four homes ([`FAILURE_MODES_HOME_READ.md`](FAILURE_MODES_HOME_READ.md)): one more row of `agg.home_snapshots`, written by the
worker (B), served while it is exactly what a live read would give (C). No new table, no new right.

## A. The statement, lighter

- **A1.** `api.match_scoring` says a side's own goals and penalties by looking one match up in five tables. The summary now counts the goals and the
  shots of all its matches in one reading each, and applies the same rule itself. The two must agree on what a source can give: a shoot-out, a goal
  without its flag, of a third club or of nobody, a shot missing or without a situation, events or shots not read (F3, nineteen cases). On 26 December
  the two were compared on 52,000 random matches: no difference. A later migration that changes the rule in SQL alone fails F6.
- **A2.** The lists are joined in the read API, not in SQL. The planner takes the list of matches for one row, and may compare every row of two lists
  with each other: a first version ran for two minutes on one of the test bases.
- **A3.** Nothing says how many matches a list of identifiers names: the planner counts ten, and walks an index a page at a time for 1,600. This
  statement alone asks for grouped reads (`bitmapReads`, `backend/api/src/db.mjs`).
- **A4.** `levels` listed the ranked clubs in the order the plan met them, so another plan gave other bytes. The order is now said: the clubs' own
  numbers, what the test bases already gave.
- **A5.** A side whose opponent has no statistics counts for none, as in `api.match_team_sides` (F1).
- **A6.** The pinned read (`generation=`) keeps its text word for word on the second try, and its 409 before the statement
  (`stale-generation.test.mjs`, `abuse.test.mjs`).

## B. What is kept

- **B1.** The kept answer differs from the live one. It is the read API's own live answer: the same bytes, tag and lifetime, two statements, one on
  a 304. `X-Vega-Home: kept` and `kept` in the logs tell it apart.
- **B2.** One season, the one the site opens on, without `generation`. Every other request is read live, with section A.
- **B3.** The worker's address is the next rank, `/api/ops/home-snapshots/4`, behind the same key: nothing is read without it. Its family is named
  for the access logs.
- **B4.** An answer past 1 MiB is refused (413), not kept, and served live as before. It weighs 0.57 MB on 25 December, 0.5 MB for a whole season
  on the test bases.

## C. When it is served

- **C1.** After a publication: the version read by the request is not the row's, the summary is read live. The rule is the one of every 304 of this
  address; there is no margin.
- **C2.** Nothing kept (the worker off, no key, an empty table, the first minutes of a release, whose rows are its own): read live.
- **C3.** The row is unreadable, or replaced between the two statements: read live, one line in the log, never an error.
- **C4.** The worker stops: the day is in the version, a row serves until midnight UTC at most.
  With the worker writing a day of 24 matches, whistles taken back and details in pieces, 2,347 kept answers were each compared with the live
  one in the same instant of the base: no difference (26 December). What escapes the version is a write made by hand, and a migration that
  changes a view without a change of the read API: until midnight UTC too.
- **C5.** A club's name and image are not in the version. They wait a day at most, as for whoever holds the answer today (`publication.mjs`). So do
  the numbers of the publication in the answer (`generation`, its date): those of its reading.
- **C6.** Two workers cross (a Deploy): the newest by the read API's clock stays, as for the homes.

## D. The worker

- **D1.** It asks for the fifth rank once the read API has said it has five: a new worker beside an older API, or the reverse, asks for four.
- **D2.** The read API fails for an hour: 10 errors in the first 15 minutes, 5 at most afterwards, of the 25 that raise the alarm (8 and 4 before).

## E. What it costs, and what it saves

Blocks read a day, production's visits (ten whole readings a day) on the test base:

| | Before | After |
|---|--:|--:|
| Whole readings for visitors | 10 × 57,600 = 576,000 | 10 × 15,400 = 154,000 at worst, none kept |
| « Is it still the current one? », every 5 minutes | | 288 × 540 = 156,000 |
| Readings for the worker | | 12 × 15,800 = 190,000 at worst |
| Total | 576,000 | 500,000 at worst |

- **E1.** The version changes with every match written. Read again at each change, the summary would cost more on a Saturday than its visitors do:
  a row that changed is read again two hours after its last reading at the soonest. Until then, live.
- **E2.** A release has its own rows: each Deploy reads the summary once more for the worker.

## Not covered

- While matches are played, most first visitors still wait for a live read: two thirds of the time it took with everything in memory, half with
  nothing (127 ms for 181, 835 for 1,760, on a test disk of 0.6 ms a read).
- How often the version changes on a match day in production was not measured.
