# Failure modes: a text searched in the directory with a venue, role, result or period

Written before the code (23 December 2026). Tests: `backend/api/test/directory-search.test.mjs`. Measurements:
`preuves/directory-search/`.

A search over every competition took 4.0 to 6.6 s in production, for two players found or fifteen thousand. The clubs,
competitions and latest match of all 40,000 players are worked out, with their forty statistics, to build the text each one is
compared with. Without these filters the same search takes 0.7 s: it first keeps the players who can match (name, alias, club or
competition), then does that work for them alone. The filtered statement must do the same.

## A. The same answer

- **A1.** The text of a player is his name, his clubs, his competitions and his aliases, folded (case, accents). A search by any
  of them, by a part of one, or across two of them ("egal 7 club large 31005") keeps the players, order and total of a plain
  statement over `api.player_appearances`.
- **A2.** A player found by his club still counts all his matches of the selection, those for his other clubs too: the search
  chooses players, not appearances.
- **A3.** Only the clubs of the matches kept count: a club he played for away only does not find him among the home matches.
- **A4.** A player who did not play one minute of the matches kept has no club in his text but the one of his latest match. He is
  found by it (with `minutes=0`).
- **A5.** A player without a name is found by "joueur", the name he is shown under. A merged player never appears.
- **A6.** A text of signs alone (`·`, `%`, `_`, `\`) is compared as it is written, and is no wildcard. An accent alone
  folds to nothing, which everyone has.
- **A7.** Nothing prepared, half the matches, all of them, or some corrected since: the same answer.
- **A8.** With a position, a club, a number to reach, another order, named leagues, a whole selection or a second page: the same as
  those requests without the restriction.
- **A9.** A text nobody has: an empty page and a total of 0, not an error.

- **A10.** A text of several words may lie in one field, or run from the end of one to the start of the next, over whole fields
  between them. Wherever its longest word is, the player must be among those kept: at the start, in the middle or at the end of the
  text, with a double space, a repeated word, more words than are worth taking apart.

## B. What it may read

- **B1.** Clubs, competitions and latest matches are worked out for the players who can match, not for the season's.
- **B2.** Nothing is written to disk for a name, a club or a competition of ordinary size.
- **B3.** When no club and no competition matches, the season's appearances are not read a second time to look for them.
- **B4.** One or two letters, which almost everyone has and which the page sends when the reader stops typing: only the clubs and
  competitions are worked out for everyone, the statistics and the rest for the page alone, without copying the season to disk.
- **B5.** Words that everyone has beside one that few have ("egal 7", where all are "egal"): the players kept are those of the whole
  text, not of its longest word.
