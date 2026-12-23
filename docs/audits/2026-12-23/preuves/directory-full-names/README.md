# A player searched by his full name and stored as "F. Last": before and after, 23 December 2026

Compared with `claude/directory-name-search` (`b061212b`, pull request 603). Failure modes, written first:
[`FAILURE_MODES_DIRECTORY_FULL_NAMES.md`](../../FAILURE_MODES_DIRECTORY_FULL_NAMES.md). Tests:
`backend/api/test/directory-full-names.test.mjs`.

## In production, before

Public read API, 23 December, season 2026/2027.

| Text | Directory | Global search |
|---|---|---|
| jude bellingham, declan rice, erling haaland, bukayo saka | 0 | 0 |
| bellingham | J. Bellingham (Real Madrid), J. Bellingham (Dortmund) | the same two |
| haaland | E. Haaland, Markus Haaland | the same two |
| kylian mbappe | Kylian Mbappé | the same |

15,643 of the season's 36,519 players (43 %) are stored as an initial and a surname.

## Cause

The directory and the global search compare the text with `core.players.name`. For a player linked to Opta, the loaders keep Opta's name
there (`store.py`, PN-09), and Opta's display names are often shortened. The fuller ones are kept elsewhere: `core.entity_names`, kind `source_spelling` (the search reads kind `alias` alone, whose curated list
holds one player's nickname), and `core.provider_players.name` for the players linked to Transfermarkt. The PannaData loader also works
out Opta's first and last names (`read_players_bio_map`, `full_name`) without storing them.

## What each way would find

| Way | Players of the season | How it was measured |
|---|---|---|
| Transfermarkt's name | 44 % ± 5 of the 15,643, about 6,900; 89 % ± 4 of the 3,594 who played 900 minutes | 400 and 200 players drawn at random, those whose market values the public API shows: it shows them only for a link in use |
| The spellings of `core.entity_names` | not counted | The base was not read for this work |
| Initial and surname | all 15,643; 14,028 (90 %) share them with nobody, 7 players at most do | The names of the public directory |

An initial alone would also add players to 1,675 full names that already find someone, 8.5 % of those stored in full, up to seven at a
time. So a fuller name decides when there is one, and the initial is used when nobody else can be meant.

## Measured here

The API's real handler as `vega_read`, PostgreSQL 18, the synthetic base at production's size of the previous audits (120,000 players,
240,000 spellings), with the real public names of the season's 36,519 players on its own. Transfermarkt's names come from the snapshot of
6 July in the repository, given to the players they fit by initial and surname: 8,320 of the 15,643. This measures the search, not the
links of production.

**Who is found.** Each of the 15,643, by his fuller name, or by an invented first name with his initial when nothing is known.

| | Players | Found | Alone | Most answers |
|---|--:|--:|--:|--:|
| Fuller name known | 8,320 | 8,319 | 8,183 | 3 |
| Nothing known | 7,323 | 7,322 | 7,008 | 5 |

**Other searches.** 440 of them (names stored in full, fragments of names and clubs; no filter, home, since 1 September, one league, by
goals): every player found before is still there, in the same order, with the same fields. 434 answers are identical; 6 gain a player
whose fuller name is the one typed. Of the 1,675 players stored in full who have an "F. Last" namesake, 588 searches gain someone: 583
of exactly that name, 5 whose fuller name holds the text (Issa Doumbia, Idrissa Doumbia), as a stored name does.

**Time.** Both trees in turn, two warm-ups, nine timed runs, the median.

| Request | Before (ms) | After (ms) | Slowest before | after | Players before | after | Temp blocks after |
|---|--:|--:|--:|--:|--:|--:|--:|
| full name, known, no filter | 72 | 88 | 102 | 90 | 0 | 1 | 0 |
| full name, known, home | 68 | 100 | 69 | 103 | 0 | 1 | 0 |
| full name, known, since 1 Sept | 67 | 97 | 67 | 100 | 0 | 1 | 0 |
| full name, known, one league | 38 | 40 | 39 | 41 | 0 | 0 | 0 |
| common full name, no filter | 87 | 89 | 89 | 90 | 1 | 2 | 0 |
| common full name, home | 100 | 109 | 101 | 111 | 1 | 2 | 0 |
| stored in full, no filter | 87 | 90 | 88 | 92 | 1 | 1 | 0 |
| stored in full, home | 98 | 100 | 100 | 119 | 1 | 1 | 0 |
| nobody, two words, home | 67 | 71 | 70 | 71 | 0 | 0 | 0 |
| club of two words, home | 226 | 228 | 227 | 230 | 30 | 30 | 0 |
| initial and two letters, home | 125 | 127 | 126 | 130 | 5 | 5 | 0 |
| one word, no filter | 88 | 88 | 89 | 89 | 2 | 2 | 0 |
| one word, home | 267 | 267 | 271 | 268 | 2 | 2 | 0 |
| two letters, home | 304 | 307 | 306 | 332 | 4499 | 4499 | 0 |
| no search, home | 301 | 301 | 303 | 304 | 36759 | 36759 | 0 |

A full name now found costs what a name stored in full costs: there is a player to show where the page was empty. The lookup alone takes
1 to 2 ms, and is asked for two words or more only.

## Not verified

- The answers of production, before this is deployed.
- How many fuller names `core.entity_names` holds there.

## Reproduce

The base of [`directory-search`](../directory-search/README.md), then `names.mjs`, `coverage.mjs`, `parity.mjs` and `time.mjs`. The scripts
stay on the machine that made them: `.gitignore` keeps only the Markdown of an audit.
