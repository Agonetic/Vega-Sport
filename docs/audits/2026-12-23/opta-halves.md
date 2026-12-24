# The half of Opta events and shots

Measured on 23 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 21 (PN-123 to PN-139). Tests: `backend/tests/test_panna_halves_e2e.py`.

## Cause

`opta_events.parquet` and `opta_shot_events.parquet` give a minute and a second. They have no period and no added time. `infer_opta_shot_period` filled the gap from the minute: up to 45 was the first half, anything later the second.

The first half's clock runs on past 45, and the second half's starts again at 45. A minute from 45 to 60 can belong to either half, so the guess failed both ways:

- a first-half card at 52' was stored in the second half;
- a half-time substitution at 45' was stored in the first half.

The raw files of the same release (`events_<competition>.parquet`) do carry the half, in `period_id`. The sync loaded them into `core.match_actions` and never used them to correct the events and shots.

Example: Brentford–Liverpool, 17 October 2026 (`m_0flqse`). The public API served the red card at 52' in the second half; the raw file has it in the first. The API served 12 first-half and 19 second-half shots; the raw file has 13 and 18, because two first-half shots (48' and 52') were stored in the second half and one second-half shot (45') in the first.

## Size

Scope: 107,377 matches with events dated since 1 January 2021, of which 76,695 have a raw file. **These counts compare the source files with the old rule. They are not a count of production rows**: the dry run below gives those.

The two "stored as" rows are a minimum. They match an event to its raw action to the second, and 4,304 events and 369 shots from 45' to 60' had no single match. The fix matches shots by event id and events by player and minute, and settles all but about 1,030 of the 246,824 events in that window.

| | Events | Shots |
|---|---:|---:|
| First half, stored as second | 13,228 | 39,597 |
| Second half, stored as first | 62,692 | 12,201 |
| Half unknowable (minutes 45 to 60, no raw file) | 80,849 | about 6,180 |

- The first row holds 8,192 cards (507 of them sendings-off), 4,448 goals and 588 substitutions.
- The second row holds 59,965 substitutions, 1,559 cards and 1,168 goals.
- 55,159 matches have at least one wrong half. 83,706 have a wrong or unknowable one.
- 5,616 goals are in the wrong half, in 5,442 matches.
- 8,496 shoot-out kicks in 800 matches were never labelled `penalties`, so they counted as shots and expected goals.

By season (1st→2nd means a first-half row stored in the second half):

| Season starting in | Events 1st→2nd | Events 2nd→1st | Events unknown | Shots 1st→2nd | Shots 2nd→1st | Shots unknown |
|---|---:|---:|---:|---:|---:|---:|
| 2020 | 486 | 3,514 | 5,358 | 1,596 | 762 | 120 |
| 2021 | 1,489 | 7,964 | 11,831 | 4,322 | 1,806 | 502 |
| 2022 | 2,010 | 9,488 | 13,250 | 5,699 | 1,888 | 303 |
| 2023 | 2,794 | 10,683 | 11,271 | 7,895 | 2,094 | 2,477 |
| 2024 | 2,538 | 11,067 | 11,959 | 7,333 | 2,042 | 427 |
| 2025 | 2,409 | 11,789 | 13,968 | 7,723 | 2,113 | 728 |
| 2026 | 1,502 | 8,187 | 13,212 | 5,029 | 1,496 | 1,623 |
| Total | 13,228 | 62,692 | 80,849 | 39,597 | 12,201 | 6,180 |

Most affected competitions with a raw file, and the Premier League:

| Competition | Events 1st→2nd | Events 2nd→1st | Shots 1st→2nd | Shots 2nd→1st |
|---|---:|---:|---:|---:|
| Brazilian Serie A | 810 | 2,771 | 2,241 | 410 |
| Argentine Liga Profesional | 572 | 3,164 | 1,555 | 531 |
| MLS | 688 | 2,235 | 2,023 | 474 |
| Liga MX | 584 | 1,851 | 1,688 | 334 |
| Championship | 447 | 1,811 | 1,410 | 488 |
| Premier League | 488 | 1,233 | 1,381 | 362 |
| of which 2026/27 | 32 | 107 | 102 | 25 |

Bulgaria (4,113 events), Ukraine (3,890) and Cyprus (3,688) have no raw file, so their halves become unknown. The breakdown of all 702 competition-seasons is a data file, kept out of the repository (VI-45).

## What reads the half

