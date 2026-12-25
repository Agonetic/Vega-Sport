# Failure modes: the search, the directory, a nation, a match to come, a past squad and a table read less

Written before the code (25 December 2026). Tests: `backend/api/test/search-steps.test.mjs`, `directory-search-season.test.mjs`, `directory-search.test.mjs`,
`directory-full-names.test.mjs`, `players-parameters.test.mjs`, `entity-reads.test.mjs`, `players-support.test.mjs`, `backend/tests/test_entity_reads.py`, `test_standings_verdict_once.py`.

These reads answer in seconds, or with a 503 at 8 s, when the database has not kept their blocks in memory. Each works out far more
than it shows. The rule for all of them: the same rows, in the same order, from fewer blocks. Where two rows had no order between
them, this file says which one is now first.

## A. The search (`/api/search`)

Every name holding a term was judged (its words cut and compared) before seven were kept. Names are now put in steps that need no
judgement, and judged step by step until seven are found.

- **A1.** A step holds a player who comes before one of a step above: the seven are wrong, and nothing says so. One letter more
  than the term is not the same share of a word for "zo" (2 of 3) and for "abdelkadi" (9 of 11): steps by length are for a term
  alone, never for several.
- **A2.** An alias typed whole is a whole word of the name, for the step too, alone or among other terms.
- **A3.** A player without a name, found by his alias: his missing name holds no term. He is not taken for one who holds them all.
- **A4.** A term with signs (`(`, `+`, `|`, `[`, `\`, `%`) is compared as it is written: it now also goes through a regular
  expression.
- **A5.** What the name leaves to the club or the league must be answered in one match of the season. A name whose missing terms no
  club and no league hold together is dropped early; no other is.
- **A6.** A word that hundreds of names hold: the names judged are those of the first steps, not all of them.

## B. One word in the directory, over every competition (`q`)

- **B1.** The same players, order and total as a plain statement, on the first, second and last page: name, club, part of a club,
  competition, alias, "joueur" for a player without a name, signs.
- **B2.** A player who never left the bench, or whose only clubs have no name, has the club of his latest match in his text. He is
  found by it with `minutes=0`, and not otherwise.
- **B3.** A word nobody has: an empty page and 0.
- **B4.** With an order, a ranking, a position, clubs or a number to reach: the players of the same request without the word whose
  text holds it.
- **B5.** The season's rows are read for the players who have the word, not for everyone.
- **B6.** A word that thousands of players have ("ligue"), by fewest goals: they are all tied, and the planner expects a handful.
  Comparing every tied player with every player found (38,000 by 27,000) passes 8 s, where the former statement answered in three.
- **B7.** A text in chosen leagues ("best grades" of one league, and a name): after the thresholds the planner expects one player, and works
  the clubs and the competitions of the whole league out again for each one kept: 10 s, over 25 s for three leagues. It depends on its
  statistics, so on the day. That statement is planned without nested loops, as the ones on the appearances are. Such a plan reads every joined
  view whole: the matches of every season twice, every name and photo. The clubs of the leagues, the names of the players whose sums pass the
  thresholds and the keys of the page's matches are asked by their ids. Same players, order, total and fields as the whole list.
- **B8.** A deep page with a position and a grade (`pos=D&gmin=55&page=400`): the planner expects three players and compares 10,000 with
  8,000, 5 to 12 s. Past the 500th player the list is hashed, as for the word of B6.

## C. Clubs, and whole selections, with a condition on the matches

- **C1.** Clubs asked with a venue, a role, a result or a period: the players who played for them in the matches kept.
- **C2.** Such a player still counts all his matches of the selection, those for his other clubs too.
- **C3.** The appearances of the clubs' players alone are read whole.
- **C4.** A page of the whole selection (3,000 players of 35,000) keeps the appearances of its players, not a copy of the season.

## D. The nearest profiles (`/api/players/{id}/similar`)

- **D1.** The same eight, in the same order, a player without a level (no role, no team) included.
- **D2.** Eight players are named, not every player of every season.

## E. A nation's players (`api.nation_squad`, `api.nation_players`)

- **E1.** The latest edition someone played for the nation, its players and their sums: the same rows, for a nation without a
  match, one merged into another, matches without a day, minutes unknown or nil.
- **E2.** Two editions that end on the same day had no order between them: the lower id is now kept.
- **E3.** A player's club is the one of his latest club match by kick-off, whatever the season; none if he only played for a nation.
- **E4.** The squad alone reads no career. A player's club reads his rows from the newest until one is for a club.
- **E5.** Two club matches at the same kick-off, or both without one, had no order between them: the later day, then the later
  recorded match.

## F. A nation's matches (`api.nation_matches`)

- **F1.** The same matches: held twice the same day or a day apart, the kept one first by the same rule, with the round and the
  shoot-out only the other copy holds.
- **F2.** An opponent merged into another keeps the name, id and crest of the one it was merged into.
- **F3.** The coverage of a cup's matches is asked match by match; that of no other match is read.
- **F4.** Two matches of the same day had no order between them on the page: the match's id now decides, so that the answer and its
  validator do not change with the plan.

## G. Absences (`api.team_absence_players`, `api.match_absence_players`)

- **G1.** The same rows for clubs and nations, linked to Transfermarkt or not.
- **G2.** A nation's rows need its players' ids alone: no career is read.

## H. A match to come (`api.match_preview_bundle`)

- **H1.** The same document, byte for byte, for clubs and nations, played or not.
- **H2.** The opponent's past matches are probed once each, not once per player.

## I. The squad of a past season (`api.club_squad`)

- **I1.** The same value, age, size and rank for every club and season.
- **I2.** The source can give a player to a club in a match of two others. Reading the matches of the league's clubs would lose
  him: he is looked for in the season's list of who played for whom (`agg.player_list_teams`, worked out from the same rows whatever
  the match), then his own rows confirm it.
- **I3.** That list late or ahead of the statistics: a name it holds and the rows do not is not counted. Only a player given to a club
  in a match of two others, in an edition whose list does not hold him yet, waits for the next refresh of the list.
- **I4.** The season being played reads Transfermarkt's page of the club, as before.
- **I5.** The appearances of the league's clubs are read, not those of the season.

## J. A table (`api.standings`, `/api/standings`)

- **J1.** The same rows for every kind of table: official, late, ahead, contradicting itself, grouped, by phases, withheld;
  Agonetic's own, current, late, alone or missing.
- **J2.** Whether an edition serves Agonetic's table is asked once per edition, not once per club.
- **J3.** A season is asked by its label or by the league's own: the same edition as before, a 404 for one the league did not play.
- **J4.** One season asked builds no other season's table.
- **J5.** The home page reads this view for one edition: its plan must not get worse.

## K. « Efficaces » (the clinical ranking)

- **K1.** Six goals and 0 xG over a season are goals whose xG was not measured, not a finisher: he is not ranked.
- **K2.** Everywhere else he keeps his goals, and a player with any xG keeps his place.
- **K3.** The rule changes and the data does not: a list kept by a browser or the distribution was said unchanged (304) until midnight UTC. The
  shape of the directory's version moves with the rule.

## L. The Deploy

- **L1.** The new API on the former base: it asks nothing that 263 adds, and answers the same, as slowly as before.
- **L2.** The former API on the new base: every function and view keeps its name, columns and types.
- **L3.** 263 waits 3 s at most for a lock and touches no table; a long read of one of the three views makes it stop, unchanged, and
  start again.

## M. Left as they are: the errors CloudFront keeps

Keeping a 500, 502, 503 or 504 for 5 s was tried on paper and dropped. An older copy stays served either way. But CloudFront ignores
`no-store` for these codes and the setting is the whole distribution's: the retries the site makes within 5 s would be answered with
the kept error, for a page of the whole directory (read again at once) and for a live match (`Retry-After: 1`).

## N. The values of a statement

- **N1.** PostgreSQL refuses a value that is sent and never written in the statement: a 503 for every such request, whatever the season
  holds. Every combination of the directory's filters is asked, and each value of each statement looked for in it.
- **N2.** A full name, clubs and a condition on the matches: the players are found by the clubs, and the names a source gives are left to the
  last comparison. Same answer as the same request without the name, for the player it means.

## O. Left as they are

- One letter over the whole selection of every competition (`q=a&whole=1`): 35,000 players named, 2.4 to 9 s, and over 25 s with
  `minutes=0`. Without nested loops it takes 3.5 s in every case, but the usual one gets slower. The site never asks it: it reads whole
  selections without a text.

## P. A nation set beside others (`/api/nations/lines`)

The « Analyse » tab of a nation read twelve nation pages, nine rankings and the level of some 80 players one by one: about 98 requests.
One read now gives the Elo and the ranked players of the nations it names, 13 at most.

- **P1.** The same Elo and the same players, scores and positions as the nation's page and each player's level, whatever the nation.
  The former tab read the 200 first players of each position, then the missing ones only for a nation with an incomplete line:
  the tab of another nation could leave out one of its best defenders. Every player of the squad counts now.
- **P2.** A score is rounded to one decimal before any mean, as in the reads it replaces: a mean of raw scores differs in the
  second decimal.
- **P3.** An unknown id, a club or a place still to be taken (« Winner Group A ») is left out, and takes nothing from the others.
  A nation without a squad is there, with nobody.
- **P4.** The Elo starts on the day the site starts reading it (`ELO_START`): an earlier one would hide points without an error.
- **P5.** A season without levels keeps the Elo; a season the base does not hold gives no nation.
- **P6.** Only the levels of the squads' players are read, and no player's career.
- **P7.** Fourteen ids, the same id twice, a malformed one, none: a 400, before any read.
