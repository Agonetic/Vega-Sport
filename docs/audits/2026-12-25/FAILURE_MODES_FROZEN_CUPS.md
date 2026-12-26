# Failure modes: the cups that no longer follow open-matchday

Written before the tests and the code (25 December 2026). Tests: `backend/tests/test_frozen_cups.py` (the numbers in the names).

On 25 December the FA Cup stopped at 7 December, without its third round, and the EFL Cup lacked its last quarter-final and the semi-finals. Each stored
copy was compared with every version the source published since 28 November:

| Folder | Last version read | What refuses it |
|---|---|---|
| FA Cup | 4 December | results Opta wrote on its linked matches; from 20 December, 51 results under new club names ("Cambridge Utd" is now "Cambridge United") |
| EFL Cup, Swiss Cup | 16 and 1 December | matches Opta holds (`SHARED_MATCH`) |
| Copa del Rey, KNVB Beker, DFB-Pokal, Coppa Italia, Taça de Portugal | 28 November to 20 December | the same; Opta also writes its own matches in the copy's edition |
| Scottish Cup, Scottish League Cup | 28 November, 2 November | the same, and new club names (24 and 6 results) |
| UEFA Nations League | 15 December | new country names: Türkiye, Republic of Ireland, Czechia… (21 results) |
| Cymru Premier | 10 December | Caernarfon – Haverfordwest: 1–2 on 5 December, played again on the 22nd |
| Northern Premier League | 9 December | one result withdrawn: Cleethorpes – Quorn, 28 November |
| League of Ireland | 28 November | the file now holds the 2027 season under the same code. The refusal is right |

A second fault shows on the site already. For seven cups Opta's competition is the copy's: when its import knows only one of the two clubs, it adds its own
match beside the source's. The page then shows the match twice, and the source
does it too under two spellings: 211 rows too many (74 in Portugal, 55 in the Netherlands, 50 in Spain). Reading the files again
without care would add more.

**The rule.** One match is one row. Before anything else each row of the files is told apart: a match stored, under whatever name or by whatever source, or
a new one. A match Opta holds is Opta's (`FAILURE_MODES_COPIED_LEAGUES_REFUSED.md`).

Two rows are the same match when they are a day apart at most and
- they have the same two clubs, home and away; or
- they have one club in common on the same side, and both are played: a club does not play twice within a day. Between two rows of the source whose other
  names have nothing in common, the score must be the same too: files that contradict themselves are not put right here; or
- the score does not differ and each name holds the other ("ACV", "ACV Assen"; "HFC", "Koninklijke HFC"); or
- both names are alike and the score does not differ, when neither has another candidate and the stored match is not already told by its own key: nothing
  else tells "Bristol City – Cambridge City" from "Bristol Rovers – Cambridge United" on the same day.

A match to be played says less: a calendar moves. Between two rows of the source, one of them not played, a name that differs must be new to the edition:
"Cambridge United", which it never had, and not "Warrington Rylands", which plays in the same league as "Warrington". Between the source and Opta, whose own
matches are in cups alone, one club in common is enough.

A club is the same under its name, its form aside ("Barnet FC"), or as the same club of the base. Two names are alike when they share a word that tells a club, form words ("FC",
"United", "City") set aside.

## A. The rows of the files

1. A club the source renamed is the same club: its results are not lost, not written twice, and no club is created under the new name. Its next matches, whose
   other club is new, take the name the base has.
