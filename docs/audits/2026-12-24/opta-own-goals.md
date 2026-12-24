# The own goals of Opta matches

Measured on 24 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 22 (PN-140 to PN-149). Tests: `backend/tests/test_panna_own_goals_e2e.py`. Linear: VI-243.

## Cause

`opta_events.parquet` calls every goal `goal`: 713,896 of them, no own goal. It gives each one to the scorer's team. The base expects the side credited, with `is_own_goal` (`132_match_scoring.sql`), which is how the first source fills it.

`normalize_opta_own_goal_teams` turns an own goal over only when the file flags it, which never happens. So `core.match_events` kept the scorer's team, the goals no longer gave the final score, and `_match_states` in `calculator.py` left the match out.

Example: Manchester City 3-3 Chelsea, 12 December 2026 (`m_0chCVz`). The events give 2-4: L. Colwill's own goal at 83' is held with Chelsea.

## Size

Source files only, played matches with a score. **These are not production counts**: a dry run there gives those.

| | Since 1 January 2021 | All seasons |
|---|---:|---:|
| Matches | 107,378 | 225,769 |
| With game states today | 98,048 | 207,342 |
| Without: goals on the wrong side | 7,830 | 15,324 |
| Without: not as many goal events as goals | 1,500 | 3,103 |
| With game states, but wrong: opposite own goals hide each other | 138 | 252 |
| **With game states after this change** | **105,623** | **222,022** |
| **Still without** | **1,755** | **3,747** |

## What proves an own goal

In this order. Each proof must give the final score, or nothing changes in the match.

| Proof | Matches since 2021 | Own goals | Checked against a stronger proof |
|---|---:|---:|---|
| An own-goal shot of the same team, player and minute | 6,173 | 6,427 | - |
| The player's own goals in his statistics, when all his goals of the match are | 1,431 | 1,492 | 9,536 matches, all the same goals |
| The final score: a side that ended on nil scored none of the goals its players are given | 125 | 131 | 4,633 matches, all the same goals |
| Total | 7,729 | 8,050 | |

The checks cover all seasons. The player figures were not in the request. They settle most matches that have no shots.

**Correction, 24 December 2026, evening.** This page said that these figures were already stored. Three in four were not: the import leaves out the row of a player without minutes or touches (PN-39). In production they proved 353 matches instead of 1,431, and 810 matches stayed unproven instead of 255. `ops.opta_goal_figures` now keeps them (PN-158).

**Rejected: the half-time score.** It can choose between two readings of a final score. It was wrong in 4 matches of 1,743, all without shots, and would have settled only 45 more matches since 2021.

Two other cases stay as they are: the score of an awarded match, which is a decision, and that of a match in play.

## The 1,755 matches still without game states

- **255** have an own goal that nothing names. 250 of them have no shots. Kazakhstan, the Slovak and Slovenian cups and Morocco lead.
- **1,500** do not have as many goal events as goals, which is another fault. In 1,310 of them the goals agree with the score once those after 90' are left out: the file gives the score after 90 minutes and the events of extra time. The others have goals missing (50) or too many (140).

## What changes

- Every writer of Opta events credits the proven own goals: the nightly import, `repair-opta-events`, the replays, the separation of two players and the merge of two matches.
- The import reads events, then shots, then player statistics. A new match is credited as soon as one of them proves the goal, and its two teams are queued. The next nights read the file again and credit from what is stored, in the same write.
- The halves are deduced after the sides (PN-145). Without a raw file, some goals had the wrong half because the sides were wrong.
- `/api/matches/{id}/events` serves an own goal with its scorer's team, flagged. The match page turns it over itself: served as stored, it would be turned over twice and the running score would disappear. The page shows the same thing as before.

These readers also gain the matches, without a change of their own: own goals and penalties per match (`agg.match_scoring`, so the clubs' finishing, conversion and goalkeeper figures), the in-play fit, and the state of play at the first substitution. **Their figures will move.** How much is not measured.

## Rehearsal on real matches

A disposable PostgreSQL 18 base: the 9,502 matches since 2021 that have something to look at, and 6,000 ordinary ones, imported by the importer without the credit.

| | |
|---|---|
| Dry run, then repair | the same counts: 7,729 matches, 8,050 own goals, as measured on the files |
| Rows changed | 8,332 of 245,476, none lost or added |
| Credited matches whose goals do not give the score | 0 |
| Game states | 6,172 matches before, 13,747 after |
| Second run | writes nothing |
| Whole reload of events and shots by the importer | same goals, sides, flags and halves; in 4 matches a goal and another event of the same minute change places, because the base holds no second |

## Production, 24 December 2026

Deployed at 18:16 UTC (`1b924006`), snapshot at 18:27, repair at 18:40, with the user's approval.

| | Matches |
|---|---:|
| Read | 99,074 |
| Corrected, 6,836 own goals | 6,579 |
| by the shots, the figures, the score | 5,757, 353, 469 |
| Left unproven | 810 |

The repair gave the counts of its dry run in 2 minutes. A second dry run found 0. The 98 matches listed in VI-243 are right on the public API.

## Backfill proposal (as written before the run)

The nightly import corrects the last 60 days by itself. Older matches need one run, after the deploy:

```text
--mode repair-opta-own-goals --dry-run
```

then the same command without `--dry-run`, on the `vega-v2-panna-sync` task. It reads no file, only the database.

- It holds the sync's lock. Start it away from 22:00 UTC: a sync that finds the lock taken does nothing that night.
- It commits by chunks of 500 matches, can be stopped and started again, and touches Opta's own events only, never an attested archive match.
- Local time on 15,502 matches: 1.3 s for the dry run, 2.1 s for the repair. **Production is not measured.** The recalculation that follows is the long part: the repair of the halves queued 10,430 matches and took 68 minutes.
- It has no undo command. Take a snapshot first. The former state can also be rebuilt: the scorer's team is the other side of each flagged goal.

Order: merge, deploy the API and the worker together, snapshot, dry run, compare with this page, repair, second dry run (0 left), then check `m_0chCVz` on the site.

## Not verified

- The change in the club indicators and in the in-play model.
