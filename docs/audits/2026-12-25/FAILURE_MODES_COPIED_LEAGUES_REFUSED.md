# Failure modes: the copied leagues that open-matchday's reads refuse

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_leagues_without_table.py`, class `Refused` (the numbers in the names).

On 25 December the matches of Bulgaria, Ukraine, Hungary and North Macedonia had not gone to their league: `open_matchday.save` refused the four files before
`opta_leagues.settle`, and the log said `outcome=ok`. It was not new: Ukraine had been refused at every read since 21 November, the three others since Opta's
import first linked the copies' matches (29 November).

Opta's import writes four things on a match of a copy that it links: its own key, `source = 'opta'`, the result, and the day when the match was moved. The key
the file gave the match keeps the former day. The files' reads still took these matches for theirs:

| League | Linked | Refused with | Because |
|---|---|---|---|
| Hungary | 196 of 197 | `SHARED_MATCH` | the read writes a match another source holds |
| North Macedonia | 85 of 90 | `SNAPSHOT_DROPS_RESULT` | seven results Opta moved by a day or more are looked for under their former day |
| Bulgaria | 93 of 161 | `SNAPSHOT_DROPS_RESULT` | the same, and a result Opta alone gives (CSKA 1948 – Lok. Sofia, 5 December); those that left by the window's left edge are refused with it |
| Ukraine | 174 of 205 | `SNAPSHOT_DROPS_RESULT` | the same, and a result the source withdrew: Obolon – Kryvbas, 1–0 on 10 October, played again on 9 December (2–0 in both sources). The league has that second match from Opta |

Control: without Opta's links, today's code accepts every version the source published since 28 November for Bulgaria, Hungary and North Macedonia, and refuses
Ukraine's from 21 November for Obolon – Kryvbas alone.

The tests of 24 December gave the linked matches Opta's key and nothing else, and read the same file twice: they could not see it.

**The rule.** In a folder that copies a league of Opta's, a match Opta holds is Opta's. The files do not write it, do not drop it, do not give it a second time.
Every other match keeps the rules it had, the guard first.

1. A match of the copy that Opta holds and the file repeats: the folder is written, the match is not (its score, its day, its `source`, its statistics), and it
   goes to the league with its id.
2. Opta moved a match, the key keeps the former day, and the file gives the new one: one match, not a lost result, not a second row.
3. A result Opta holds is not in the file, inside the window: kept. The file gives it on another day, as a result or as a fixture: not a second match. The same
   for a result of the copy whose match the league has from Opta under another id (Obolon – Kryvbas).
4. The results of the others that left by the window's left edge stay, even when every result left in the window is Opta's.
5. The guard still refuses a file that drops, inside its window, a result the league has from the copy alone, or gives it as unplayed. Nothing is written and
   nothing moves.
6. A file that has none of the results stored (empty, or another calendar) is refused, even when all of them are Opta's: the fixtures of the copy would go.
   So is a truncated one: inside its window it lacks more than a tenth of the results stored, and more than two. On 25 December the real files lack one of
   87 in Bulgaria and none elsewhere. A result the file still gives as a fixture is not lacking: Opta was first.
7. The same file read again writes nothing and reports nothing.
8. Two clubs meet twice on the same ground (Hungary plays three rounds): each row is its own match. A row with its exact key is never taken for the other.
9. Opta postponed a match and the file gives its new day first: no second fixture in the league.
10. A fixture Opta does not hold still keeps its match when the file moves it.
11. A match another source than Opta holds is refused as before. (A match of Opta's in a folder that copies no league of its own was too, until
    `FAILURE_MODES_FROZEN_CUPS.md`.)
12. A refused folder has its own line in the worker's log, with its code, whether its files could not be read or its content was refused. A folder that is
    written has none. The line names no club and no match.

The copy goes on following the matches the league has from Opta under another id (Ludogorets, Dynamo Kyiv), as since 24 December: its edition is not listed and
`/api/fixtures` does not serve it.

## Measured on production's situation rebuilt locally

The copy is written by the real `save` from the source's version of 28 November (20 November for Ukraine), Opta's import is applied from its public file of
24 December, and the identities are sealed. The rebuilt copies are production's: 161 matches of 161 in Bulgaria, 197 of 197 in Hungary, 90 of 90 in North
Macedonia, 204 of 205 in Ukraine, 179 of 180 in Bosnia. Before the change, the four files are refused with the codes above. After it, one read of the source's
files of 24 December gives:

| League | Matches of the league | Moved, with their id | New | Official table (SportScore, 24 December) |
|---|---|---|---|---|
| Bulgaria | 82 → 180 | 98 | 0 | accepted, 14 clubs |
| Ukraine | 65 → 240 | 175 | 0 | accepted, 16 clubs |
| Hungary | 1 → 198 | 197 | 0 | accepted, 12 clubs |
| North Macedonia | 0 → 180 | 90 | 90 (the spring's fixtures) | accepted, 10 clubs |
| Bosnia | 180 → 180 | 0 | 0 | accepted, 10 clubs |

- No result is lost, no meeting is in a league twice, and a second read writes no row. Three versions of the source read one after the other give the same.
- The hidden copies gain 49 rows and lose four fixtures the source moved (Ukraine). Two scores the source corrected change in Bulgaria's copy, not in the league.
- Damaged files are refused on the five leagues with nothing written: empty, without results, results cut to a third.
- A day the source changes on a match Opta holds (nine Hungarian fixtures on 24 December) is followed when Opta gives it.
