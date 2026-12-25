# Shoot-out scores, and extra time without a goal

Measured on 24 December 2026. Rules: `backend/vega/panna/FAILURE_MODES.md` section 25 (PN-190 to PN-198). Tests: `backend/tests/test_panna_shoot_outs_e2e.py`. **Nothing has run in production.** Every count says where it comes from.

## Cause

- **Shoot-out scores.** No source of the matches gives them. The Opta fixture file has no such column, and the first source sends none: the 502 shoot-outs since 2021 found on the site had no score, Argentina-France 2022 and Atlético-Real Madrid 2025 included. The match reads as a draw. The site already shows such a score where it has one, in the calendar and the brackets.
- **Extra time without a goal.** Section 23 deduces extra time from its goals. Without one, nothing recorded it, so the game states stopped near the 90th minute.

## The proof of a shoot-out score

The kicks are stored: `core.shots`, period `penalties`. They count only when they end a shoot-out: one kick a side in each round, and a decision at the last kick, not before.

| Shoot-outs since 2021 | Source files | Public API (what production holds) |
|---|---:|---:|
| Read | 894 | 502 |
| **Proven** | **825** | **450** |
| Not proven | 69 | 52 |

- The API and the files give the same score in the 441 matches that both prove.
- The other 9 are proven in the base only, where the kicks are named: a penalty of play just before the shoot-out no longer joins it.
- The 52 refused on the site hold only the kicks scored. Their count is often right, but nothing proves it. They stay empty.

**Independent check**, with the archived cups the site serves (`/api/cups/edition`, other sources than Opta), all years: 200 shoot-outs compared. Same winner in 200, same score in 198. The other two:

| Match | Archive | Kicks |
|---|---|---|
| Deportes Tolima-Deportivo Táchira, 27 February 2026 | 3-0 | 3-1, over eight kicks; 3-0 would have ended before the eighth |
| ASEC Mimosas-Espérance de Tunis, 6 April 2024 | 1-4 | 2-4 |

**Tried and dropped**: leave out one or two penalties at the head of an unnamed list. Right once, wrong twice.

## The proof of extra time

- **The first kick.** From minute 115 in 268 matches of the site, before 106 in 234, none between. The 24 that the archives give with extra time all start from 115.
- **A row from minute 112 of a cup match level after 90 minutes.** The archives confirm 121 of 122. The last one is Quick Boys-Heerenveen (16 January 2025): the archive stops at 2-2, the goals give 3-2 after extra time.
- **106 is too early**: Korea Republic-Malaysia (25 January 2024) has a goal at 105' and a row at 106' in a group match.

The archives leave out extra time without a goal too: they give Portugal-Slovenia (1 July 2024) as 0-0 and a shoot-out.

## Rehearsal

A disposable base with 7,442 real matches since 2021: every shoot-out of the files, the draws with a row from 98', 1,000 matches whose goals do not give the score, and 2,500 ordinary ones.

| | |
|---|---:|
| Matches changed by the repair | 2,118 |
| Shoot-out scores | 826 |
| Extra times without a goal | 606 |
| Matches with game states, before and after | 6,080 and 7,077 |

Most of the other changes are extra times with goals (section 23), which this base had not yet settled.

- The dry run gives the counts of the repair, and a second run writes nothing.
- Two whole nights of the import change no score.
- Of the extra-time scores that the archives also give, 99 of 99 are equal; in 3 more matches the rule gives none.

## Scorers left under a wrong player

45 matches kept their 90-minute score in production although the rehearsal of section 23 proved the final one. In at least 30 of them, `core.player_match_stats` holds a goal under a player who scored in no event of the match, while the scorers of the file and its events agree in 42 of the 45. Example: Vasas-Paks (3 April 2024). The rule now reads `ops.opta_goal_figures` first (PN-197).

**The rows themselves are not corrected here.** They credit a goal to the wrong player on the site. Their number in the whole base is not known.

## What changes for the readers

- **Models.** A match with a shoot-out also gets its score after 90 minutes. Without it, `ml_shadow.input_fixtures` would leave the match out.
- **Game states.** Matches with a goalless extra time count 120 minutes.
- **Halves.** A late row before kicks at 96' is in the second half, no longer unknown.
- **Cup winners.** The brackets and the forecasts that read a shoot-out score now have one. The effect was not measured.

## Backfill, not run

After the deploy, with approval, away from the 22:00 UTC import. First `--dry-run`, then without it:

```
--mode repair-opta-extra-time
--mode repair-shoot-outs
```

The first covers the matches that Opta alone covers, the second the others. The nightly import settles the last 60 days by itself. Afterwards, compare the public API with the archived cups: a dry run uses the same rule, so it cannot show that the rule is wrong.

## Not done

- The shoot-outs whose list holds only the kicks scored. The Transfermarkt match reports of PR 635 can fill them.
- The matches whose extra time has a goal that no source proves.
