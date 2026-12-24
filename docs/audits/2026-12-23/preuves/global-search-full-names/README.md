# The global search and the players stored as "J. Last": before and after, 24 December 2026

Compared with `claude/directory-full-names` (pull request 604), which this follows. Failure modes, written first:
[`FAILURE_MODES_GLOBAL_SEARCH_FULL_NAMES.md`](../../FAILURE_MODES_GLOBAL_SEARCH_FULL_NAMES.md). Tests:
`backend/api/test/search-full-names.test.mjs`. In production, on 23 December, `jude bellingham`, `declan rice`, `erling haaland` and
`bukayo saka` found nobody (table in [`directory-full-names`](../directory-full-names/README.md)).

## Measured here

The API's real handler as `vega_read`, PostgreSQL 18, the base of `directory-full-names`: production's size, the season's real public
names, Transfermarkt's names given to 8,320 of the 15,643 players stored as "J. Last". It measures the search, not production's links.

**Answers.** 1,224 searches drawn at random.

| Search | Number | Identical | Gain a player | Player found before | now | first now |
|---|--:|--:|--:|--:|--:|--:|
| A name stored in full | 300 | 293 | 7 | 300 | 300 | 293 |
| The same, last name first | 120 | 120 | 0 | 120 | 120 | 114 |
| A surname and a club | 120 | 120 | 0 | 120 | 120 | 120 |
| A fragment of a name | 184 | 183 | 1 | | | |
| "J. Last", a fuller name known | 300 | 0 | 300 | 0 | 300 | 272 |
| "J. Last", nothing known, an invented first name | 200 | 0 | 200 | 0 | 200 | 192 |

No player is lost, moved among those already found, or replaced; the clubs are the same. The eight searches that gain someone gain a
player of the name typed, after those shown under it: Ryan Edwards, then two R. Edwards who are Ryan too in this base. The four names of production find
one player each, with rank 0.

**Time.** Both versions in turn, two warm-ups, fifteen timed runs, the median.

| Search | Before (ms) | After (ms) | Slowest before | after | Players before | after |
|---|--:|--:|--:|--:|--:|--:|
| full name, fuller name known: jude bellingham | 30.5 | 26.5 | 34.0 | 28.4 | 0 | 1 |
| full name, fuller name known: erling haaland | 28.2 | 23.9 | 30.1 | 26.8 | 0 | 1 |
| full name, stored in full: kylian mbappe | 28.1 | 29.2 | 28.5 | 31.9 | 1 | 1 |
| common full name: jose garcia | 31.4 | 27.6 | 33.7 | 29.2 | 3 | 4 |
| two words, nobody: zzzz zzzz | 27.7 | 28.9 | 30.9 | 30.4 | 0 | 0 |
| initial already typed: j. bellingham | 96.0 | 93.2 | 97.5 | 96.3 | 2 | 2 |
| club of two words: club c4ca | 33.7 | 34.3 | 35.9 | 36.5 | 1 | 1 |
| two short words: ma jo | 92.2 | 93.6 | 94.8 | 115.6 | 6 | 6 |
| one word: bellingham | 27.7 | 27.1 | 28.6 | 28.2 | 2 | 2 |
| two letters: an | 104.9 | 102.6 | 106.8 | 105.4 | 6 | 6 |

## Changes

- The directory's lookup (`full-names.mjs`, moved from `players.mjs`) also gives the fuller name that answered.
- A player it finds is judged on that name by the search's own rules. A guess comes last, and is given only when no other player answers.
- Without such a player, the search's statement is the one of before, character for character.

No migration: the view is that of pull request 604.

## Not verified

The answers of production, before this is deployed.

## Reproduce

The base of `directory-full-names`, then `search.mjs parity` and `search.mjs time` with the two trees. The script stays on the machine that
made it: `.gitignore` keeps only the Markdown of an audit.
