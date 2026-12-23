# The half of an event on the site

The first half's clock runs on past 45 and the second half's starts again at 45. A minute from 45 to 60 therefore does not say which half an event belongs to. The API gives it in `period`: `FirstHalf` or `first_half`, `SecondHalf` or `second_half`, and so on, or null when no source says. The worker's rules are PN-123 to PN-131 in `backend/vega/panna/FAILURE_MODES.md`. Code: `dashboard/frontend/src/services/match-clock.js`. Tests: `tests/site-halves.test.mjs`, written before the code.

- **SH-1. Order.** A first-half card at 52' was listed after a second-half goal at 46', and the running score followed. Every list of a match goes by half, then minute, then added time: cards, goals on the momentum chart, shots, scorers, substitutes, a player's moments.
- **SH-2. Unknown half.** From 45 to 60 without a period, the event stands between the two halves. Below 45 the minute proves the first half, above 60 the second. A match with no period at all keeps the order of its minutes.
- **SH-3. Added time without a period.** 45+3 is the first half.
- **SH-4. Half-time score.** The home page counted the goals up to 45': it missed a first-half goal at 52' and took in a second-half goal at 45'. The score counts the goals of the first half. It is not shown when the half of any goal is unknown.
- **SH-5. An API without `period`.** The home API used to drop the field. A site deployed before it must not show a wrong half-time score: goals below 45 or above 60 still give one, a goal from 45 to 60 hides it.
- **SH-6. Extra time.** 95' of the second half comes before 91' of extra time.
- **SH-7. A club's halves.** `gameStates` gave a goal without a period to the first half up to 45 and to the second after. From 45 to 60 its half is unknown: the match leaves the counts by half, and the goal stands before the later goals of the second half, not after them.
- **SH-8. The home API.** `compactHomePresentation` keeps `period` on each shot, null included.
- **SH-9. The xG curve.** Its axis is the minute, so its line follows the minutes and never goes back. Only the list of scorers follows the match.
- **SH-10. The minute as readers write it.** 48' of the first half and 48' of the second read the same. Past the end of its half, a minute is written 45+3, 90+4 or 120+2. The added time a source gives apart (45 and 3) is kept, and a clock that already includes it (48 and 3) does not count it twice.
- **SH-11. Nothing is guessed.** From 45 to 60 without a period, and past 90 without one (stoppage or extra time), the minute stays as it came: 52, 95. Extra time runs to 120: 107 stays 107. A kick of the shoot-out has no added time. An event without a minute has no label, never "null" or "NaN".
- **SH-12. One label everywhere.** The same goal cannot be 45+3 in the header and 48 in a list. The match page, the home page, a player's shots and a club's shot map share `minuteOf`. The home API therefore keeps `minuteAdded` too, and the live line-ups keep the period and added time of the feed.
- **SH-13. The win probability's cursor.** On a chosen shot it shows that shot's label. On the curve alone it shows the minute of the axis.

Not covered here: the archives and the national teams' scorers, whose sources give no period, and the goal list of the full-screen win probability, whose minutes are the model's. The goals by quarter of an hour (`goalTimes`), computed the same way by the site and by the API's SQL (`backend/api/src/routes/clubs.mjs`), still go by the minute alone.
