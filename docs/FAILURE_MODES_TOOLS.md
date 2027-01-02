# The analysis tools: one question each, on the page where it is asked

A tool starts from a question the site's models can answer, shows how sure the answer is, and lets the reader test it. No tool has a page of its own: each is a view of the page the question comes from. Texts: `dashboard/frontend/public/i18n/tools/`. Tests are written before the code they cover; `tests/e2e/analysis-tools.e2e.mjs` walks through every tool on real data. Studies: `docs/audits/2026-12-24/preuves/outils/README.md`.

| Tool | Where |
|---|---|
| « Fiabilité » | a player, « Analyse » |
| « Pépites » | players, `playersView=finds` |
| « Comparer » | players, `playersView=compare` |
| « Styles de jeu » | clubs, `clubsView=styles` |
| « Recruter » | a club, « Analyse », `clubView=signing` |
| « Précision » | calendar, `tab=record` |
| « Quand attaquer ? » | a coming match, `preview=bench`; a finished one, « Analyses », `#bench` |
| « Prévu et réel » | a finished match, « Analyses », `#models` |
| « Agonetic face aux bookmakers » | a coming match with odds, « Pronostic » |

## 1. What a figure is worth

Used by « Fiabilité », « Comparer » and « Pépites »: `docs/FAILURE_MODES_RELIABILITY.md`.

## 2. « Quand attaquer ? »: when to attack, when to defend (`services/bench.js`, `tests/bench.test.mjs`)

At each minute and score a side can attack, play its usual game or defend. Each choice multiplies both sides' goal rates; the reader sets by how much. A choice is worth what it gives when held until the next goal, the best one being followed after; the advice is the choice worth most. All of it with the site's live model (`inplay-v3`): the same hazards, the same stoppage time.

- **BT-1. A second live model.** When the choices change nothing, holding any of them gives the chances of `ctmcOutcome`, to 1e-9; a choice that is right at every score gives those of the live model at its pace.
- **BT-2. A best plan that is not.** From any minute and score, changing choice at will is worth at least as much as any choice held.
- **BT-3. Attack for its own sake.** A choice that changes nothing is never advised: at equal value the usual game stays.
- **BT-4. Points and a knockout tie confused.** In a league a draw is worth 1 of 3; in a tie it is worth half, for extra time. A cup without a table opens on the chance of going through.
- **BT-5. A side sent down to nine.** Dismissals change the rates as in the live model. On a finished match the board marks their minute, where the advice can change.
- **BT-6. Chances past 100 %.** The three chances add up to 1 for every choice.
- **BT-7. Advice nobody understands.** Seen by the owner on 29 December 2026 (« Banc de touche »: three figures without a subject, settings before the answer) and on 2 January 2027 (« Attaquer ou défendre »: a large grey and black board, and four plans beside it). He keeps the tool, better drawn, better ordered and with a name that says more. The page now answers its title in one sentence: from which minute to attack when level, or for how long it was right at the real score. Then the board, one row per score with its words on it, the three choices at the moment picked, and last the assumptions.
- **BT-8. Two answers on one page.** The board, the sentence and the three bars read the same figures. Before, the board followed the best plan minute by minute and the bars a plan kept to the end: level at the 70th minute, one said to play as usual where the other gave more points to defending.

Ahead one defends, behind one attacks: that is most of the board, and a reader knows it. What he cannot guess is the row « level », which is why the sentence speaks of it. It depends on the assumptions (17 matches worked out again on 2 January 2027), so they are written on the page.

## 3. « Précision »: can our percentages be believed? (`services/forecast-record.js`, `tests/forecast-record.test.mjs`)

The page compares kick-off probabilities with outcomes for five leagues since August 2025. The date shows when the record was compiled. Forecasts can be reconstructed after the match. New builds list the matches taken directly from a previous file in `coverage.reused`. The remaining forecasts use minute zero of `/api/forecasts/live`, which can also reuse saved inputs. Historical builds without this field have unknown reuse.

