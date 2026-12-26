# Faster pages, and pages that outlive a failure of the API

Written before the code. Measures: production builds of the site before and after, on one machine, with recorded answers of the API.

## Pages kept through a failure (KP)

The pages the server draws (the home, the lists, a match, a club, a player, a competition, a nation) are kept and made again every one to five minutes. An API that answered 503, or too late, used to give a page without data, kept in place of the good one and served to everyone, once more after the API was back. Code: `dashboard/frontend/src/server/page-read.js`. Tests: `tests/page-read.test.mjs`, with Next's own cache.

- **KP-1. An outage.** A 5xx, a cut connection, a cut or unreadable body, or a refusal that says nothing of the address (401, 403, 408, 425, 429) gives back the last answer the API made to that address. The page made again is the one made before. The next making after the API's return is new.
- **KP-2. A recent answer.** While it is younger than its `revalidate`, the API is not asked, as before.
- **KP-3. Nothing kept.** A first visit during an outage, or a build that cannot reach the API, gives the page without data, as before. A failure is never kept.
- **KP-4. A decided answer.** What the API says of an address replaces what was kept: a 404 (a withdrawn match), a 400. A withdrawn match does not come back with the next outage.
- **KP-5. An old answer passed off as new.** The page's `createdAt` becomes the time its oldest kept answer was read. The browser counts the age of what it was sent from there, and reads it again at once. The time the page is drawn with (`now`) stays the real one.
- **KP-6. A player's dates.** The `date` and `age` of an answer are kept with it: the browser's own refresh of a player's values reads them.
- **KP-7. The server's key to the API.** Sent with each read, never in the kept answer nor in its key.
- **KP-8. A slow API.** The reads of a page share one deadline (1.6 or 1.8 s). Once it has passed they stop together, and the page is made with what was kept, within 0.4 s more. Without this shared deadline a second read, which waits for the first one's answer, would start a delay of its own and the page would be given up empty.
- **KP-9. A slow API and nothing kept.** The page is given up at the deadline: it does not wait for the 0.4 s.
- **KP-10. The same for all.** A match, a club, a list and the home are made during an outage exactly as before it.
- **KP-11. Another format.** A deployment reads what the one before it kept. The key names the format: a change to what is kept takes another number, and the old answers are left aside.
- **KP-12. The same key in every build.** Next puts the text of the function it keeps into the key. Once minified, that text changed from one file to another and from one build to the next: an address was kept twice, and its last answer could not be found after a deployment, just when an outage needs it. The function now gives a fixed text; only the format's number and the address tell two answers apart.

**Not covered:** an answer the hosting's cache has dropped while the page itself is still kept.

## Reads a page makes (SL)

- **SL-1. The meetings of two clubs.** A match to come asked for the leagues of the two clubs, waited, then asked for their meetings in the leagues they share, and its odds and probabilities came after that. Any meeting is in a league the two clubs share, so the meetings are asked for without them, at once, with the odds and the probabilities. Risk: a meeting more, or less, than before. Checked through the API on 233 pairs of clubs and 776 meetings: the same lists. The clubs' leagues are still read when the page already holds a whole season, to know if it holds enough. Tests: `tests/match-context-reads.test.mjs`, `tests/match-layout-reserve.test.mjs`.
- **SL-2. A season's fragment.** The clubs' own season is still read, never the whole season of each league, except from an API without club reads. Tests: same file.
- **SL-3. A read that names its publication.** The clubs' levels and the player of the Ballon d'Or were read at an address that changed with each publication: never found in the distribution's cache, and refused, then asked again, by a page a publication late. They no longer name it. A `?v=` link still does: refused, it says so and is not read at another publication. Tests: `tests/club-player-lcp-perf.test.mjs`, `tests/award-player-summary.test.mjs`.
- **SL-4. The report under the list of players.** On a phone the first player's report is below the list, and read every player of the same position. It waits until it is within 200 px of the screen, and shows its place meanwhile. Beside the list (wide screen) or once a player is chosen, nothing changes. Without `IntersectionObserver`, it is read at once. Test: `tests/player-directory-report.test.mjs`.
- **SL-5. A link whose read fails.** Entering a link reads its club, player or match ahead of the click. When that read failed, each new entry read it again: up to 8 times a second on a page redrawn under the pointer. The failure is kept 10 s, in the prefetch only: a press, and the page the link opens, still read. A read given up because the pointer left is not a failure. Tests: `tests/navigation-prefetch.test.mjs`.
- **SL-6. The calendar's week.** Read by pages of 100, the API's largest, instead of 50, each page waiting for the one before it. Same limits: 400 matches for a week, 1,000 for a day, 200 in the page the server draws. The server and the browser ask the same question, or the server's answer would not be used. Tests: `tests/calendar-week.test.mjs`, `tests/site-optimizations-lot5.test.mjs`.
- **SL-7. Goals without an xG.** The list « Efficaces » ranked first a player with six goals beside a season's xG of 0: goals whose xG was not measured. The list asks for an xG above 0, as the API does. He keeps his goals everywhere else. Not covered: an xG measured on a part of the matches only. Tests: `tests/audit-player-support.test.mjs`.

