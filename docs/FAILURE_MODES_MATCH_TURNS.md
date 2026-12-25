# « Tournants »: what each shot was worth

The first view of a finished match's « Analyses » tab. It follows one side's chance of winning, minute by minute, with the site's live model (`dashboard/shared/inplay.js`, `inplay-v3`), and splits the way from the kick-off to the result between the shots, the dismissals and the clock. The reader can turn a shot around or add a dismissal and see the match again. Code: `dashboard/frontend/src/services/match-turns.js`. Tests: `tests/match-turns.test.mjs`, written before the code, and `tests/e2e/match-turns.e2e.mjs`.

For a shot at a moment when a goal would change the chance of winning by L: the chance is worth L × xG, the strike L × (xGOT − xG), the goalkeeper L × (goal − xGOT). The three add up to L for a goal and to 0 for a miss. xG is Vega's, xGOT Agonetic's, or the provider's without it.

- **MT-1. Two curves for one match.** The probabilities are those the match page already draws: same rates, same model, same minutes. Before the 90th, a gap over the API's rounding is a bug.
- **MT-2. A sum that does not close.** Kick-off + chances + strikes + goalkeepers + dismissals + own goals + clock = the result (100 or 0 %), for either side, scenario included.
- **MT-3. The side of an own goal.** It counts for the opponent, has neither xG nor xGOT, credits no shooter and debits no goalkeeper. It cannot be turned around: the feed says nothing of the chance.
- **MT-4. First-half stoppage.** 45+3 comes before 46 and is read at the 45th minute, as the model's own events are. 90+4 is read at 90 with 4 minutes added.
- **MT-5. Several events in one minute.** The order is the feed's seconds when they are known, else the order of the list. A dismissal comes before the shots of its minute: it is what gives the penalty.
- **MT-6. A framed shot without xGOT.** Its strike is unknown, not worth 0: the strike counts for nothing and the goalkeeper is judged on the xG. A wide shot turned into a goal has no known xGOT either: it must not read « off target » and conceded at once.
- **MT-7. A match the view cannot explain.** It is not offered, rather than shown wrong: a shot without Vega xG, goals that do not make the final score, goals that are not those of the model, another version of the model, or extra time (the model then speaks of the 120th minute, not of a win).
- **MT-8. The closest other result.** The fewest shots whose other outcome changes the result, the likeliest ones first. A goal of the leader or a miss of the other side, never the reverse. A 3–0 needs three. No answer when there are not enough shots.
- **MT-9. « N times likelier ».** It compares the other outcome of those shots with their real one: (1 − xG) ÷ xG for a goal, xG ÷ (1 − xG) for a miss, multiplied. It is not the probability of the score. A shot with an xG of 0 or 1 does not give infinity.
- **MT-10. The scenario leaks.** « What decided it » and the weight of each player describe the real match and do not move with the scenario. Turning a shot around twice gives the real match back.
- **MT-11. A goalkeeper blamed for another.** With two goalkeepers in one side, the shots faced cannot be shared between them: the row names the team.
- **MT-12. The view arrives late.** While the probabilities load, the tab waits; if they never come, the next view opens and nothing loads forever. The page skips that read while the live feed still calls a finished match running: the tab asks for it itself. The view's code loads along with the match's data, not after it.
- **MT-13. A goal worth less than nothing.** For the side that leads by many goals, a goal is worth about 0. A value never has the wrong sign: scoring does not lower one's own chance.
- **MT-14. A view that walks the match again for each value.** It asks the model for hundreds of minutes and scores. One reader (`ctmcReader`) answers them all, from one walk per state of dismissals, and goes with the view.

Limits written on the page: every other shot stays as it was, which a real match would not do.