- **FR-1. A calibration that flatters itself.** The three outcomes of every match are counted, not the favourite alone. Each band shows how many it holds and its 95 % range.
- **FR-2. Noise read as an error.** Orange marks a forecast outside its band’s 95% confidence interval. The separate overall test estimates how often the original probabilities would produce this much deviation or more across all bands.
- **FR-3. A score without a yardstick.** The log loss is set beside that of a forecaster who only knows how often home sides win.
- **FR-4. A certain result.** A chance of 0 or 100 % does not give an infinite loss.
- **FR-5. Clubs that « defy » the model.** With 96 clubs, about five are past two standard errors by chance. The page gives that number beside its own.
- **FR-6. A game against the model that cheats.** The quiz hides teams' results until the answer, scores both sides with the same rule, and three percentages that add up to 100.
- **FR-9. A percentage with no record.** On a match page, « when we say 41 % » counts the cases within five points. Under 100 cases, or outside the five leagues of the record, the line is not shown.

## 4. « Atlas »: which styles exist (`services/style-atlas.js`, `tests/style-atlas.test.mjs`)

Seven style axes, the club page's own, standardised within each league, on the two directions that separate the clubs most.

- **SA-1. A map that turns at each visit.** The directions have a fixed sign: the same clubs give the same map.
- **SA-2. Two leagues, two scales.** Each axis is standardised within the club's league.
- **SA-3. Neighbours on the map that are not.** The closest clubs are found on the seven axes, not on the drawing.
- **SA-4. A style's level that knows the answer.** What a style is worth is estimated without the club itself.
- **SA-5. A missing axis.** A club without one of the axes is left out, not placed in the middle.

## 5. « Pépites »: who is good with few minutes (`services/finds.js`, `tests/finds.test.mjs`)

- **FD-1. The top of the list full of substitutes.** Players are ranked by the chance of being among the best tenth of their role, not by their raw figure.
- **FD-2. A funnel that hides the stars.** The range drawn at each number of minutes is that of an average player: outside it, luck no longer explains the gap.
- **FD-3. One lucky measure.** A profile joins several measures, each on its own scale; their mean counts.
- **FD-4. A player without the measure.** He is left out of that measure, not given zero.

## 6. « Recruter »: who brings the most points for the price (`services/signing.js`, `tests/signing.test.mjs`)

- **SG-1. A bargain beaten by a cheaper one.** The frontier holds only the signings that no cheaper one matches; one that costs points is never on it.
- **SG-2. Only stars on show.** The players looked at go down the role's ranking, so that a small budget finds someone.
- **SG-3. A gain read as certain.** Each gain carries the model's own range. « Sure » counts only those whose whole range is above zero.
- **SG-4. A player without a price or an estimate.** He is left out: neither free nor worth nothing.
- **SG-5. A price that is not one.** The value is Transfermarkt's latest estimate, not a fee. The page says so.
- **SG-6. A player flattered by a weak league.** Seen on 24 December 2026: the model gave Bayern +2.7 points for a winger valued at 0.9 M€. Only the players of the 100 strongest clubs by Elo are looked at. This does not settle it: Zlatko Tripić plays for Viking, the 83rd, and still comes first for Bayern. The model knows neither his age (34) nor, it seems, enough of his league's level. The page says what it ignores.
- **SG-7. Read without the plan.** With the paywall on, it asks for Pro like the simulator it runs on: `/api/forecasts/swap` is refused at the edge.
- **SG-8. A signing for one season taken for one for five.** Seen on 24 December 2026: Zlatko Tripić, 34, came first for Bayern without a word about his age. The age is on show and « Âge max » sets a limit, 30 to begin with. The points do not change with age: on 2,127 players followed from one season to the next, no clear decline was measured (`docs/calculs/07-limites/02-points-d-attention.md`, 14), and the site does not invent one.
- **SG-9. An age nobody knows.** With a limit, a player without a date of birth is left out, and with the limit at its end he is listed without an age. He is never taken for a young one.

## 7. From the pages to the tools (`services/tool-state.js`, `tests/tool-state.test.mjs`)