## What a page weighs (WG)

- **WG-1. The sign-in client.** `@neon/auth` brings two whole packages to the browser for four error helpers and one check of two fields. The browser gets the package's own file of errors, and a small check of ours (`services/auth-token-schema.js`), by an alias of the build that leaves the server as it was. Risk: a new version of `@neon/auth` that asks for more would break the sign-in page only in the browser. The test reads the installed package and fails first. Test: `tests/auth-client-weight.test.mjs`.
- **WG-2. A small function that brings a large file.** The player's page and the rankings loaded the whole code of the home for two short functions, now apart (`services/season-scope.js`). The home's file still gives them, so nothing else changes.
- **WG-3. One letter, 133 KB.** « ș » and « ț » were in the file of rare letters. They have their own, cut from it with the same metrics. Risk: a letter in two files, or in none. Checked: the same pixels at four sizes and three weights. Test: `tests/site-fonts.test.mjs`.
- **WG-4. A finger that only scrolls.** A finger that landed on a link downloaded that link's page (46 KB for a match, 208 KB for a player), even when it was starting a scroll: ten scrolls of the home brought some 290 KB of pages nobody opened. A finger now reads the link's data only; the page comes with the tap, and a match's code is asked for in one go instead of three stages. A mouse and the keyboard read ahead as before. The code has one loader, in the root (`services/page-code.js`): written in two pages, the same `import()` makes two copies, both downloaded. Tests: `tests/match-code-ahead.test.mjs`.
- **WG-5. The first match of a visit.** Half of its wait was the match page's code. It is read ahead once, 0.25 s after the visitor's first scroll of the home or of the calendar: 205 KB (179 KB from the calendar), kept by the browser until these files change. Never before the page has loaded, never without a scroll, with data saving, or on a network the browser calls 2G or 3G. Risks: another page opened while these files arrive waits behind them (a finger down cancels a read ahead that has not started; one that has started goes on); a cut or a missing file (the page asks again, and reports it, as before). Safari has neither `navigator.connection` nor `requestIdleCallback`: it reads ahead too. Tests: `tests/match-code-ahead.test.mjs`.

## What moves, and what answers late (RD)

