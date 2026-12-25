# Failure modes: the home page that answers 503

Written with the code (25 December 2026). Tests: `backend/api/test/home.test.mjs` and `home-calendar-year.test.mjs` (HR-A…, HR-C8),
`home-snapshots.test.mjs` (HR-B…, HR-C…), `smoke-favourites.test.mjs` (HR-D5 to HR-D7), `backend/tests/test_home_snapshots.py` (HR-D1 to HR-D4,
HR-D8), `backend/tests/test_deploy_flow.py` (HR-D4: VI135_b, VI135_k).

`GET /api/read/home` is two statements: its version, then the page in one statement of some sixty lists. On a cold cache, or on a connection
that has never planned it, the second one came close to the 8 s limit, and past it on 25 December 2026 at 02:38 and 02:42 UTC: the first
visitor waited, then got a 503. Its cost was in lists the planner misjudged, and in the memory a connection takes to plan it.

**The rule.** The statement is lighter (A), and the four homes everyone opens are kept ready, one row each (B): the read API serves the row
while it is exactly what a live read would give, and reads live otherwise (C). The worker keeps them, and nothing depends on it (D).

## A. The statement, lighter

- **A1.** A list rewritten to be estimated right loses, adds or repeats a row. Each one is compared with the text it replaced, `EXCEPT ALL` both
  ways, for all competitions, one league, calendar-year leagues, no league and an archive.
- **A2.** From 20 December to 31 July two seasons are read: a list that takes one season at a time forgets the other, or keeps the last result
  of each instead of the latest of both. Same comparison on 10 December, in February, on the last minute of 30 June and the first of 1 July.
- **A3.** The covering index of the weekly grades (201) is written with each grade and never read: its predicate is one the column's `NOT NULL`
  already proves, which PostgreSQL 17 and later drop. The same index without the predicate is read, and alone.
- **A4.** `api.fixtures` joins 18 relations. Named four times, it was planned four times, on every connection of the pool: planning took
  51 to 63 MB a connection. It is read once, for the matches the page shows.
- **A5.** A Monday, or a week whose only results came without grades: the page shows the week before, through lists of its own. They take the
  same form as the week's.
- **A6.** A source that does not measure expected goals leaves a total of 0, not an absence. The « clinical » board ranked such a scorer first
  (« 6 goals, 0.0 xG »). Four goals never come from 0.0 xG: he leaves the board. A real total, even of 0.1, stays. This is the only change of the
  answer.
- **A7.** No match at all (no league, a season without a result): the same empty page as before, 200 and not an error.

## B. What is kept

- **B1.** A home kept under a key no visitor asks for serves nobody. The four are those of the site: the season it opens on and the one before
  (an archive), for all competitions and for Top 7 Europe + UEFA. The API names them from its own manifest, cups included, and their key is the
  one the site's request gives, whatever the order of the competitions.
- **B2.** The route that reads them for the worker, `/api/ops/home-snapshots/{0-3}`, would let anyone run a heavy read past the distribution's
  copy. It is behind the key of the status page: 404 without a configured key, 401 with another one, and nothing read in either case.
- **B3.** A kept home differs from the live one. It is the read API's own live answer, written by the worker: the same bytes, tag and lifetime,
  with `media=1` too.
- **B4.** Two statements at most, one on a 304 (backend/AGENTS.md, A3): the kept version is read inside the version's statement.
  A third only after a failure (C5, C6).
- **B5.** Rights: `vega_read` reads the view alone, `vega_calc` writes, the collection has nothing.

## C. When it is served

- **C1.** Two publications in a row, the second before the worker has written the first one's home: the kept version is not the current one, the
  page is read live. A home one publication old is never served as current.
- **C2.** Two workers cross (a Deploy), or an answer comes late: the newest by the read API's clock stays, a late « still current » of an older
  version touches nothing.
- **C3.** The worker stopped: the home is read live, as before this table, from the first change on, and in any case two hours after the last
  reading. The version does not count a player's name, an image or a season grade computed again: while the worker runs, the body is read again
  every hour even if nothing changed.
- **C4.** A home written by another release of the read API may have another form. Each release reads its own rows only; the old ones go after
  two days.
