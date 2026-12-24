# The score of Opta matches that went to extra time

Measured on 24 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 23 (PN-150 to PN-158). Tests: `backend/tests/test_panna_extra_time_e2e.py`. Found while crediting own goals (`opta-own-goals.md`).

## Correction, 24 December 2026, evening

**The first version of the rule wrote wrong scores in production.** It ran at 18:43 UTC on 1,093 matches, with the user's approval. Up to 8 of them got a wrong final score: 5 with the wrong winner, 2 with a winner where the match was level. Six were confirmed on the site, among them Paços de Ferreira-Sporting (18 October 2025, 3-2 instead of 2-3).

- **Cause.** The 90-minute score checks the sides of the goals before 90' and of none after it. An own goal in extra time was counted for the scorer's side when nothing said that it was one. All these matches are without shots, and the base did not hold the player figure that names the own goal (PN-158).
- **Why the checks missed it.** The measures and the first rehearsal used the figures of the file, not those of the base. Both control dry runs apply the same rule, so they found 0.
- **Found by** comparing the public API with the source files after the run.

The rule now asks for the side of every goal of extra time (PN-157), and the import keeps the figures it left out. The numbers below are those of this version.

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
| **Score after extra time proven** | **1,081** | not measured |
| Left with the file's score | 369 | not measured |

With the own goals, matches with game states since 2021 go from 98,048 to about 106,700. **About 675 stay without**: 255 have an own goal that nothing names, the others do not have as many goals as their score.

## The proof

All of these, or the match keeps the file's score:

1. its first goals give the file's score exactly, side by side, own goals turned over;
2. every other goal comes after 90', or in extra time by the raw file;
3. the match did go to extra time: a late enough event or shot, by the rule of PN-135, or the raw file;
4. a match with a shoot-out, level after 90 minutes, is level when the shoot-out starts;
5. the players' figures do not give a side more goals than that;
6. the side of every goal of extra time is proven: an own goal named by a shot or a figure, or an ordinary one, by a goal shot with an xG or by its player's figures.

Two checks on the 1,081 scores:

| Check | Agree | Do not |
|---|---:|---|
| Goals of each side by the players' totals | 1,078 | 2 have fewer goals, 1 has no figure. None has more |
| Goals of each side in the raw files | 437 | 14 have goals missing from the raw file; in 7 a player scored on both sides and this check cannot tell his goals apart |

The first check is not fully independent: rule 6 uses the same figures.

## The 369 matches left

- 257 would have a score by rules 1 to 5 alone, but nothing tells the side of one of their goals of extra time. Most have no shot and no figure at all. They keep the score after 90 minutes.
- 112 do not go that far: no sure extra time, a goal counted twice or without a minute, or goals that do not add up.

## What changes

- The import deduces the three scores after it reads the events, the shots, then the player figures, and judges them again each time. It then settles the own goals, the halves and the order of the events with the right score.
- The next night's fixture file no longer puts the 90-minute score back. If the file corrects that score, or a goal disappears, the scores are deduced again or go back to the file's.
- Without a raw file, late events placed in the second half before extra time was known are placed again.

Nothing changes in the API or the site: they already read these columns.

**What will move**: results, club form, goals for and against, and the ratings of the clubs concerned, which now see a win where they saw a draw. This is what already happens for matches the first source covers. **What will not**: forecasts and the in-play fit, which read the 90-minute score. The size of the change in the ratings is not measured.

About 45 of these matches are play-offs filed in a domestic league. Where Vega computes the table itself and the match has no round, it was already counted there, as a draw; it is now counted as a win.

## Rehearsal from the state of production

A disposable PostgreSQL 18 base with 11,830 real matches, whose statistics hold only the rows that production keeps, and the first version of the repair already run.

| | |
|---|---|
| Wrong scores reproduced | 8, all corrected |
| Scores sent back to 90 minutes, newly proven | 257, 19 |
| More own goals credited | 651 matches |
| Dry runs, then repairs | the same counts |
| Second run | writes nothing |
| Two whole nights of the import | no score changes; 10 events of one minute change places the first night |

## Backfill proposal (not run)

After the deploy, on the `vega-v2-panna-sync` task, away from 22:00 UTC, each with `--dry-run` first:

```text
--mode load-opta-goal-figures --scratch /tmp/panna-scratch
--mode repair-opta-own-goals
--mode repair-opta-extra-time
```

The first reads the statistics file (350 MB) and writes `ops.opta_goal_figures` only. The repair judges the deduced scores again, so it corrects those of the first run. Then compare the public API with the source files **before** deleting the snapshot of 24 December.

## Not done, not verified

- The production counts of this version, and the change in the ratings.
- A match that the first source also covers is not judged again once its score is deduced (PN-154).
- Extra time without a goal is not recorded: the score is right, but the game states stop near the 90th minute.
- The score of a shoot-out is not deduced. A match decided there still reads as a draw when the first source does not cover it.