2. Two different clubs are not one: "Bristol Rovers" and "Bristol City" the same day, "Dundee" and "Dundee United", keep their own matches.
   The source moves a fixture and puts another match of one of its clubs on that day: two matches, and no club takes the name of another. (The first version
   of this rule gave Chester's fixtures to AFC Telford: found by reading every folder with the former code and the new one.)
   Numbers count: "Home 3" is not "Home 4".
3. The files give one match twice under two names ("G.A. Eagles – Oss" and "Go Ahead Eagles – TOP Oss"): one row. The base
   already holds both: the one the files no longer have goes, or the later one, on the terms of 7.
4. A new round is created, once, and the next read writes nothing.

## B. Opta's matches

5. A match Opta holds under a key of the source is neither written nor dropped, and the rest of the folder is written. It takes the file's round and place, as
   in 6: the source renumbers its rounds, and one would be cut in two.
6. A match Opta added itself in the copy's edition: the file's row is that match. It takes from the file its round, its place and the names shown, nothing
   else: not its score, its day, its status, its clubs.
7. The source's own match already stored beside Opta's: it goes when it says nothing more (not played, or the same score), and its address leads to Opta's.
   Something else holds it: it stays and the reason is traced.
8. The two scores differ (the source counts extra time, Opta's 90 minutes): both stay as they are, and it is traced. Nothing chooses between two results but a
   review: `FAILURE_MODES_EXTRA_TIME_DOUBLES.md`.

## C. The results a source withdraws

Nothing changes in the rule of 17 November: a result the source no longer has inside its window, and that Opta does not hold, refuses the folder until someone
has reviewed it. (A first version followed them by itself, two at most. The suites that write this rule refused it, rightly: a machine cannot tell an abandoned
match from an oversight, and the two cases below ask for opposite answers.)

9. A result withdrawn, played again on another day, or to be played again: refused, nothing written.
10. The withdrawal is reviewed (`snapshot.RETRACTIONS`): that match goes, the new one comes, the rest is written, also while the window slides. No other
    result may go.
11. The result is reviewed as real (`open_matchday_reviewed.json`, pinned like the two other files): it stays, the rest is written.
12. An empty file, one without results, a truncated one, one of another season (Ireland) is refused and nothing is written.
13. A result the file gives as unplayed under its own key is refused as before.

The two cases, reviewed with this change:

- **Caernarfon – Haverfordwest, 5 December.** The floodlights failed just after half-time with Haverfordwest leading 2–1. The match was abandoned and put back
  to 22 December ([Nation.Cymru, 16 December 2026](https://nation.cymru/sport/welsh-football-club-offers-to-foot-bill-for-rival-fans-270-mile-round-trip)). The
  source gives 0–0 that day. The 1–2 stored is the score of an abandoned match: it goes.
- **Cleethorpes – Quorn, 28 November.** The source gave 2–3 on 29 November and dropped it on 12 December, without another date. No notice of a void match was
  found, and [Sportytrader](https://www.sportytrader.com/resultat-direct/cleethorpes-town-quorn-8667725/) has 2–3, finished. It stays. The league's own site was
  not read.

## D. Everything else

14. A match another source than Opta holds is refused as before.
15. The leagues of `COPIES_OPTA` give what they gave on 25 December.
16. The page names a cup's rounds from the source's numbers (`numberedCupRounds`), counting their ties back from the last. The source now writes "1" on nearly
    every row of a cup, and another number on a few. On 25 December the site calls "Demi-finales" two December ties of the Copa del Rey and "Finale" one of
    the DFB-Pokal's second round; with the files read again it would do the same for the FA Cup's third round. A number names a round only when every match
    that is not in it or after it is played, and earlier: otherwise no name, and no bracket, rather than a wrong one. Tests: `tests/cup-rounds.test.mjs`.

## E. What our own calculations write about every match (26 December)

The first read online, at 02:05 on 26 December, refused no folder, wrote the new rounds and the reviewed scores, and took out none of the 219 matches: the 218
shown twice (this change's 196 and the 22 of `FAILURE_MODES_EXTRA_TIME_DOUBLES.md`) and Caernarfon – Haverfordwest. A match goes when nothing else names it, and our calculations name every match:

| What | Which matches | Once the match is gone |
|---|---|---|
| the clubs' strengths (`agg.team_elo`) | played, but for the DFB-Pokal's | worked out again the same night (`worker.elo_due`) |
| the mark that a match's players' figures are prepared (`agg.dated_player_state`) | played, all of them since #693 (25 December, after the measures below) | goes with it (foreign key) |
| the calendar as it was known (`ml_shadow.fixture_schedule_revisions`) | to be played | stays: an append-only log for the private forecasts |

The base rebuilt for the measures below had none of the three: nothing had run on it but the reads.

17. A match withdrawn, or shown twice, goes whatever a night of our calculations wrote about it. The tests run these calculations, not rows made up for them.
18. What another authority says of it still holds it (7): odds, events, statistics, a kick-off time, a line-up forecast, another source's key.

Measured on the base rebuilt as below, these calculations run before the read, the source's files of 24 December:

| Folder | Before | Read without this rule, and online on 26 December | With it | Gone |
|---|---|---|---|---|
| Copa del Rey | 176 | 178 | 128 | 50 |
| KNVB Beker | 165 | 165 | 104 | 61 |
| DFB-Pokal | 66 | 66 | 60 | 6 |
| Coppa Italia | 43 | 43 | 37 | 6 |
| Taça de Portugal | 213 | 214 | 139 | 75 |
| Scottish Cup | 133 | 134 | 121 | 13 |
| Scottish League Cup | 98 | 102 | 95 | 7 |
| Cymru Premier | 240 | 241 | 240 | 1 |

219 gone, no match shown twice any more, and a second read writes nothing. Not read: production's own reasons (`ops.parse_failures`).

## Measured on production's situation rebuilt locally

`save` writes the version each copy was read from last, then what production serves on 25 December is laid over it: Opta's results, days and keys, its own
matches, the clubs' identities. The rebuilt tables are production's, row for row, for the fifteen folders. One read of the source's files of 24
December then gives:

| Folder | Matches | New | Shown twice, gone | Left twice |
|---|---|---|---|---|
| FA Cup | 242 → 274 | 32 (third round) | 0 | 0 |
| EFL Cup | 88 → 92 | 4 (semi-finals) | 0 | 0 |
| Swiss Cup | 56 → 60 | 4 (quarter-finals) | 0 | 0 |
| Copa del Rey | 176 → 128 | 2 | 50 | 0 |
| KNVB Beker | 165 → 114 | 0 | 51 | 4 |
| DFB-Pokal | 66 → 60 | 0 | 6 | 0 |
| Coppa Italia | 43 → 37 | 0 | 6 | 0 |
| Taça de Portugal | 213 → 148 | 1 | 66 | 8 |
| Scottish Cup | 133 → 124 | 1 | 10 | 3 |
| Scottish League Cup | 98 → 95 | 4 | 7 | 0 |
| UEFA Nations League | 138 → 180 | 42 | 0 | 0 |
| Northern Premier League | 340 → 363 | 23 | 0 | 0 |
| Cymru Premier | 240 → 240 | 1 | 0 (and the abandoned match) | 0 |
| ÖFB-Cup | 60 → 60 | 0 | 0 | 0 |
| League of Ireland | refused, rightly | | | |

- Every one of the 1,744 results of the fourteen folders read is still there, under the same day, the same score and the same clubs. The one exception is the abandoned Welsh match.
- A second read writes no row in any of them.
- The 15 matches left twice are ties settled in extra time: Opta gives the score after 90 minutes, the source the final one (8).
- Control: the 68 folders the collector reads, their versions since 26 November read one after the other by the former code and by this one. 61 are identical in
  every row, place and code. The 7 others are cups of the table above.
