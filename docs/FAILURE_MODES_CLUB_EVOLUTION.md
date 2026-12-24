# « Évolution »: has this club really changed, or is it chance?

The second view of a club's « Analyse » tab. It rates each league match, looks for the sharpest split of the season, and says how often chance alone gives one as sharp. Then it shows where the gap comes from, who played, what moved in the play, what became of such changes in past seasons, and what the season would be if this one lasted. Code: `dashboard/frontend/src/services/club-evolution.js`, `outlook` in `services/analysis-models.js`. Tests: `tests/club-evolution.test.mjs`, written before the code, and `tests/e2e/club-evolution.e2e.mjs`.

**A match's level** is its xG difference, corrected for the ground and for the opponent. The strength of every club of the league and the home advantage come from one ridge regression on the league's matches (penalty 3). 0 is an average club of the league.

**Chance**: the matches are shuffled 4,000 times. Each time the sharpest split is kept, with at least 4 matches on each side. The figure is the share of shuffles that do as well as the split on screen, so choosing the split after looking at the results is paid for.

- **EV-1. A sum that does not close.** Before + open play + set pieces + penalties + opponents and ground = after.
- **EV-2. An easy fixture list read as progress.** The same xG against a stronger opponent is a higher level.
- **EV-3. Chance called a change.** On series without any change, about one in twenty falls under 5 %, not more.
- **EV-4. A real change missed.** A large lasting change is found, at its date, within one match.
- **EV-5. A split on two matches.** Fewer than 4 matches on a side cannot be asked for: the split stays inside. Under 10 matches with xG the view says so and shows nothing.
- **EV-6. Another figure at each visit.** The shuffles start from a fixed seed: same matches, same figures.
- **EV-7. A coach written two ways, or suspended.** « Kovac » and « Kovač » are one coach. A coach who comes back after a stand-in is not a new coach.
- **EV-8. A coach judged too soon, or praised for a rebound that was due.** The reminder that part of a rebound comes by itself is shown at a coach's arrival, and only when the level rose. With fewer than 4 matches the split at the arrival is offered, but cannot be used.
- **EV-9. A match without xG.** It is left out, never read as 0–0. A league read alone, without its other clubs, corrects nothing: the view is not computed.
- **EV-10. A measure the feed does not give.** Missing in more than a quarter of the matches, it is left out. Missing now and then, those matches count for nothing.
- **EV-11. One measure out of many, by luck.** A measure is called clear only past the gap the largest of all reaches by chance one time in twenty.
- **EV-12. Minutes that do not add up.** A match without the player counts as 0 minutes. Matches of other competitions are not counted. A share stays between 0 and 100 %.
- **EV-13. Two title odds on one site.** With nothing of the change kept, the places and points are the published ones, exactly.
- **EV-14. A better level that lowers the odds.** Every scenario replays the same draws: more level never means fewer points.
- **EV-15. A finished season.** Nothing is left to play: the scenario and its figure are not shown.
- **EV-16. The former club's split.** Opening another club starts from its own sharpest split.
- **EV-17. A past average read as a promise.** The share of a change that lasts comes from a study of five leagues, 2023 to 2026 (`docs/audits/2026-12-24/preuves/evolution/README.md`). The page names it, and says that it ignores injured players coming back.
- **EV-18. The other leagues load for nobody.** The map opens on the club's league. The five leagues are read on request only.
- **EV-19. « No proof » read as « nothing changed ».** Few matches hide a real change. Above 5 % the page gives the gap this club would need at this split to rule chance out, from its own matches. It is not a rule for every season: a full season needs less than half of one.
