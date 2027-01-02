# Failure modes: the site's global search and players stored as "J. Last"

Written before the code (23 December 2026). Tests: `backend/api/test/search-full-names.test.mjs`. Measurements:
`preuves/global-search-full-names/`. Part D was added on 2 January 2027.

`/api/search` has the directory's gap: `jude bellingham` finds nobody, because every word is looked for in the stored name, "J.
Bellingham". The rules that tell whom a full name means are the directory's, used as they are
([`FAILURE_MODES_DIRECTORY_FULL_NAMES.md`](FAILURE_MODES_DIRECTORY_FULL_NAMES.md)). What is new here is the order of the six players shown.

## A. Who is found, and where

- **A1.** A player whose fuller name answers is judged on that name, by the rules of the others: the exact name is rank 0, the same words
  among more are rank 1, a fragment is rank 2. His own row still shows the stored name.
- **A2.** A fuller name that says otherwise rules him out, as in the directory.
- **A3.** A guess (nothing fuller is known) is shown only when nobody else answers, the players found by words apart included: "luis
  suarel" finds Luis Javier Suarel, not the L. Suarel nobody knows more about. Alone, he has rank 2: a guess is not an exact name.
- **A4.** He played in the season, or he is not shown.
- **A5.** Case, accents, the characters that cut words, several spaces: the same player.

## B. The other searches

- **B1.** One word, an initial already typed, a club, words in another order, words left to a club: the same answer, from the same
  statement, character for character.
- **B2.** A search that already finds players keeps them all in the same order. A player found by his fuller name takes the place his
  relevance gives him; past six, "more" says so. At equal relevance he comes after those shown under the name typed: "ryan edwards" gives
  Ryan Edwards, then R. Edwards, whom the alphabet alone would put first.
- **B3.** An alias typed whole ("cr7") keeps its first rank: the fuller names are not aliases, which any of their words would match.
- **B4.** An answer kept by a browser from before the change is not confirmed: the tag changes.

## C. What it costs

- **C1.** One word asks nothing more. Two or more ask one short read, by index.

## D. A well-known player is called by any of his names (2 January 2027)

"Vinicius" gave four players stored as Vinicius, then Abner and Caio Vinícius, and not Vinícius Júnior; "Dembele", "Martinez",
"Alvarez", "Silva" and "Williams" left out Ousmane, Lautaro, Julián, Bernardo and Nico: at equal relevance the alphabet chose the six.
Tests: `search.test.mjs` ("a well-known player...") and the oracle of `search-steps.test.mjs`.

- **D1.** Every word typed is a whole word of his name, or his alias, and he was once worth 25 M€ or more: he comes before all the others,
  the dearest first. The dearest day of his career counts, not the last one.
- **D2.** Typed in part ("vini"), names that answer alike are ordered by that value, then by the alphabet. A fragment never passes a whole word.
- **D3.** Under 25 M€, without a value, or valued by another source than Transfermarkt: the order of before.
- **D4.** His rank does not change: 1 when the name typed is only one of his. Agon and the MCP server, which refuse a name that several
  players share, therefore refuse when a player listed below has a better rank than the first (`playerOf`).
- **D5.** The values are read by the index `signing_price_range` (339), which holds those above the bound alone: about 2 ms for 2,100 values,
  on a base of 177,000. Bound and index go together: another bound reads the whole table.

## Not covered

- The first name last ("bellingham jude"), or a full name followed by a club ("jude bellingham real"): what they found before.
- The local index of the navbar, used when the API has no search: it has no fuller name.