- **LK-1. A tool that forgets where one came from.** Opened from a club or a match, it opens on that club or that match.
- **LK-2. A view that cannot be shared.** What is chosen is written in the address; what is left at its default is not. The site's other parameters are kept.
- **LK-3. A broken address.** A number that is not one, or past its bounds, gives the default. An unknown club, player or match gives the tool's own choice, never an empty page.
- **LK-4. A slider that floods the history.** The address is replaced, not pushed, once the hand has stopped: Safari refuses more than 100 changes in 10 seconds. Seen on 25 December 2026: « Intervalle », on the analyses of a match, wrote at each step; one drag and Safari showed « This page couldn’t load ».
- **LK-5. A link that leads nowhere.** Leagues outside the five studied have no link to a tool that ignores them.
- **LK-8. The address of the page just left.** Seen on 24 December 2026: from a second club's page, the map opened on the default club, then took the club out of the address. Next writes the new address after the tool's first render: the tool reads it again before anything is painted (`tests/tool-state-react.test.mjs`).
- **LK-7. A link that names nobody.** Seen on 24 December 2026: pressed before the squad was read, « Recruter » asked for the player « null ». The way in waits for the player.
- **LK-6. Settings left behind.** Leaving a tool for another view of the same page takes its own parameters out of the address, and only those.

## 8. Tools on their pages (`components/navigation.js`, `services/duel.js`, `services/bench.js`, `tests/tool-places.test.mjs`)

- **PL-1. A tool nobody finds.** Seen on 24 December 2026: the comparison opened only from a tray, with two players already in it. Every tool is a tab of its page; those of the players and clubs pages are in the header's menus too.
- **PL-2. Two pages lit in a menu.** « Tous les joueurs » and « Pépites » share an address: only the view on show is marked, and « Tous les joueurs » leaves the others.
- **PL-3. A comparison with one player.** `duel` with one player opens « Comparer » with him in place, not the directory. The same player twice, or an id that is not one, is left out.
- **PL-4. The wrong player taken out.** Changing one side of a comparison keeps the other where it is.
- **PL-10. An empty comparison.** With no player, the page offers pairs of the same position that follow each other in the ranking within two points, each player once; with one, those nearest to him by score. A provisional rank is never offered, nor is he offered to himself.
- **PL-5. A score that did not happen.** On a finished match the bench follows the real score, minute by minute, from the side chosen: the last step is the final score, seen from the other side it is the opposite.
- **PL-6. Minutes counted with hindsight.** « Minutes to attack » counts those where the advice at the real score was to attack. It says nothing of what the coach did.
- **PL-9. A dismissal forgotten.** On a finished match the board uses, at each minute, the players still on the pitch at that minute.
- **PL-7. A match the model did not follow.** Without goal rates there is no bench tab. After extra time neither: the model stops at 90 minutes.
- **PL-8. A club nobody can estimate.** « Recruter » says that no estimate exists instead of waiting.

## 9. Found while walking the site (`services/nations.js` `sameScale`, `tests/nation-elo-scale.test.mjs`)

- **WK-1. Two Elo scales in one curve.** Observed on 24 December 2026: before the summer of 2021 the nations' history holds only the big tournaments, on a scale 150 to 420 points lower. All 44 nations of the first 48 that have such a past « gain » that much in one match; no real match moves a team by more than 40. The curve starts after the last jump of more than 100 points.
- **WK-2. Nothing left to draw.** A season before the change keeps its own old scale, whole. A team with no jump keeps everything. An empty history stays empty.
- **WK-3. A season's low above its start.** The power ranking's bounds are read after the matches; the start counts among them.
- **WK-4. Caps that look like a career.** The matches with the national team are those collected; the line says since when.
- **WK-5. A picture that does not exist.** Mbappé's page rained 13 broken images: the file is not served in production.

## 10. No holes (`tests/e2e/layout-gaps.e2e.mjs`)

- **GP-1. A column that stops short.** Seen on 24 December 2026: 333 px of nothing under the « Pépites » chart, 522 px beside the comparison's nineteen rows, 317 px beside the match video. In a row of columns the shorter one is filled: its chart grows (`fill` on `Chart`), its rows share the height, or it receives content of its own. The journey measures every page and fails over 60 px.
- **GP-2. A hole filled with air.** Rows are stretched only while they stay readable; further, the column gets something to read: the six busiest pass links, both sides' costliest absences, the four analyses beside the video.
- **GP-3. A second table that repeats the first.** Without odds, « Agonetic et le marché » showed the forecast a second time beside empty columns. That block is gone: section 13.
- **GP-4. A chart that chases its own height.** A chart that fills is taken out of the flow: its height comes from the block beside it, never from its own drawing.

