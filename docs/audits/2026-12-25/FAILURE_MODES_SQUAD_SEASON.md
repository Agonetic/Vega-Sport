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
next one has begun once its own league has played in a later edition, whatever its label; without a league that season, once
everything it plays has. For all clubs, once a league over two years (« 2027/2028 ») has. Everything else says nothing to a club
that does not play there: a label of one year (« 2027 », « 2026 Saudi Arabia »), a national teams' competition, an edition created
early. MLS will open its 2027/2028 long before the leagues of Europe do.

| | Case | Expected |
|---|---|---|
| A1 | Ligue 2 in 2026/2027, another country's 2027 edition is in the base, then has begun | the squad as it is now, and its rank among its league's squads as they are now |
| A2 | a league over two years, its own or another, has played in 2027/2028 | 2026/2027: the players seen, valued on 30 June 2027 at the latest; 2027/2028: the squad as it is now |
| A3 | a Colombian club, its 2027 edition in the base; then begun | its 2026 season in progress; then over, and 2027 in progress |
| A4 | a Mexican club: its league is in 2026/2027, its continental cup already plays the edition filed a season ahead | 2026/2027 in progress: the league decides |
| A5 | a club known by its cups alone, and one of them plays its next edition; then all of them | in progress; then over |
| A6 | a season the club has no match in, after its last one (its page opened on a season to come) | the squad as it is now, without a rank, as before |
| A7 | the same, before its first match | no figure, as before |
| A8 | an edition of the archives or of the cup files | says nothing of the season in progress, as before |
| A9 | an old season of a league collected no more, or of a tournament played every four years | over, as before: it has no later edition of its own, others do |
| A10 | a league over two years whose 2027/2028 edition is there, without a match played | 2026/2027 in progress for all, its own clubs included |
| A11 | a competition that is not a league plays in « 2027/2028 » before the leagues do (the qualifiers of a Euro, from March) | says nothing to the clubs that do not play it |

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
| Season in progress, 208 | 2,464 blocks | 349 | 107 ms |
| Season in progress, 266 | 473 | 0 | 15 ms |
| Season over, 208 | 3,071 | 453 | 139 ms |
| Season over, 266 | 1,793 | 0 | 38 ms |

878 pairs (season, club) over 2021, 2023 and 2025, 246 of them with a value: the same rows before and after. Not measured in
production, where this answer took 1.0 to 2.6 s on 25 December.
