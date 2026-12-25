# Failure modes: four more leagues read twice

Written before the tests and the code (25 December 2026). Same cause as the Irish league (`FAILURE_MODES_AWARDED_TIE_AND_IRISH_COPY.md`, B): four folders of
open-matchday copy a league PitchAPI holds, and are missing from `open_matchday.COVERED`. The collector reads them each night, under clubs of their own.

On 25 December, on the live API, each match of the copy looked for in the league, the clubs recognised by their results:

| Folder | League | Matches of the copy | In the league, same day | Results, same score | Matches of the league | Clubs under a second record |
|---|---|---|---|---|---|---|
| `ISL_1_besta-deild-karla` | `l_1TTHxD` | 106 | 106 | 106 of 106 | 162 | 5 of 12 |
| `ISR_1_premier-league` | `l_16Sq13` | 182 | 182 | 105 of 105 | 182 | 14 of 14 |
| `BEL_2_challenger-pro-league` | `l_1pQOHK` | 210 | 210 | 105 of 105 | 210 | 8 of 15 |
| `TUR_2_1-lig` | `l_1BFfna` | 260 | 260 | 140 of 140 | 380 | 6 of 20 |

The four leagues have their official table. Iceland and Israel are listed twice on the site; Belgium's and Turkey's second divisions are not, their copy
bearing the league's own name.

There is no fifth one: of the 52 league tables of the source, these four and Ireland share 99 to 100 % of their results (day and score) with a league of
their country. The next one shares 28 %, which is what chance gives.

- **D1.** The four folders are no longer asked for while PitchAPI holds the league in the season; the other folders are read as before.
- **D2.** PitchAPI does not hold the league in a season: its folder is read, as today. The league never disappears.
- **D3.** Nothing is deleted: a copy goes only once every club of it is merged into PitchAPI's (`FAILURE_MODES.md` §45), and 5 to 14 clubs of each are not.
  The reason is traced once.
- **D4.** The club Elo reads no match twice, and rates no second record of a club.
- **D5.** The site lists each league once. Iceland's and Israel's copies are left out while the league holds as many matches, and only then.
- **D6.** The copy's old addresses, by its folder and by its own id, open the league; for Belgium and Turkey too, whose copy was already unlisted.
- **D7.** The copy keeps its matches to come as they are, without a result ever. No page may show them: the calendar, the club pages and the search do not
  read the copies' editions, and D5 and D6 hide the copy's own page.

## Checked

- **Tests**, written first and seen failing: `backend/tests/test_open_matchday.py` (D1 to D4), `tests/leagues-without-table.test.mjs` (D5, D6).
- **D7** on the live API: on the days of the copies' last results and next matches, the calendar holds the leagues' matches and none of the copies'; the
  search finds none of the 33 second records.
- **The four leagues** rebuilt from the live answers, then the source's files of 24 December read twice:

| | Before | After |
|---|---|---|
| Files asked for | 7 | 0 |
| Matches gone, new or changed | 0 | 0 |
| Matches the club Elo reads | 899, of 94 clubs | 561, of 61 clubs |
| Of which the copies' | 338 | 0 |

- **The site's catalogue** on the live answers of 25 December: 191 competitions listed before, 189 after. Iceland's and Israel's copies are the only ones gone.
  The eight old addresses open their league; Belgium's and Turkey's four opened nothing.