| Reader | Effect of a wrong half |
|---|---|
| Match page: timeline, shot map and its half filter, summary, phases, momentum | Event or shot shown in the wrong half; wrong half-time score |
| `api.player_half_coverage` (per-half player xG) | xG counted in the wrong half |
| Game states (`calculator.py`, `club-game-states.js`) | Goals in the wrong order; wrong minutes ahead, level and behind |
| In-play model and `api.match_inplay_events` | Goals and red cards replayed in the wrong order |
| Substitution states (migration 218) | Half-time substitutions placed before stoppage-time goals |
| `core.score_protections` (migration 186) | First-half goals disagree with the half-time score |
| Shots, xG, goalkeeper and power totals | Shoot-out kicks counted as shots |

These readers already accept a first-half minute above 45. Two needed a change to accept an unknown half: the game states sorted such a goal after the match, and the shots route could return two groups for one period.

## Fix

- From 45 to 60 the minute no longer decides. Without a raw file the half stays `NULL` unless one of these settles it (PN-132, PN-134):
  - the official score at the break, for goals, both sides together, then side by side;
  - a substitution at exactly 45:00, or at 46:00 in a feed without seconds: it is made at the break;
  - a substitution from 54' or any other event or shot from 58': second half;
  - a goal gives its half to its own shot.
- After 90' the same question comes back with extra time (PN-135). The match's last minute, the kind of competition and the score after 90 minutes say whether extra time was played. Five penalties or more in a row are a shoot-out.
- An unknown half still needs a place in the order: up to 46' with the first half, up to 90' with the second, then with extra time. It is a place, not a claim: it never enters a half's totals.
- When a raw file loads, the same sync gives its matches the raw half, in both directions, and puts the events in order.
- The daily reload of the last 60 days keeps halves already settled.
- PitchAPI families and attested archive matches are never touched.

Checked against the raw files with the branch's code: 69,090 events with an exact raw action in the Premier League, Champions League, Euro qualifiers and FA Cup. No half was wrong in the first three, and 5 Premier League events stayed unknown. The FA Cup had one difference, an event at 121' tested without the extra-time flag that the database supplies.

### The rules without a raw file

Run on 24 December 2026 through the branch's own code on every match since 2021. The control asks the same rules about matches whose raw file gives the answer.

| Minutes 45 to 60 | Settled | Still unknown | Control: right | Control: wrong |
|---|---:|---:|---:|---:|
| Goals | 15,321 | 1,429 | 39,426 | 7 |
| Substitutions | 38,063 | 3,363 | 128,088 | 21 |
| Yellow cards | 3,926 | 17,741 | 10,591 | 10 |
| Sendings-off | 190 | 816 | 518 | 2 |
| Shots | 2,326 | 3,854 | 95,575 | 50 |

| Minutes 91 to 102 | Settled | Still unknown | Control: right | Control: wrong |
|---|---:|---:|---:|---:|
| Goals | 5,208 | 168 | 11,859 | 3 |
| Substitutions | 6,700 | 1,711 | 19,064 | 12 |
| Yellow cards | 10,589 | 1,607 | 32,066 | 25 |
| Sendings-off | 1,008 | 137 | 2,933 | 2 |

- Shoot-out kicks, tested before the code on the same files: 8,466 of 8,496 found, 15 real penalties taken for kicks.
- An independent source, FBref, writes 45+2. On minute-only feeds it confirms 166 of 166 substitutions at 46:00 and 211 of 214 at 45:00.
- **Rejected**: the minutes played of a substituted player. They separate the halves in 7,707 of 7,711 cases where Opta has player statistics. Elsewhere `opta_lineups.parquet` only copies the substitution's clock, and would have "proved" the second half every time.
- What stays unknown has no answer in any file read here. Most are yellow cards.

## Dry runs in production

None of them wrote anything. The first two ran before the rules above and are kept as the starting point. The third ran the version that was then written.

| | 23 December, 18:18 UTC, no rule | 23 December, 20:01 UTC, first version of the score rule | 24 December, 00:32 UTC, this version |
|---|---:|---:|---:|
| Matches examined | 116,710 | 116,710 | 117,223 |
| Matches whose raw actions are stored and in no file | 513, left aside | 513, left aside | 513, included |
| Matches to change | 77,505 | 76,225 | 68,783 |
| Events to change, of which to unknown | 146,368, 69,037 | 135,958, 57,693 | 111,218, 23,472 |
| Shots to change, of which to unknown | 64,650, 325 | 64,650, 325 | 64,528, 248 |
| Matches to calculate again | 18,759 | 14,782 | 10,430 |
| Matches with a shoot-out | 844 | 844 | 844 |