- **C5.** The live read fails: the last home kept, if it was found current less than 30 minutes ago (what the distribution already allows on an
  error), under its own tag, for 30 seconds. It is said: the `read failed` line stays, the answer carries `X-Vega-Home: late`, and the alarm on
  the 5xx counts it. Never for a page that names a version or a publication. Past 30 minutes, the 503: the copies the distribution and the
  browser keep of it end with these 30 minutes too (fresh, served while asked again, or on the next error).
- **C6.** The kept home is unreadable or gone between the two statements: the live read, never an error of its own.
- **C7.** `HOME_SNAPSHOT_GRACE_MS` (`infra/aws/api.yaml`): how long an older home may be served at once when a newer one exists. 0: never. Serving
  an older home is the owner's choice.
- **C8.** 1 July, the 20 December to 31 July window where two seasons are read, the day the site opens the next season: the day and the seasons
  are in the version or in the key. The kept home is the live one on each of these days, and the one of the day before is not served.
- **C9.** An answer past 1 MiB is refused, not kept. The hourly reading that fails keeps the home held, its version being the current one.

- **C10.** The scores go back. The home was kept at 20:00; at 20:20 a goal, and the distribution holds the home read live; at 20:26 another
  change, and its read fails: the home of 20:00 in its place would undo the goal. A request that names the home it holds (`If-None-Match`) is
  given an older one only if it is that very one; else the error, on which the distribution serves the copy it holds. The same within the grace
  of C7.

## D. The worker, the Deploy and the alarms

- **D1.** The round takes the calculator's time (0.25 vCPU). One scope between two passes, at most one answer waited for (15 s), four a round, a
  round every five minutes. A round costs the worker 4 to 7 ms of processor; the base, two light reads for a home that has not changed.
- **D2.** A scope fails, or the read API does not have the route yet (during a Deploy, after a return to an older release): one line in the log,
  the other scopes and the next round go on.
- **D3.** No origin or no key: nothing is asked and nothing is said. The key never leaves over plain HTTP.
- **D4.** The key and the origin come with the Deploy: the key is the one `ci/secrets.sh` already creates and `deploy.sh` already gives to the
  read API; its rotation replaces the worker's task, as for the other secrets. No new right in `deploy-roles.yaml`. The worker's stack is given
  the parameter's name: a Deploy of the worker alone reads it there, and without it saw other secrets than the last full Deploy, and refused.
- **D5.** The last check of a Deploy reads the home of all competitions. The homes kept by the code before are not served by the new one, so this
  read is live, on a base whose cache may be cold: a 503 there failed a good Deploy. The home alone is now asked again on a 503, for
  six minutes at most (a round of the worker), and each new try is said.
- **D6.** A home that is really broken must stay red: 503 to the end is a failure, and so is a home saved by its kept copy because its live read
  fails (`X-Vega-Home: late`). A home kept and current passes: the new code read it live.
- **D7.** Every other failure (another status, another form, any other read) is final at once, as before.
- **D8.** The home fails for an hour: the worker's own tries, 12 in 15 minutes, were half of the 25 errors that raise the alarm on the 5xx. A
  scope that fails is asked again 5 minutes later, then 10, 20, and every 30: 8 errors in the first 15 minutes, 4 at most afterwards. The
  scopes that answer keep their round; the first answer brings the usual one back. A 404 (D2) reads nothing and changes nothing. After a long
  failure the homes are kept again within half an hour: they are read live until then.

## Not covered

- A home outside the four (one league, a personal choice) is read live, with the statement of section A.
- During a match the version changes every minute: with a grace of 0, most first visitors of the evening still wait for a live read (C5 is then
  the net).

- Planning still takes 34 to 44 MB on a connection's first home. Reading the views' text less often is what lowered it; the planner's settings
  (`join_collapse_limit`, `geqo`) gain 6 MB at best and make the statement slower, and a prepared statement with a generic plan
  (`plan_cache_mode`) keeps the plan in memory and reads the partitions of every season.
- The lists of the season's scorers still write 474 temporary blocks for all competitions (`season_stats`, more rows than `work_mem` holds), as
  before.
