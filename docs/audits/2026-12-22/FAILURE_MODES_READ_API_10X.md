# Failure modes: read API reads that work out more than they show

Written before the code (22 December 2026). Tests: `backend/api/test/read-10x.test.mjs`. Measurements:
`preuves/read-api-10x/`. Each item says what must stay true, so that a faster read never becomes another answer.

## A. Rankings: a page of keys joined to a nine-relation view

`api.player_levels`, `api.award_race` and `api.power_players` join nine relations. Joined to the page's keys they pass
`join_collapse_limit` (8): the planner builds the season's whole ranking, then keeps the page.

- **A1.** The page must hold the same players, in the same order, with the same values: first page, deep page, one
  position, one role, the women's ranking, the last page (shorter than its limit).
- **A2.** A page past the end keeps its answer (404 on page 1, an empty list and the total afterwards).
- **A3.** The keys must be read before the view, whatever the season's size: the rows read from the ranking's table are
  bounded by the page, and nothing is written to disk.
- **A4.** `OFFSET 0` is what keeps the view apart. Without it the planner may flatten the lateral read and the first plan
  comes back: A3's test must fail if it is removed.

## B. Player directory: names and photos of every player for a page of twenty

- **B1.** Names and public ids only break ties. Players tied on the order's number at the page's edge must still be
  ordered by folded name, name, then public id, and no player may appear on two pages or on none.
- **B2.** A player merged into another (`core.players.merged_into`) is in neither the page nor the total.
- **B3.** `NULL` numbers (no grade, no xG) stay last in both directions, and tie together.
- **B4.** An order by name, a text search, a whole selection (`whole=1`) and `detail=profile` need every name, or return
  every player: they keep their present read.
- **B5.** Position, group, minutes, statistic conditions and club filters apply before the page, as they do now.
- **B6.** A page past the end is empty, with the right total.

## C. Dated directory over every competition

The projection of dated facts (249) is read only when several leagues are named. No league named means every
competition, the widest scope of all, and it takes the unprojected read.

- **C1.** The same dates with no league, and with every league of the season named, give the same players, totals and sums.
- **C2.** A match whose facts are not ready is read live, in the same answer.
- **C3.** One league named keeps its present plan.
- **C4.** Fractional sums stay decimal (the order of additions must not change the last digit).

## D. Fixtures of a season: seventeen joins for every match to show fifty

- **D1.** Same matches, same order (day, then public id), both directions.
- **D2.** Several matches on the last day of the page: the cut falls inside a day, and the public id decides. The
  narrowed read must keep the whole of that day.
- **D3.** Matches without a date come last in both directions, and are reached by the cursor.
- **D4.** Fewer matches than a page: no bound at all, not an empty answer.
- **D5.** A season named by its native label selects the same editions as before.
- **D6.** A text search reads names: it keeps its present read.
- **D7.** Cursor, dates, leagues, two clubs and status combine as before.

## E. Club read: the page's appearances worked out once per match

- **E1.** The same appearances, once each, for a full, a preview and a played-only read, and for a player's read.
- **E2.** A player on the bench of a match with statistics, and one without any, keep their rows.
- **E3.** The appearances' tables are read once per page, not once per match.

## F. Europe summary: whole rows sent to keep a third of them

- **F1.** The same body, field for field: a match without team statistics, without scoring, with one side's statistics
  only, and a club that plays in two leagues.
- **F2.** `team_stats_ok` false keeps the match and its unreliable flag.

## H. A nation's players: each career read once per match played

29 nation pages answered 503 on 22 December 2026, 19:54 to 20:26 (Paris): 23 pages asked in the same second, at 1.6 to 2 s of
database each. `api.nation_players` looks a player's current club up through his whole career, before it adds his matches of
the edition together: 95 lookups for the 27 players of `t_486gYN`, 94 for 37, 95 for 40, 96 for 26.

- **H1.** The club stays the one of the latest club match by kick-off time: moved inside the season, last played for a club
  years ago, matches without a kick-off time, a season that ends after the next one began, never played for a club.
- **H2.** One lookup per player: more matches in the edition read no more careers. Matches, minutes, goals and xG stay summed
  over all of them, in the same order.

A first attempt read his last two seasons only. It was wrong when his latest season has only matches without a kick-off time
(found by the independent check), and no faster once corrected. It is not in this branch.

## I. The clock of the forecasts, asked by every fixtures request

- **I1.** The same time as the joined view, to the microsecond: the entity tag is made of its text. One exception, accepted:
  a forecast whose match has since lost a club, which the joined view leaves out. The tag then moves once; it is never stale.
- **I2.** No forecast at all: the same empty value.

## J. A club's competitions: every competition's seasons gathered first

- **J1.** The same rows and seasons, in the same order: a competition with regular seasons only, with archives only (left
  out), with both, with none.
- **J2.** The seasons read are those of the competitions asked for.

## G. What no change may do

- **G1.** Read a relation the role cannot read, or a `core` table from a route.
- **G2.** Change a body, a status, an entity tag's inputs or a cache lifetime. One exception, accepted: a directory filtered by
  venue, role or result adds its sums exactly, as a dated one does. Their last digit can move, so their tags carry the same
  `decimal-sums` mark, and each copy kept before the deployment is read again once.

## K. Pass links rebuilt from the raw actions on every read

A player's style places his share of the passes received among his league's players, a club's passing adds up its pairs, a
player's partners his own. In Opta leagues each of them rebuilds who passed to whom from 1,600 raw actions a match: 190 matches
for one style page (1.5 s in production), and `teams.id.passing` passed the 8-second limit 7 times in the ten days to 22 December.
One row per match keeps its links (`agg.opta_pass_links`); the actions stay the only truth.

- **K1.** The three reads answer as migrations 210 and 243 did, whatever part of the matches is filled: cards and deleted events
  skipped, actions without a player or a club, a pass to oneself, a failed pass, the end of a half, a network of PitchAPI for
  the match or for one club only, a match not finished, a match without actions.
- **K2.** A match is stale in the transaction that writes its actions: added, moved to another player, club or match, removed,
  emptied. Until it is filled again it is read from its actions.
- **K3.** A writer and the worker at the same time: neither loses the other's work. The worker leaves a match being written; a
  writer that arrives during a fill marks the match again after it.
- **K4.** A write rolled back changes nothing.
- **K5.** A match removed takes its row with it. A match unknown to `core.matches` gets none.
- **K6.** The fill is bounded, newest season first, and never stops the worker: an error is printed, and the page tried later.
- **K7.** A filled league reads no action.
- **Accepted.** A statement on one partition by name is not seen: every writer names the parent table (checked on 23 December
  2026), as the archive guard and the data versions already require of `TRUNCATE`.