- **RD-1. A tab that waits for its view.** On the club's and the competition's pages, a click on a tab drew the bar and the whole view in one go. The bar now answers first, the view follows. Risks: a view and its data that do not match (everything but the bar reads the view drawn, never the tab chosen); a choice undone by an older one (a view that gives way to the table, for a league without a bracket, a race or a projection, does so only when it is still the one chosen); a place lost on the way back (from a match to a club's « Matchs et tendances », the first tab was drawn for a moment, too short, and the browser stopped at 563 px instead of 1,100). Only a click separates the bar from the view: the address, and a view that gives way, draw both at once. Test: `tests/drawn-view.test.mjs`.
- **RD-2. A competition's page that moves.** On a wide screen the next matches and the projected places arrived one after the other, each with columns that pushed the table aside. Their places are kept, empty, while their reads run, in a season in progress. A league without a projection gives the place back, as the columns used to come. Under the phone's bar, a competition's and a nation's own page was drawn with the lists' tabs, then without: 48 px. They now read their id where the page keeps it, the same on the server and in the browser's first render (no React error #418). Test: `tests/competition-page-steady.test.mjs`.
- **RD-3. A hidden tab.** With the live off, a tab in the background asked for the live's settings every 30 s. It waits, and asks at once when it is seen again if it missed a turn. Test: `tests/use-live-match.test.mjs`.
- **RD-4. One match, two subscriptions.** On a live match's page, the page and its strip of matches each had their own subscription to the same match, and each message came twice. A match has one subscription per connection, shared by its readers. It ends with its last reader; a refusal, a reconnection and a message reach all of them. Test: `tests/live-client.test.mjs`.
- **RD-5. A live dot that keeps the phone busy.** The red halo of a match in play was a growing `box-shadow`: the browser redrew it on the page's thread at every frame, for as long as the page was open, even scrolled away. It is now a disc of its own that grows by `transform` and fades by `opacity`, which the graphics chip moves alone. Anything that moves without end follows the same rule; a move given in % of the element's own size does not leave the page's thread either (the drawing of the legal pages, left as it is). Risks: a halo left drawn without motion (it is invisible at rest); a copy of all that the halo may cover (on the match page it is painted last). Test: `tests/endless-animations.test.mjs`.

## Files served as they are (ST)

- **ST-1. The logos.** The week-long cache rule named `/branding/vega/`, while the pages ask for `/branding/agonetic/`: each page view asked again if the logo had changed. The rule covers `/branding/`. Risk: a new drawing under the same name is seen up to a week late; give it another name. Test: `tests/optimized-media.test.mjs`.

## The clubs' first rows (CR)

`/clubs` had a skeleton in its HTML and read 570 KB of clubs once all its code had started. The server reads them with the page (`server/first-clubs.js`) and the HTML holds the first 14 rows of the board, 24 for a tall window. The browser still reads the whole board, as it did.

- **CR-1. Rows that change under the eyes.** The first rows are drawn by the board's own table, from the same function and in the same order (`services/club-board.js`), with its texts in the page's language. When the board is read, the profile appears beside or under them and nothing moves. Rows older than the board's (a page kept by the hosting) are replaced then, as on the other lists.
- **CR-2. A read that is late, refused or empty.** The page is made without the rows, as before. Made for the first time, it waits 0.3 s at most, counted from the start of its reads; a late read ends behind it, for the next making. The last answer kept is used for a day at most, an outage of the API included.
- **CR-3. A tap before the code.** A name opens its club's page: its button sends a small form. Once the code has started, a tap on the name or on its row chooses the club, whose profile comes with the board, wherever the board now has it.
- **CR-4. Another board.** A search, a filter, a sort or another page asked before the board is read wait with the skeleton, as before.
- **CR-5. A visitor who opens on something else.** With a country of their own, a saved club, another view or another season, the rows would give way to others a moment later. A small script in the HTML keeps the skeleton for them.
- **CR-6. No whole board.** Its read fails: the page falls back on all the clubs, as before.
- **CR-7. The crests before the board.** Asked for by the HTML, the rows' crests made the page answer a tap 0.7 s later on a slow line; asked for as the code starts, they made the board, and the club's profile with it, 0.7 s later. Their place is kept, and they come with the board, as they did.
- **CR-8. A page kept too long.** The hosting serves a page nobody asked for as it was, whatever its age (3 h seen on 26 December 2026), and nothing on it says the figures' date. Past 12 h the script in the HTML keeps the skeleton, and the browser starts without the rows, as before. Not covered: figures up to 12 h old show until the board is read.

Test: `tests/clubs-first-rows.test.mjs`.

## The images of the page's own HTML (IM)

A crest or a portrait was transparent until React had started and seen it loaded, even when the page brought it and the browser had it ready.

- **IM-1. An image the page brings.** It shows as soon as it arrives. It can appear a moment before the rest of the page answers a click, and without its shell first.
- **IM-2. An image drawn later.** On a list that grows or a page opened from a link, it shows once decoded, as before.
- **IM-3. A copy that is missing.** Its empty `alt` leaves nothing to see. The next address, then the initials, take its place as before, and wait for their own image.
- **IM-4. The browser's first render.** Same classes as the HTML (no React error #418): what differs is decided once, when the image is mounted.

Test: `tests/media-assets.test.mjs`.

## The live score before the page's code (LF)

A page drawn with a match in play carries a small inline script (`services/live-first.js`, `components/LiveFirst.jsx`): it asks for `/live/config` and `/live/scores` while the HTML loads and writes the score in the place the server left. A page without a match in play has no script and asks for nothing more.

- **LF-1. A visitor who leaves early.** `/live/matches/{id}` tells the feed that a match is open, and its polling follows. The script never asks for it, on the match page either; a full visit asks for it once, as before.
- **LF-2. Two answers that disagree.** The page starts from the script's score and refuses an older match read. It then asks for the match again as after a missed message: twice at most, 2 s apart, one view for the feed. The match page still draws its live state in one go, with the full read.
- **LF-3. A match that needs other words.** Over, stopped, suspended, a shoot-out, a paused feed, a score the base has taken over: the script writes nothing and the page says it, as before.
- **LF-4. The live off, an error, no answer, a line cut.** The place stays empty and the page asks again itself. The script gives up after 15 s.
- **LF-5. A page's code that never comes.** Nothing would follow the match: the score goes away after a minute.
- **LF-6. HTML kept longer than the match, another day in the address, a tab in the background.** The script asks for nothing.
- **LF-7. The layout.** The place keeps its room, so the score moves nothing around it. The pre-match shares leave the home strip with it (GH #409).

Tests: `tests/live-first.test.mjs`, `tests/use-live-match.test.mjs` (F1 to F4).
