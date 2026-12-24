# The score of Opta matches that went to extra time

Measured on 24 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 23 (PN-150 to PN-156). Tests: `backend/tests/test_panna_extra_time_e2e.py`. Found while crediting own goals (`opta-own-goals.md`).

## Cause

`opta_fixtures.parquet` gives the score after 90 minutes. The base has three pairs of columns: `home_score` for the final score, `home_score_90` and `home_score_et`. `reconcile_matches` wrote Opta's score as the final one, unless the first source also covers the match and gives the real final score (PN-67).

For the other matches:

- a cup match won in extra time was stored, and shown, as a draw;
- its goals outnumbered its score, so it had no game states.

## Size

Source files only, played matches with a score. **These are not production counts.**

| | Since 1 January 2021 | All seasons |
|---|---:|---:|
| Matches | 107,378 | 225,769 |
| More goal events than the score | 1,450 | 2,999 |
| **Score after extra time proven** | **1,338** | about 2,680 |
| of which the file has a draw and the match a winner | 1,047 | about 2,130 |
| Left as they are | 112 | about 320 |

With the own goals of pull request 624, matches with game states since 2021 go from 105,623 to 106,960. **418 stay without**: 255 have an own goal that nothing names, 163 do not have as many goals as their score.

## The proof

All of these, or the match keeps the file's score:

1. its first goals give the file's score exactly, side by side, own goals turned over;
2. every other goal comes after 90', or in extra time by the raw file;
3. the match did go to extra time: a late enough event or shot, by the rule of PN-135, or the raw file;
4. a match with a shoot-out, level after 90 minutes, is level when the shoot-out starts;
5. the players' figures do not give a side more goals than that.

Two independent checks, all seasons:

| Check | Agree | Do not |
|---|---:|---|
| Period of each goal in the raw files of 56 cups, internationals and leagues with play-offs | 642 | 24, all since 2021. 17 have goals missing from the raw file. In 7 a player scored on both sides and the check turned both his goals over; the score is right. None contradicts it |
| Goals of each side by the players' figures | 2,071 | 73 have fewer goals than the score on one side or both: figures are often missing. The 3 matches with more are refused by rule 5 |

## The 112 matches left

By the measure on the files, which settles one match more than the base's code:

- 31 may have gone to extra time, but their last event is too early to be sure;
- 50 show no extra time: 27 have a goal without a minute, 17 a goal counted twice;
- 30 did go to extra time, but their goals do not add up.

## What changes

- The import deduces the three scores after it reads the events, the shots, then the player figures, and judges them again each time. It then settles the own goals, the halves and the order of the events with the right score.
- The next night's fixture file no longer puts the 90-minute score back. If the file corrects that score, or a goal disappears, the scores are deduced again or go back to the file's.
- Without a raw file, late events placed in the second half before extra time was known are placed again.

Nothing changes in the API or the site: they already read these columns.

**What will move**: results, club form, goals for and against, and the ratings of the clubs concerned, which now see a win where they saw a draw. This is what already happens for matches the first source covers. **What will not**: forecasts and the in-play fit, which read the 90-minute score. The size of the change in the ratings is not measured.

About 45 of these matches are play-offs filed in a domestic league. Where Vega computes the table itself and the match has no round, it was already counted there, as a draw; it is now counted as a win.

## Rehearsal on real matches

A disposable PostgreSQL 18 base: the 1,450 matches since 2021 with more goals than their score and 4,000 ordinary ones, imported by the importer as it was.

| | |
|---|---|
| Dry run, then repair | the same counts: 1,338 matches, 2,184 goals of extra time |
| Game states | 3,994 matches before, 5,331 after |
| Second run | writes nothing |
| Two whole nights of the import after the repair, fixtures included | no score changes |
| Deduced matches whose stored goals do not give the score | 1: Croatia-Brazil, 9 December 2022, whose 1-1 is right. Its shoot-out kicks are filed as goals, so it has no game states |

## Backfill proposal (not run)

The nightly import corrects the last 60 days by itself. Older matches need one run after the deploy, best after `repair-opta-own-goals`:

```text
--mode repair-opta-extra-time --dry-run
```

then the same command without `--dry-run`, on the `vega-v2-panna-sync` task. It reads the database only, holds the sync's lock (start it away from 22:00 UTC), commits by chunks of 500 matches and can be run again. Locally: 0.8 s for the dry run and 1.3 s for the repair, on 5,450 matches. **Production is not measured.**

It has no undo command: take a snapshot first. The file's score stays in `home_score_90`.

## Not done, not verified

- The production counts and duration, and the change in the ratings.
- Extra time without a goal is not recorded: the score is right, but the game states stop near the 90th minute.
- The score of a shoot-out is not deduced. A match decided there still reads as a draw when the first source does not cover it.
