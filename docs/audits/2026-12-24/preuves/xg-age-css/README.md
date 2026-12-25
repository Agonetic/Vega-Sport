# One xG per match, the age in « Recruter », lighter styles, 24 December 2026

## xG

300 matches of 2026/2027 in six competitions (the five leagues and the Champions League, 50 each, evenly spread over the season), read from the public API (`three-xg.mjs`, then `three-xg-read.py`):

```
team figure     sides 599 deviance 0.659 bias +0.090
source's shots  sides 599 deviance 0.631 bias +0.054
Vega's shots    sides 599 deviance 0.717 bias +0.183
source's shots  shots 8731 log loss 0.2490
Vega's shots    shots 8731 log loss 0.2786
```

Lower is better. The same matches choose and judge the measure: exploratory, one season.

- Does the source's figure of a shot know its outcome? On 1,139 shots by players who took a single one in the match, the source's two measures give goals 0.277 (player) and 0.295 (shot), and misses 0.078 and 0.069. The two are close: no sign of it.
- Arsenal – Real Madrid: Ødegaard's only shot is worth 0.78 as a shot, 0.16 in his statistics and 0.16 for Vega. The source's two measures do not agree shot by shot; the site shows the team's for totals and says « Somme des tirs » beside it in « Occasions ».

Failure modes: `docs/FAILURE_MODES_MATCH_XG.md`. Tests: `tests/match-xg.test.mjs` (before the code), `tests/e2e/match-xg.e2e.mjs` (four matches, summary, statistics and « Occasions », Chromium 1440 and WebKit 390).

## Age in « Recruter »

On the 50 best players of three positions, 143 sheets answered: the date of birth is known for 138, the value is the one of the value history for all 143. One read per player gives both. No decline with age is applied: none was measured (`docs/calculs/07-limites/02-points-d-attention.md`, 14).

## Styles

187 classes found nowhere in the site's code were taken out of its global styles (`dead-css.cjs`): 163.6 → 155.9 KB compressed, for a budget of 163.84. On 164 page loads (82 addresses at 1440 and 390 px) and 1,343 classes drawn, none was among them.