## 11. Tools that open slowly (`proxy.js`, `services/finds-list.js`, `services/club-scout.js`, `tests/tool-speed.test.mjs`)

Measured in production on 24 December 2026 (a simulated iPhone on 4G, nothing in the browser's cache): « Pépites » 2.8 s and « Styles de jeu » 5.6 s, against 0.8 s for the list of players.

- **SP-1. The wrong page first.** A static page is made without the address's query: `/joueurs?playersView=finds` came as the directory, then the tool replaced it under the reader's eyes (layout shift 0.80; 0.25 is already poor). A tool's address gets a static page made for that view. So does a comparison named by its players alone (`duel`).
- **SP-2. Too many pages of their own.** A player's, a club's or a match's id comes first. An unknown view, the table, the lists, and a navigation inside the site keep the directory's page.
- **SP-3. The internal address on show.** `/loc/fr/joueurs/v/finds` is sent back to `/joueurs?playersView=finds`, and the site's bars read it as `/joueurs`.
- **SP-4. A season read for nothing.** The page is made for the current season. A tool reads nothing before it knows the season the address asks for.
- **SP-5. Five leagues in single file.** They are read together, and the answer keeps the order asked. A league that fails fails the whole read, as before, and leaves no rejection unhandled.
- **SP-6. The first visitor pays for the others.** The API forgets a list after fifteen quiet minutes; working it out again takes 0.7 to 3.6 s. The site keeps the list ready, serves the last one it has and renews it behind.
- **SP-7. A lighter list that ranks differently.** The site keeps only what the tool reads. The ranking, the chances and the figures are those of the whole list, to the last digit, for every profile.
- **SP-8. An outage kept as an answer.** An API error is never stored as a list. The browser then asks the API itself. A build without the API still succeeds.
- **SP-10. A phone that works out Europe.** « Styles de jeu » read ten answers, 0.3 MB, and ranked every match of five leagues on the phone to place 96 clubs. The site keeps the seven measures and the level of each club. The map, the neighbours and the worth of a style are those of the whole read, to the last digit. A league missing makes no map: one of four leagues would place the clubs elsewhere.
- **SP-9. An address that asks for anything.** Only a season written as one and one of the three roles are read; the rest is a 404 that costs the API nothing.
- **SP-11. The foot of the page in the way.** Seen on 24 December 2026 on a simulated iPhone: while a comparison loads, the page is shorter than the screen, and its footer jumps when the players arrive (0.13 to 0.29). While anything loads, the footer stays below the screen, held on the whole page: held on the tool alone, it came up between two loading states (0.29 to 0.36). Once the tool is drawn, nothing is held: a short page has no hole.
- **SP-12. A chart drawn for another screen.** Seen on 24 December 2026: every chart was painted once at 640 pixels before it was measured. On a phone the whole page widened, its bars moved, then came back (0.51). A chart is measured before it is painted.
- **SP-13. A tool that waits for the directory.** Seen on 24 December 2026: « Précision » was made with the calendar's week of matches, which it does not show. When that read was slow, the page was made without its season and stayed on the site's loading screen. The page of a tool is made with the season alone; the comparison, which shows the directory's players, keeps them.
- **SP-14. An address that makes the site hammer the API.** Found by the security review of 24 December 2026: `/api/styles/2098-2099` was a season as written, failed, was never stored, and cost ten reads at each request, sent with the key that lifts the API's limit per address. A season is read only if the API publishes it. What cannot exist, or holds nobody, is an answer kept five minutes like the others. After an API failure the same address waits a minute before it reads again. These reads never carry the key: the limit applies to them.
- **SP-16. A list for the plans given to all.** Since 29 December 2026 « Pépites » is Pro and « Styles de jeu » is Plus: `/api/finds` and `/api/styles` ask the account's level before they answer (docs/COMPTES_SITE.md, section 16, R11). A visitor sees one real player as an example, with that player's figures and nobody else's name.

## 12. A connection that drops (`services/again.js`, `i18n/tools.js`, `components/ToolView.jsx`, `tests/tool-retry.test.mjs`, `tests/e2e/tool-retry.e2e.mjs`)

Reproduced in production on 24 December 2026 by cutting one request at a time: « Précision » and « Comparer » stayed empty after a single failed read, and two failed reads of a tool's texts left it on « Chargement… » for good.

- **CN-1. One cut read, and the tool never opens.** What the connection cut is asked again, twice at most, after half a second then a second and a half.
- **CN-2. A refusal asked three times.** An answer of the server, even an error, is final: only a read that got none, or lost its end on the way, is asked again. A read the page gave up is not.
- **CN-3. A read that never ends.** Seen twice in production on a bad connection: nothing after 25 s, and no error. A file of the site that has not come after 8 s is asked again; the last try has no limit, for a line that is only slow.
- **CN-4. The wrong language.** One failed read of the French texts opened the tool in English. The page's own language is asked again. English serves only a language whose file does not exist.
- **CN-5. A failure without a word.** When everything failed, the tool says so and offers « Réessayer », which asks again for what is missing and opens the tool without reloading the page. The settings stay.
- **CN-6. « No estimate » for « no connection ».** « Recruter » said that nobody could be estimated when a read had failed. It says so only when the model answered.
- **CN-7. « Réessayer » that cannot work.** When the tool's own code does not come, the site's error page takes over; its button must bring the page back once the connection is there.
- **CN-8. A figure worked out on half of the matches.** « Fiabilité » took a failed read of last season for a player without one, and showed other figures without a word. Only an answer of the API says that he has none.
- **CN-9. The menus go with the page.** Seen on 25 December 2026: when a page's first read failed, one line and « Réessayer » were left on an empty screen, in English when the connection was cut. The site's header and footer stay around the notice (`hooks/FootballContext.jsx`, `components/LoadingPage.jsx`), and the browser's own words are not shown.

## 13. « Prévu et réel » and « Agonetic face aux bookmakers » (`services/forecast-check.js`, `services/market.js`, `components/tools/ForecastCheck.jsx`, `components/tools/Market.jsx`, `tests/forecast-check.test.mjs`)

They replace « Agonetic et le marché ». On 29 December 2026 none of the 244 matches to come had odds, so that block compared the forecast with dashes, and the owner could not tell what it was for. A finished match, which never has odds, now shows its forecast beside what happened. A coming match shows our chances beside the bookmakers' as soon as `/api/forecasts/odds` answers, and nothing before.

- **CK-1. The favourite's chance given to the result.** The sentence and the bar mark the result that happened, with its own chance.
- **CK-2. « As expected » said of a toss-up.** A result is expected only if it was the likeliest and the match had a favourite, at 45 % or more. Under one chance in five it is a surprise.
- **CK-3. Goals from another model.** Expected goals, exact score, over 2.5 and both sides scoring come from the same rates as the three chances.
- **CK-4. A goal told from the wrong side.** The change is that of the side that scores. A goal in stoppage time, after the model's last minute, shows one figure, not a fall.
- **CK-5. Extra time judged as the ninety minutes.** The forecast speaks of the 90th minute: the result, the score and the goals stop there, and the row says so.
- **CK-6. A verdict without a forecast.** No starting chances, or no score: one line says that there is no forecast.
- **CK-7. A certain result.** A chance reads « 6 times in 10 » or « 1 in 7 », never 10 in 10 or none.
- **CK-8. A gap that is noise, or a sentence that denies the favourite.** The headline speaks of the favourite, the likelier winner of the two clubs: the same as the bookmakers', more or less than they do from three percentage points, or another one, and then each club's two figures follow. Until 2 January 2027 it named the largest positive lead, and a match with a favourite at 60 % on both sides read « no clear lead for an outcome ».
- **CK-9. An old price taken for today's.** Odds are read every other night: the block gives the date of the oldest reading on show, and no date when one is unknown.
- **CK-10. Our forecast missing.** The prices stay, and the sentence says that there is nothing to compare. The prevention message is always there.

The chances are worked out today with the present model, not archived before the match. The page says so, with the model's date.
