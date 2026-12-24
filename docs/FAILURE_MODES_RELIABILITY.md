# What a figure is worth (`services/true-level.js`, `tests/true-level.test.mjs`)

Used by « Fiabilité », in a player's « Analyse » tab. A figure over a few matches mixes what the player is and what happened. The belief is the role's average moved towards the player's own figure, by a weight that grows with his minutes: `minutes / (minutes + needed)`. Averages, spreads between players and match-to-match noise come from the five leagues of 2025/2026, 2,122 outfield players (`docs/audits/2026-12-24/preuves/fiabilite/README.md`).

- **TL-1. A hot start believed.** After 180 minutes a rate of 1.5 goals per 90 is not a level of 1.5: the belief stays near the role's average.
- **TL-2. A full season doubted for ever.** With many minutes the belief joins the figure, and its range shrinks.
- **TL-3. A certainty that does not exist.** The range is an 80 % one, never empty, and never below zero for a count.
- **TL-4. Finishing sold as a talent.** Goals minus xG say nothing of the next season (correlation 0.02). It is not offered as a measure.
- **TL-5. A success rate read on three attempts.** Passes and duels are weighed by attempts, not by minutes.
- **TL-6. « Better » without a doubt.** The chance that one player is ahead of another is 50 % when nothing is known, and is symmetrical: P(A ahead) + P(B ahead) = 1. For fouls and losses, fewer is ahead.
- **TL-7. A goalkeeper weighed as an outfield player.** No belief is given.
- **TL-8. A match without the statistic.** It counts neither in the figure nor in the minutes behind it.
- **TL-9. Goals to come promised.** The next matches are drawn from the belief and its range, not from the raw figure. Chances of « at least n » go down with n and start at 100 %.
- **TL-10. Two answers for one player.** The comparison holds a player's totals, his page the matches: both give the same belief.
- **TL-11. A gap that will never be settled.** The matches needed to settle a comparison grow without end when the two levels are close: beyond a season the page says so instead of giving a figure.
- **TL-12. A proven player read as a newcomer.** Last season counts for 60 % of its minutes: over 1,031 players it lowers the error by 10 %, and other shares do no better. The figure on show stays this season's alone. A player without a last season, or one whose last season cannot be read, is judged on this one.