**The first version of the score rule was never written by the repair, and must not be**: it settled goals and left substitutions between the halves, so a change at 58' came before a goal at 47' (PN-127).

## Rehearsal on real matches

24 December 2026. A local base was filled from the release's files by the importer as it was before any correction (`ef671465`), then repaired by this branch. Every stored row was compared with the raw files by a separate script.

| | Leagues and cups | Internationals, Champions League, six leagues |
|---|---:|---:|
| Matches, of which with a raw file | 3,475, 350 | 6,437, 5,238 |
| Shots with a raw action: right, wrong, unknown | 9,667, 0, 0 | 136,458, 0, 0 |
| Events with one raw action at their minute: right, wrong, unknown | 5,511, 0, 0 | 82,520, 0, 0 |
| Pairs of events out of order | 1, fixed since | 0 |
| Matches read from stored actions (their file removed on purpose) | 6 | 131 |
| Rows lost, added or changed besides half and order | 0 | 0 |
| Second run: rows written | 0 | 0 |
| Half changed by the next night's reload | not run | 0 |

The dry run gave the same counts as the run, both times. The second base holds shots, goals, cards and substitutions only: the passes say nothing of the half and did not fit.

## Backfill (run on 24 December 2026)

The deployed fix corrects a stored match only when its raw file is loaded again. Older matches needed one run of:

```text
--mode repair-opta-halves --scratch /tmp/panna-scratch
```

It ran once on the existing `vega-v2-panna-sync` task (`docs/IDENTITY_CLI.md` section 5), revision 100, from 14:36:01 to 14:42:53 UTC, and ended without an error. Its counts equal those of the third dry run on every line.

| | |
|---|---|
| Matches changed | 68,783 |
| Events changed, of which to unknown | 111,218, 23,472 |
| Shots changed, of which to unknown | 64,528, 248 |
| Matches with a shoot-out | 844 |
| Read | 116 raw files, 7.04 GB in total, one at a time (largest 316 MB), 7 columns; `opta_events.parquet`; `core.match_actions` by its key for the 513 matches in no file |
| Compute | one 1 vCPU, 4 GB task: 6 min 52 s with the writes, 4 to 5 min for a dry run |
| Calculation of the 10,430 matches | 68 min, from 14:36 to 15:44 UTC, across a restart of the worker for another deploy at 14:53 |

Checked afterwards:

- A fourth dry run, from 14:43:51 to 14:48:50 UTC, found 0 matches, 0 events and 0 shots to change.
- `m_0flqse` on the public API: the red card at 52' is in the first half, with 13 first-half and 18 second-half shots, as in the raw file.
- `m_16T36B`, Arsenal 3–2 Manchester United: the site gives 2–1 at half-time and Fernandes' goal at 45+3'. It gave 2–0 before the run.
- Five World Cup matches of 2022 and 2026 decided on penalties: the kicks stand apart from the match's shots on the API, and on the site for Argentina–France.
- Worker logs from 14:35 to 15:50 UTC: no error and no database conflict.

The same command can run again with `--dry-run`, or without it: a second run writes nothing where nothing changes.

- It holds the sync's lock, so it cannot overlap the nightly sync. Start it well away from 22:00 UTC, because a sync that finds the lock taken does nothing that night.
- It commits by chunks of 500 matches. It can be stopped and started again.
- It has no automatic undo. The snapshot `vega-football-db-postgres-before-opta-halves-20261223` was taken on 23 December at 20:14 UTC, before that night's sync; the old halves can also be rebuilt from the minute.

## The readers, all of them

A second review read every reader and writer in the server and the site, looking for what this page had missed. It found 13 defects in the server and 27 on the site, all corrected with this version:

- **Server** (PN-127, PN-137 to PN-139): order of unknown halves, goals per quarter-hour, expected points, official half-time score, first change, minutes of each half, team xG with shoot-out kicks, live comparison, in-play fit, live adapter, events appended by two repairs, length of a match decided at once on penalties.
- **Site** (`docs/FAILURE_MODES_SITE_HALVES.md`): running score, half-time line, probability at a goal, momentum, xG so far, shoot-out kicks counted as goals, minutes printed raw.

## Not verified

- The team figures calculated again after the backfill were not compared one by one: only the end of the queue and the absence of errors were checked.
- Without a raw file, extra time is recognised by a late event or shot. 3 of the 685 known matches with extra time have none from 106'.

Outside this work: the event file never flags an own goal. The match page credits it from the shots; `core.match_events` keeps the scorer's team, and such a match has no game states.
