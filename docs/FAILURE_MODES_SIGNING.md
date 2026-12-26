# « S'il signe là »: a player at another club

A player's chance of being a regular at each club of the five big leagues, what he would do there, and the hundred seasons behind the chance. Method and measures: `docs/calculs/05-joueurs/15-s-il-signe-la.md`. Worker: `backend/vega/signing.py`, migration 271. API: `backend/api/src/routes/signing.mjs`. Page: `dashboard/frontend/src/components/tools/Transfer.jsx`. Tests: `backend/tests/test_signing.py`, `backend/api/test/signing.test.mjs`, `tests/transfer.test.mjs`.

## The calculation

- **S1. A forecast that has seen the answer.** What the page says it announced comes from a model fitted on the seasons over before the window opened, never on the window before it, whose season is still running. Turning the answers of a window round must not move its own forecasts or the next window's.
- **S2. A model that says nothing.** Fewer than 3,000 arrivals, fewer than 400 forecast forward, or an error no better than the average chance: nothing is published, and the model in place stays with its arrivals.
- **S3. An arrival that is not one.** Back from a loan, up from the reserves, a player seen again after an injury: the club listed him in the last three years, or no other club did in the last 400 days. Not an arrival.
- **S4. A half season taken for a whole one.** A split season ends in June, a calendar year's in December. An arrival is counted once the club's season is over, over the matches left after the window opened, eight at least.
- **S5. The league that publishes less.** A stat one of the two leagues does not publish is absent, not zero. The skill it feeds reads as the average of the line.
- **S6. A chance the shares deny.** The hundred seasons of a chance of N % hold exactly N above half the minutes, 50 never counts as above, and 51 is the least that does.
- **S7. A price that lowers the chance.** The fee's effect starts from a prior measured on public fees, so the few priced arrivals of a young base cannot turn it round. A fee the source does not give is unknown, not free. The fee is fitted with the features, in one regression: added to a fit without it, it counted twice, and the chances announced ran above what happened.
- **S8. The worker's day.** Once a day, after the Elo. A second look the same day writes nothing. The model is fitted again every 30 days, or the day after the forecast's slopes jumped (`forecast.fit_dependents_again`: the leagues' levels it reads moved with them), in one transaction, its arrivals with it. A failure waits an hour and the rest of the pass runs. No transaction is open while the seasons are read.

## The page and the API

- **S9. Two languages, two answers.** The worker fits, the API works a pair out. `vector`, `translate` and the price are held equal by the same invented pairs, read by both suites; the price again in the browser, for each million from 0 to 80.
- **S10. A reserved figure in an open answer.** The open address takes no player: whoever asks for one gets a 400. It answers for the dearest player outside the five leagues, and nothing in it depends on who asks. The other address is refused at the edge below Pro (`dashboard/shared/plan-access.js`), whatever the page shows.
- **S11. His own club.** Never a destination, nor among the crests; asked for by address, it is a 404. A player is never his own neighbour, and counts once among the neighbours.
- **S12. A player with nothing to say.** A goalkeeper, or under 900 minutes in a year: a 200 with `player` null, one sentence, and whom to look at instead. Before the first calculation: a 404, and the page says the figures are unavailable.
- **S13. The crowd of crests.** Ninety-six clubs on a phone: no crest covers another, the chosen one keeps its place, all stay in the frame. The axis holds still while the price moves.
- **S14. The way back.** The map, then the poster: the browser's back button returns to the map with the same player, club and price. An address opened directly shows what it names.
