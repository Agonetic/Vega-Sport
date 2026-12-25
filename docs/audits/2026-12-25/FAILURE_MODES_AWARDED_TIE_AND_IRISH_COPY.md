# Failure modes: an awarded cup tie the page never shows, and a copied league the list forgot

Written before the tests and the code (25 December 2026). Two details left by the work on the frozen cups.

## A. The awarded tie

Ayr United – Edinburgh City, Scottish League Cup, 18 July 2026: 2–0 on the pitch, then recorded as 3–0 by the SPFL, Edinburgh City having fielded an
ineligible player ([statement of 22 July](https://spfl.co.uk/news/spfl-statement-premier-sports-cup-md3)). The base is right: `awarded`, 3–0, from Opta.
The API lists as a fixture every row that is not `finished`. The page leaves out a fixture whose day is past, so it showed the tie nowhere: neither with the
results nor with the matches to come (`FAILURE_MODES_EXTRA_TIME_DOUBLES.md` says the page listed it among the latter: that was the API's table).

- **A1.** A match awarded with its score is a result: `/api/cup-table` gives it with the results and not with the fixtures, with the score decided.
- **A2.** `/api/cup-index` counts it with the results; the two counts are the lengths of the two tables.
- **A3.** `/api/cups/edition`, which the page reads first, sorts it the same way.
- **A4.** The row says `status: "awarded"`: its score is a decision. The rows of the other results are unchanged, byte for byte.
- **A5.** It carries no forecast, even when the model left one.
- **A6.** An awarded match whose score is not known, a postponed one and a canceled one are no result: they stay where they were.

## B. The Irish league

Since 17 December the source gives the 2027 season in the file of 2026-27, and the reader refuses it (`FAILURE_MODES_FROZEN_CUPS.md`). Splitting the two
seasons would have been the wrong fix: `IRE_1_premier-division` copies a league PitchAPI holds, `l_1eJSA7`, and is missing from
`open_matchday.COVERED`. On 25 December, on the live site:

| | PitchAPI's league | The copy |
|---|---|---|
| Matches | 180, all played, 6 February to 30 October | 108, from 8 May |
| Official table | yes | no |

107 of the copy's 108 matches are in the league, a day apart at most, with the same score. The other one is the promotion play-off, UCD – Drogheda
United (2–1, 7 November), which PitchAPI does not file under the league. The copy knows several clubs under a record of its own ("Drogheda", "Galway",
"St. Patricks"), so the club Elo rated them twice.

- **B1.** The folder is no longer asked for nor refused: PitchAPI holds the league, and brings its 2027 season like Norway's or Finland's.
- **B2.** Nothing is deleted. The play-off is in the copy alone, so the copy is not covered and stays whole (`FAILURE_MODES.md` §45); the reason is traced once.
- **B3.** The Elo no longer reads the copy: no Irish match counts twice.
- **B4.** The site lists one Irish league. The copy is left out while the league holds as many matches, and only then (C3 of
  `FAILURE_MODES_LEAGUES_WITHOUT_TABLE.md`).
- **B5.** The copy's old addresses, by its folder and by its own id (`l_v0000245`), open the league.
- **B6.** The other folders of the source are read as before.

## Seen, not changed

Four more leagues have the same gap, found by comparing the 52 league tables of the source with the other leagues of their country: Iceland (106 of 106
matches in `l_1TTHxD`), Belgium's second division (156 of 210 by name alone, `l_1pQOHK`), Israel (132 of 182, `l_16Sq13`), Turkey's second division (187 of
260, `l_1BFfna`).
They were corrected next: `FAILURE_MODES_FOUR_LEAGUE_COPIES.md`.

## Checked

- **Tests**, written first and seen failing: `backend/api/test/cups.test.mjs` (A1–A6), `backend/tests/test_open_matchday.py` (B1, B2, B3, B6),
  `tests/leagues-without-table.test.mjs` (B4, B5).
- **The Scottish League Cup** rebuilt as production holds it, the tie awarded 3–0, read through the API and the page's own lists: with the former code 94
  results, the tie in the API's fixtures and in neither list of the page; with this one 95 results, the tie 3–0 among them, no fixture left.
- **Ireland** rebuilt: the copy's 108 results, PitchAPI's 180 matches as the live site serves them, then the source's files of 24 December read twice.

| | Before | After |
|---|---|---|
| Folder | refused at each read | not asked for |
| Matches changed | 0 | 0 |
| Matches the club Elo reads | 266, of 16 clubs | 180, of 10 clubs |

- **The site's catalogue** on the live answers of 25 December: 192 competitions listed before, 191 after. The Irish copy is the only one gone.

The play-off UCD – Drogheda United stays in the base, in the copy alone: once the copy is no longer listed, no page shows it.
