# One xG per match (`services/match-summary.js`, `tests/match-xg.test.mjs`)

Seen on 24 December 2026 on Arsenal – Real Madrid (2–4): 1.21 – 1.96 in the statistics, 1.38 – 2.36 « xG Vega » in the summary, 2.11 – 2.75 when the source's shots are added up.

The source publishes two measures, apart: one for teams and players, one for each shot. Vega has a third, for each shot. On 300 matches of 2026/2027 in six competitions, the source's shots foretell goals better than Vega's (log loss 0.249 against 0.279 on 8,731 shots), and better for each side's goals too (Poisson deviance 0.631, against 0.659 for the team figure and 0.717 for Vega's). See `docs/audits/2026-12-24/preuves/xg-age-css/README.md`.

The site keeps the source's: the team figure for a match's total, as in the calendar, the standings and the players' pages, and the source's own figure for each shot.

- **XG-1. Two totals for one match.** Every total of a whole match on its page is the team figure. The sum of the shots stands beside it, under its own name, only where a list or a curve adds the shots up and the two differ by more than 0.02.
- **XG-2. Two measures in one sum.** One shot without the source's figure, and the whole match is read on Vega's. The two are never spliced.
- **XG-3. The wrong name.** « xG » is the source's. « xG Vega » is written only where Vega's stands in for it.
- **XG-4. No team figure, or one flagged unreliable.** The total is then the sum of the shots.
- **XG-5. A team figure for a part of the match.** It covers the whole match: a half, a window or a filter adds its own shots.
- **XG-6. A headline that contradicts its table.** « Fewer shots, better chances » compares the totals the table shows.
- **XG-7. An own goal.** It has no xG and does not make a match incomplete.
- **XG-8. A view that waits for the wrong name.** Seen while this was written: « Occasions » asked for the match's statistics only where Vega's figures covered the shots, and would have gone from the page. It opens by its address, whichever measure reads the shots (`tests/e2e/match-xg.e2e.mjs`).
