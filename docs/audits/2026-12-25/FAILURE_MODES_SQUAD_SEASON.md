# Failure modes: the value of a club's squad, and the season in progress

Written before the code, 25 December 2026. Migration 266, `api.club_squad`. Tests: `backend/tests/test_p0_match_engine.py`
(`test_me7c…`).

A club's page shows its squad as Transfermarkt gives it now (value, 18 most valued, age, size) for the season in progress. For a
season that is over, whose squad nobody kept, it values the players seen on the pitch, at the end of that season (migration 204).

204 called « in progress » the highest season of every competition in the base. A calendar-year league's « 2027 » is filed under
2027/2028: the day the first one was created, 2026/2027 was over for every club in the world. On 25 December 2026, with the
2027 editions of Colombia, Ecuador and Brazil there, the page of the Stade de Reims for 2026/2027 said 78.0 M€, 27 players, on
3 December, 2nd of Ligue 2; Transfermarkt's own squad, asked for through 2027/2028, was worth 89.7 M€, 28 players, on
16 December, ahead of the first (80.2 M€).

**The rule.** A season is in progress until the next one begins, which takes a match played, not an edition created. For a club, the
next one has begun once it has itself played a league match of a later season, with its players' statistics: by then the site opens its
page on that season (`clubs_ahead`, `backend/api/src/routes/system.mjs`). For all clubs, once a league over two years
(« 2027/2028 ») has a result there, from July on. Everything else says nothing: a label of one year (« 2027 », « 2026 Saudi
Arabia »), a cup, a national teams' competition, an edition created early. MLS will open its 2027/2028 long before the leagues of
Europe do.

A first version closed the season of a club with its league: the page of a relegated club, or of one whose first match was put back,
lost its squad for weeks while the site still opened it on the season before.

| | Case | Expected |
|---|---|---|
| A1 | Ligue 2 in 2026/2027, another country's 2027 edition is in the base, then has begun | the squad as it is now, and its rank among its league's squads as they are now |
| A2 | a league over two years, its own or another, has a result in 2027/2028, from July on | 2026/2027: the players seen, valued on 30 June 2027 at the latest; 2027/2028: the squad as it is now |
| A3 | a Colombian club, its league's 2027 edition in the base; then begun without it (relegated, its match put back); then it plays | its 2026 season in progress; still; then over, and 2027 in progress |
| A4 | a Mexican club: its continental cup plays the edition filed a season ahead | 2026/2027 in progress: a cup says nothing |
| A5 | a club known by its cups alone, one of which plays its next edition | in progress, until A2 |
| A6 | a season the club has no match in, after its last one (its page opened on a season to come) | the squad as it is now, without a rank, as before |
| A7 | the same, before its first match | no figure, as before |
| A8 | an edition of the archives or of the cup files | says nothing of the season in progress, as before |
| A9 | an old season of a league collected no more, or of a tournament played every four years | over, as before |
| A10 | a league over two years whose 2027/2028 edition is there, without a match played | 2026/2027 in progress for all, its own clubs included |
| A11 | a competition that is not a league plays in « 2027/2028 » before the leagues do (the qualifiers of a Euro, from March) | says nothing |
| A12 | the club's later league match has no statistics of its players | in progress: its page has not moved either |
| A13 | a result filed in « 2027/2028 » and dated before July 2027 (a source's mistake) | says nothing |

What is a league is what `agg.league_levels` holds, as in the functions beside this one. Its guard knows cups by their names: one it does not know
(« Suomen Cup ») counts as a league. In the catalogue of 25 December, none of those closes a season still being played: the national cups filed by
calendar year (Finland, New Zealand) are those of countries whose league is too.

## A season that is over: the same value, without reading the whole season

204 read every player row of the season (380,000 on the scale base) to value one league, and wrote 6,000 to 8,000 temporary
blocks: that is what every club's page did since the first 2027 edition. 266 reads the matches of the league's clubs.

| | Case | Expected |
|---|---|---|
| B1 | any club, any season that is over | the same row as 208's function, both ways (`EXCEPT ALL`): a player seen in a cup counts, one without a minute does not, nor a match not finished |
| B2 | a season with many other leagues | no temporary block; only the rows of these clubs' matches |
| B3 | a row whose club did not play the match (an error of a source) | no longer counted, as in the grades |

Not changed: the date a season is valued at, 30 June, for a league that ends in December.

Measured on the scale base with squads, 1.3 million values and one 2027 edition (cache empty, the settings of the read API):

| | Read from the disk | Temporary | Time |
|---|---|---|---|
| Season in progress, 208 | 2,464 blocks | 349 | 99 ms |
| Season in progress, 266 | 574 | 0 | 17 ms |
| Season over, 208 | 3,071 | 453 | 130 ms |
| Season over, 266 | 1,894 | 0 | 39 ms |

878 pairs (season, club) over 2021, 2023 and 2025, 246 of them with a value: the same rows before and after. Not measured in
production, where this answer took 1.0 to 2.6 s on 25 December.
