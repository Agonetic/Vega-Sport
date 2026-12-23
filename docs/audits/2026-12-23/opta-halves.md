# The half of Opta events and shots

Measured on 23 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 21 (PN-123 to PN-133). Tests: `backend/tests/test_panna_halves_e2e.py`.

## Cause

`opta_events.parquet` and `opta_shot_events.parquet` give a minute and a second. They have no period and no added time. `infer_opta_shot_period` filled the gap from the minute: up to 45 was the first half, anything later the second.

The first half's clock runs on past 45, and the second half's starts again at 45. A minute from 45 to 60 can belong to either half, so the guess failed both ways:

- a first-half card at 52' was stored in the second half;
- a half-time substitution at 45' was stored in the first half.

The raw files of the same release (`events_<competition>.parquet`) do carry the half, in `period_id`. The sync loaded them into `core.match_actions` and never used them to correct the events and shots.

Example: Brentford–Liverpool, 17 October 2026 (`m_0flqse`). The public API serves the red card at 52' in the second half; the raw file has it in the first. The API serves 12 first-half and 19 second-half shots; the raw file has 13 and 18, because two first-half shots (48' and 52') were stored in the second half and one second-half shot (45') in the first.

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

- From 45 to 60 the minute no longer decides. Without a raw file the half stays `NULL`.
- A goal still unknown takes the half that the official half-time score leaves possible: at 1-0 with one goal before 45', the goals from 45' to 60' are in the second half. The rule speaks only when the goals add up to the final score, and only for goals.
- When a raw file loads, the same sync gives its matches the raw half, in both directions, and puts the events in order.
- The daily reload of the last 60 days keeps halves already settled.
- PitchAPI families and attested archive matches are never touched.

Checked against the raw files with the branch's code: 69,090 events with an exact raw action in the Premier League, Champions League, Euro qualifiers and FA Cup. No half was wrong in the first three, and 5 Premier League events stayed unknown. The FA Cup had one difference, an event at 121' tested without the extra-time flag that the database supplies.

The rule of the official score, run through the branch's code on the same files:

| Goals from 45' to 60' | |
|---|---:|
| With no raw file | 16,750, in 13,016 matches |
| Half given by the official score | 13,928 (83%) |
| Still unknown | 2,822 |
| Control: goals whose half the raw file gives | 42,264 |
| Control: right, wrong, no answer | 36,404, 1, 5,859 |

## Dry run in production

Run on 23 December 2026 at 18:18 UTC, on the version deployed that day, **before the rule of the official score**. It took 4 min 36 s and wrote nothing.

| | Production |
|---|---:|
| Matches with raw actions read | 116,710 |
| Matches with stored raw actions that no file contained, left alone | 513 |
| Matches to change | 77,505 |
| Events to change | 146,368, of which 69,037 to unknown |
| Shots to change | 64,650, of which 325 to unknown |
| Matches to calculate again | 18,759 |
| Matches with a shoot-out | 844 |

The first version of this page gave about 6,200 matches to calculate again. It had left out the matches where a goal becomes unknown or only changes place in the list. On the source files, the rule of the official score takes that number from 20,208 to 15,369, about a quarter less. **A new dry run must give the production figures of this version.**

## Backfill proposal (not run)

The deployed fix corrects a stored match only when its raw file is loaded again. Older matches need one run of:

```text
--mode repair-opta-halves --scratch /tmp/panna-scratch --dry-run
```

then the same command without `--dry-run`. The repair creates the folder; the version deployed on 23 December does not, and needs `--scratch /tmp`. It runs on the existing `vega-v2-panna-sync` task (`docs/IDENTITY_CLI.md` section 5), after this change is deployed.

| | |
|---|---|
| Reads | 116 raw files, 7.04 GB in total, one at a time (largest 316 MB), 7 columns. `core.match_actions` is only probed by index |
| Rows changed | about 146,000 events and 65,000 shots |
| Shoot-out kicks relabelled | about 8,500, in 844 matches |
| Match revisions bumped | about 77,500, which refreshes their cached pages |
| Teams queued for calculation | those of about 14,000 matches: the 18,759 of the dry run, less a quarter |
| Compute | one 1 vCPU, 4 GB task. The dry run took 4 min 36 s. **The duration of the writes is not measured** |

Safety:

- It holds the sync's lock, so it cannot overlap the nightly sync. Start it well away from 22:00 UTC, because a sync that finds the lock taken does nothing that night.
- It commits by chunks of 500 matches. It can be stopped and started again, and a second run writes nothing.
- It reports `raw_not_read`: matches with stored raw actions that no file contained. It leaves them alone.
- It has no automatic undo. Take a database snapshot first; the old halves can also be rebuilt from the minute.

Order: deploy, snapshot, dry run, compare its counts with this page, write, then check `m_0flqse` and one shoot-out match on the public API.

## Not verified

- The production effect of the rule of the official score: only a new dry run counts it.
- A shot from 45' to 60' with no raw file keeps an unknown half, even when it is the goal the rule settles (325 shots in production).
- The repair has written only to test databases. In production it has run only as a dry run.
- Extra time without a raw file still follows the old rule (after 90' when the match has an extra-time score).
