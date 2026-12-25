# The halves that no Opta file gives

Measured on 24 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 24 (PN-170 to PN-184). Tests: `backend/tests/test_panna_match_reports_e2e.py`. Follows `../2026-12-23/opta-halves.md`.

## Cause

Opta's answer says more than the files we read. PannaData's script receives the kind of each goal (ordinary, penalty, own goal) and, by its author's notes, its period, and writes neither (`extract_match_events` in its public `opta_scraper.py`; pull request 218 there). Cards and substitutions come from the same answer; we have not seen one ourselves. Where it also publishes a raw file, we get the half back. For about 30,700 matches since 2021 it publishes none.

After the rules of section 21, 27,061 events of the source files still had no half: 19,389 yellow cards, 5,116 substitutions, 1,599 goals and 957 sendings-off, in 15,739 matches. **This is a count of the files, not of production.**

## Sources looked at

| Source | What it gives | Decision |
|---|---|---|
| Transfermarkt's match report, on the API the worker already reads | Minute and added time apart, own goals, kicks, final score with its ending | **Used** |
| transfermarkt-datasets (CC0), already a source of the base | Writes 45 for 45+3, so it gives the half too | Used as a control; it covers 2,918 of the 23,349 unknown events from 45 to 60 |
| Order of the shots in `opta_shot_events.parquet` | The clock steps back at the break | **Used** for shots |
| 11footy (CC BY-NC 4.0) | Events of the European cups | Rejected: no commercial use |
| Opta's own endpoint | Everything | Not used: it takes a key that is not ours |

## How right it is

Against the halves of the raw files:

| Proof | Right | Wrong |
|---|---:|---:|
| Report, minutes 45 to 57, 75 matches chosen among the hard ones | 211 | 1 |
| Report, minutes 91 to 105, the same matches | 80 | 0 |
| transfermarkt-datasets, cards / goals / substitutions, players linked | 23,602 / 16,379 / 51,439 | 7 / 2 / 45 |
| Order of the shots, 45 to 57 | 77,294 | 2 |

The one wrong answer was a half-time change printed at 45. The rule now says nothing there, nor for a change at 90' in a match with extra time.

## Rehearsal

A disposable PostgreSQL 18 base, filled by the importer from the real files of four leagues in 2024-25 (Bulgaria, Cyprus, Ukraine, Denmark) without any raw file, then this branch's own reader against the real API.

| | |
|---|---|
| Matches found on the provider's side | 937 of 939, play-offs included |
| Reports read before the provider stopped answering | 23 |
| Events of unknown half in those matches, 45 to 57 and 91 to 105 | 35 before, 3 after |
| Compared with a raw half (Denmark) | 32 right, 0 wrong |
| Own goals credited | 2 |
| Dry run, then run; second run; next night's import | same counts; writes nothing; changes nothing |

**The provider stopped answering after some 450 requests in 35 minutes** from the machine that ran these checks, some of them from two scripts at once. The reader asks for one page at a time, 2.5 s apart. It now pauses after five requests without an answer (PN-183).

## After the deploy

Migration 261 runs, and nothing else changes: **no report is asked for until `V2_TM_REPORTS_PER_HOUR` is set** on the worker (`infra/aws/worker.yaml`), a deploy of its own. The sync already gives the shots their half by the order of the file.

It is set to 100 since the change that followed, on 25 December. The reader queues the lists and the reports at its first plan of a day (UTC), so the first ones are asked for after the midnight that follows the deploy. It never asks for more than that number an hour, and the next night's sync applies what it read. `--mode settle-match-reports` applies them at once, with `--dry-run` first.

About 17,000 reports, 500 lists and some club lists. At 100 an hour that is about a week; afterwards, only the matches played since. Why 100: the provider stopped answering after about 450 in 35 minutes, and the pages of the players come from the same reader, so a refusal stops them too. In the night of 24 to 25 December, without a single report asked for, the reader paused four times for want of an answer (00:06, 01:50, 04:15 and 05:18 UTC), then read 100 pages in under five minutes again from 06:19 UTC.

## Not verified

- The production counts, and how many matches the provider has no report for.
- National cups were linked on a sample only: 81 of 174 matches of the Turkish Cup, before the club lists were used.
- Malta after 2024 and the Israeli cup, whose code is unknown: they depend on the lists of their clubs.
- The matches whose goals are missing from the Opta file, or in excess, keep no game states: a report names an own goal, it does not add a goal.
