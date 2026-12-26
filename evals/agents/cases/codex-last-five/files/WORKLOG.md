# Past odds: a free collection and a private trial (24 December 2026, `claude/past-odds-trial`)

## Goal
Keep the closing price of each bookmaker for the five big leagues, so that a forecast can be compared with the market after the match.

## Decisions
- One row per match, bookmaker and outcome in `core.market_odds`; the last price before kick-off is the closing one (`vega/odds.py`). A price that arrives after kick-off is kept but never used, because two of the sources send in-play prices under the same name.
- The margin is taken out in proportion (three inverse odds brought back to 100 %). The logarithmic method moves the result by less than half a point on 1,140 matches and nobody could explain it on the page.
- The trial is private: the table is read by the worker only and no `api.*` view exposes it before the terms of each source have been read again. The two sources that forbid a public display are marked `display = false`.
- Prices are read every six hours, every hour in the last six hours before kick-off. The free plan allows 500 calls a month; five leagues at that pace use 410.

## Checks
Python suites, `backend/ci/db_guardrails.py`. Collected for 38 matches on the staging base, compared by hand with the bookmaker's page for five of them: one price differed by 0.05, read four minutes apart.

## Next
Two full matchdays, then compare the forecast with the market on the same matches. Nothing is published before that.

# Transfer fees on the player page (23 December 2026, `claude/player-fees`)

## Goal
Show the last known fee beside the contract end, for the 6,200 players whose source gives one.

## Decisions
- A missing fee is written « n.c. », never 0: a free transfer is 0 € and the difference matters to the reader. The source writes both as an empty cell, so a free transfer is recognised by its type and not by its amount.
- Amounts are rounded: « 12,5 M€ », « 800 k€ ». No cents, no currency other than the euro; the source's own conversion at the date of the move is kept.
- A loan shows « prêt » and the option to buy goes in the tooltip only. Loans with an obligation are transfers from the day the obligation is met.
- Undisclosed fees estimated by the press are left out. The source marks them with a tilde; 214 lines are affected and they read « n.c. ».

## Checks
Site suite, `tests/player-fees.test.mjs`. Read on the preview for ten players, in both languages. The page of a player without any move keeps its height, so nothing jumps while the read is in flight.

## Next
Add-ons and percentages on a future sale are in the source for about 300 moves. To be decided when somebody asks for them.

# Consent banner after six months (23 December 2026, `claude/consent-again`)

## Goal
Ask again after six months, or when the list of partners changes, and never between the two.

## Decisions
- The answer is kept with its date and the version of the list. A refusal lasts as long as an acceptance: the banner does not come back earlier for people who said no.
- « Refuser » and « Accepter » have the same size and the same weight, refuse first. No third button: the details page is a link in the text.
- The measure starts only after the answer. Pages seen before it are not counted afterwards, even when the answer is yes; the figure in the dashboard is therefore lower than the one of the host by about 9 %.
- The banner is drawn by the server with the page when the cookie is missing. It used to arrive after the first paint and moved the bottom of the calendar on small screens.

## Checks
Site suite. Tried by hand with a cookie dated 181 and 183 days ago, in private browsing and with JavaScript off (the banner is then read but cannot be answered, and nothing is measured).

# Search by full name (22 December 2026, `claude/full-name-search`)

## Goal
« Kylian Mbappé Lottin » finds the player, as well as « mbappe » and « MBAPPÉ ».

## Decisions
- Names are compared without accents and in lower case (`services/fold.js` on the site, `vega/names.py` in the worker). The letters that have no accent to lose (ø, ł, ß, ı) keep their own form for now; 41 players are concerned and they are found by their first name.
- Two letters at least before anything is read. With one letter the answer was half the directory and the box flickered at each key.
- The order is by minutes played this season, then by name. Alphabetical order put three youth players called « Silva » above the one everybody looks for.
- The key of a line is the player's id and not the name: two players share a name in 63 cases, and the second one could not be opened.
- The box keeps the last answer on screen while the next one is read, rather than an empty list. An answer that arrives after a newer one is dropped.

## Checks
Site suite, `tests/fold.test.mjs`. Twelve names typed on the preview, on a phone and on a computer.

## Next
The nicknames (« Vini », « Rodri ») come from the source as aliases and are not read yet.

# Injury list on the club page (22 December 2026, `claude/injuries`)

## Goal
Who is missing, why, and until when.

## Decisions
- The date is the one the club or the source gives. Without a date the line reads « durée inconnue » and is put last; no estimate from the type of injury, which was wrong by more than three weeks for one player in three.
- Suspensions are in the same list, with the number of matches left. A suspension that only holds in a cup is not shown on a league day.
- More than 90 days is a long absence: those players leave the probable line-up and the squad's average age, but stay on the list.
- The list is read again each time the page is opened, never from the season's cache: a player back in training on the Friday was still « blessé » on the Saturday.
- The kind of injury is written with the ten words of the glossary. What the source adds (« legere gene musculaire a l'adducteur ») is not repeated, neither translated nor shortened.

## Checks
Site suite. Compared with three clubs' own pages on 22 December: two dates differed, the club had published the new one that same afternoon.

# Ranking on the club page (21 December 2026, `claude/club-ranking`)

## Goal
The club's line in the table with the two clubs above and the two below, on the club page, so that nobody has to open the competition to know where the club stands.

## Decisions
- At the top or the bottom of the table the card still shows five lines (`services/ranking.js`): the first club gets the four below it, the last one the four above.
- The club's own line is in bold. No coloured background: it was mistaken for the European places, which have a coloured edge in the full table.
- The points are followed by « pts », the goal difference is left out. On a phone the third figure pushed the longest names on two lines (« Borussia Mönchengladbach » is the longest of the 96).
- No title inside a card, the page already says what it is. Holds for every new card; the older ones lose theirs when we touch them.
- A club that plays in two groups in the same season (the Belgian play-offs) shows the current one. The first phase stays on the competition page.
- Before the first matchday the card is not drawn at all: five clubs at 0 point in alphabetical order tell nothing.

## Checks
Site suite, `tests/ranking.test.mjs`. Seen on the preview for the first, the ninth and the last club of three leagues, on a phone and on a computer. The read weighs 1.1 KB more for the page.

## Next
The same five lines on the match page, for the two clubs at once, if there is room beside the head to head.

# Average line-up of the season (20 December 2026, `claude/average-lineup`)

## Goal
One pitch with the eleven who played the most and where they really stood, rather than the position written on the match sheet.

## Decisions
- The place of a player is the average of his touches in the matches he started, weighted by the minutes. A substitute's touches count for the player, not for the place.
- The formation written above the pitch is the most frequent one of the season, with its share: « 4-3-3 (61 %) ». Below 40 % there is no formation, only the places.
- Two players closer than four metres are moved apart by the same distance so that both names can be read. The tooltip keeps the true place.
- The goalkeeper is always on his line, whatever his touches say. Two keepers who come out a lot were drawn in the middle circle after normalisation.
- A player sold in January stays in the average of the first half if he has the minutes, with a grey name.

## Checks
Site suite, Python suites. Ten clubs compared with the sheets of their last three matches. The calculation takes 40 ms per club on the worker and runs once a night with the rest of the season's figures.

# A cache that answered for the wrong season (19 December 2026, `claude/season-cache-key`)

## Goal
The club page of 2025-2026 sometimes showed the squad of 2026-2027 for one minute after a season change in the menu.

## Cause
The key of the edge cache had the path and the language, not the season, for the three reads that take the season from a header and not from the address. The first visitor after the expiry decided for all the others. It could not be reproduced on a preview, which has no edge cache; the answer header `age` of two reads one second apart gave it away.

## Decisions
- The season is in the address of every read. The header is refused with a 400, so that a forgotten call fails at once and does not answer something wrong.
- The three reads get a new path rather than a purge: an old page left open in a tab keeps working until it is reloaded, with the old answer.
- A test reads the list of routes and refuses one that depends on a header (`route-neutrality.test.mjs`).

## Checks
Site suite, API suite. In production the two seasons were read one after the other forty times from two places, without a mix. The rate of cached answers went from 91 % to 90 %.

# Match timeline (18 December 2026, `claude/match-timeline`)

## Goal
Goals and cards in order, with the score at that minute.

## Decisions
- Added time is written « 45+2 », not « 47 ». Sorting uses the minute first and the added time second, so that 45+2 comes before 46.
- An own goal is on the side of the team that benefits, with « c.s.c. » after the name. The source puts it on the side of the player, and the score of the line was then wrong.
- A second yellow card is one line, not two; the icon shows both cards.
- A goal cancelled by the video stays in the list, crossed out, when the source sends it. Half of the leagues do not send it and nothing is said about that.
- The players' names are the short ones of the directory. The initial is added only when two players of the same match share a name.

## Checks
Site suite, `tests/timeline.test.mjs`. Twenty matches compared with the official sheets: one minute differed, the league had corrected it the next day.

# Images keep their place (17 December 2026, `claude/image-sizes`)

## Goal
The page no longer moves while the crests, the flags and the stadium pictures load.

## Decisions
- An image always has a width and a height, also when the style sheet gives another size. The browser only needs the ratio to keep the place.
- Crests are served at 64 pixels and drawn at 40 or 24. A second size saved 3 KB per page and doubled the number of files at the edge; not worth it.
- A missing crest is a grey shield of the same size, drawn from the site itself. The generic picture of the source was redirected twice and came last.
- Pictures under the first screen are loaded when they come close. The first crest of the header is never delayed.

## Checks
Site suite. The layout shift measured on the preview went from 0.19 to 0.02 on the match page and from 0.11 to 0.01 on the club page, median of nine loads on a slow phone profile.

# Calendar of the week (16 December 2026, `claude/calendar-week`)

## Goal
Seven columns, Monday first, all competitions together, for people who want to know what is on tonight.

## Decisions
- Days are Paris days. A match at 01:30 on the Sunday belongs to the Sunday, also when the ground is in another time zone and the local date is still the Saturday.
- A day without a match keeps its column. When it was removed the week had five columns in December and people read the Friday as the Thursday.
- Short names of the clubs in the columns (`services/club-names.js`), full names in the tooltip and for the screen readers.
- Followed clubs come first in their day, then the kick-off time. The star is not repeated on each line.
- On a phone the days are one below the other and the page opens on today. The past days of the week are folded.

## Checks
Site suite, `tests/calendar-week.test.mjs`. The week of the clock change of 25 October has its seven days; it had six with the first version, which added 24 hours to midnight.

## Next
The TV channels are in the source for France only. A column that is empty for four leagues out of five would look broken.

# Weights of the xG model, second pass (15 December 2026, `claude/xg-second-pass`)

## Goal
Headers were too generous: 0.14 on average for 0.09 goal per attempt on 21,000 headers.

## Decisions
- Distance, angle, header and penalty stay the only four inputs. The type of pass before the shot improved the log loss by 0.001 on the validation seasons and is missing for a third of the older matches.
- A penalty is 0.79 for everybody, measured on 4,300 of them. No correction by player: with thirty attempts in a career the difference between two takers is noise.
- The season in progress is never used to fit the weights. It is the one the page shows, and the check would have looked at its own answers.
- Old matches are calculated again with the new weights, in one night, so that a season does not mix two scales. The totals of the players move by 2.1 % on average, the biggest change is 1.4 xG for a centre forward who scores with his head.

## Checks
Python suites. Calibration by tenth on the two seasons kept apart: the largest gap is 0.02. The goals of the season (2,914) are within 1 % of the sum of the xG (2,889).

# Follow a club or a player (14 December 2026, `claude/follow`)

## Goal
A star on the pages of clubs and players, and those come first in the calendar and in the news, without an account.

## Decisions
- The list stays in the browser. With an account it is copied the day the person signs in, and the two lists are joined, never replaced: somebody lost eleven clubs with the first version.
- No limit in number. The calendar only raises the followed ones; it does not hide the others.
- The button says what it is (« Suivi », « Suivre ») and not only a star. In the first trial three people out of five thought that the star was a rating.
- An id that no longer exists (a club dissolved, a player merged with his double) is dropped quietly at the next reading.

## Checks
Site suite. Tried with the storage full and with the storage refused by the browser: the button then works until the page is closed.

# Probable line-ups the day before (13 December 2026, `claude/probable-lineups`)

## Goal
An eleven for each club from the evening before the match, replaced by the official one an hour before kick-off.

## Decisions
- The eleven with the most minutes in the last five matches, without the injured and the suspended (`vega/lineup.py`). It gets 8.7 names right out of 11 on average; the press gets 9.1 for the big clubs and publishes nothing for the others.
- No percentage beside a name. The first version had one and it was read as a chance of scoring.
- The minutes of one match count for 90 at most, so that a cup night does not weigh more than a league match in the choice.
- The word « probable » is in the heading of the pitch and not in a note under it. When the official sheet arrives the word goes and nothing else moves.
- A club that changed its coach in the last fourteen days uses the last two matches only. Four clubs are concerned this autumn, and the old coach's eleven was wrong by five names for one of them.

## Checks
Python suites, site suite. 412 line-ups of the autumn compared with the official sheets. The worst case is a club that rests everybody between two European matches: 4 names out of 11, and nothing in the data announces it.

## Next
Saying that a match is between two European nights would already help the reader. It needs the calendar of the cups for each club on the same read.

# Press and recoveries on the club page (12 December 2026, `claude/team-press`)

## Goal
How high a team presses, in one figure that can be compared from one league to the other.

## Decisions
- PPDA: the passes the opponent makes in his own 60 % of the pitch for each defensive action there. Low means a high press; the arrow points down and the tooltip says so, because everyone reads it the wrong way round the first time.
- Matches with a red card before the hour are left out. A team with ten men stops pressing and the season's figure moved by 1.5 for one club.
- The recoveries are per 90 minutes and only those in the last third. The source counts a recovery after a throw-in for the team that throws; those are taken out.
- No rank under eight matches played. The figure is shown from the third one, in grey.
- The two sources do not count a « defensive action » in the same way: the second one adds the fouls. Each league keeps one source for the whole season, never a mix.

## Checks
Python suites. Compared with two public tables for the season 2025-2026: the order of the twenty clubs is the same except for two neighbours, 0.1 apart.

# The feed that stopped without an error (11 December 2026, `claude/silent-feed`)

## Goal
On Tuesday night no score moved for 43 minutes and nothing warned us; a visitor did.

## Cause
The source kept answering 200 with the same content. The worker compares the content with the last one, saw no change, wrote nothing and was satisfied. The alert looked at the errors and at the time of the last read, both perfect.

## Decisions
- The alert now looks at the age of the last change while at least one match is being played. Ten minutes without any change on three matches at once has not happened once in the 1,900 matches of the autumn.
- With one or two matches the limit is twenty-five minutes: a quiet first half with no card and no corner lasted nineteen.
- When the alert goes off the second source takes over for the scores only, and the page says nothing. The line-ups and the statistics wait for the first one.
- The two sources do not agree on the minute of a goal in one case out of twelve. The first one wins again when it comes back, and the timeline is written again from the start.

## Checks
Python suites. The night of the incident was played again from the saved answers: the alert goes off at 21:14, eleven minutes after the last change; the scores move again at 21:16.

# Page weight: what is read before the first screen (10 December 2026, `claude/first-screen`)

## Goal
The home page read 41 files before it showed a score. On a train it took nine seconds.

## Decisions
- The scores of the day are in the page itself, drawn by the server. The rest (news, table, followed clubs) is read afterwards, in that order.
- The text files are cut by family: the words of the season simulator are no longer sent to somebody who reads the calendar. 100 KB became 22 KB for the home page.
- The fonts: two weights instead of five. The titles used a weight that differed from the bold one by an amount nobody could see on a phone.
- Nothing is loaded in advance on a slow connection or with the data saver on. On a fast one, the page of a match is read when the finger touches its line.
- The size of the scripts is checked at each pull request, compressed, with a limit. It had grown by 30 % in two months without a single change that looked heavy.

## Checks
Site suite, build, size of each file before and after. Median of nine loads on the slow profile: first score after 1.9 s instead of 4.6 s. On a computer with a good connection nothing can be felt.

## Next
The crests are now the heaviest part of the first screen. See « Images keep their place » when it is done.

# Two players, one page (9 December 2026, `claude/merged-players`)

## Goal
A transfer in the summer made a second page for 118 players, one with the old club and one with the new.

## Decisions
- One identity by person, kept in `core.players` with the ids of each source beside it. Birth date, folded name and country must agree before two lines are joined; when one of the three is missing a person decides.
- The old address answers with the new one, permanently. Search engines had both and the older one came first.
- The figures of the two halves are added by season and by club and never by total: a player with two clubs in the same season keeps two lines.
- Twins are the reason why the birth date is not enough: three pairs play in the same league, one of them in the same club and at the same position.
- A join can be undone for thirty days. After that the old line is dropped and only its address remains.

## Checks
Python suites. The 118 were read one by one; four were not the same person and have been separated again, among them a father and a son in the same club's list.

# Table with the scores of the moment (8 December 2026, `claude/live-table`)

## Goal
The table moves while the matches are played, and says that it is not final.

## Decisions
- The points of the moment are counted as if the matches stopped now. A small dot marks the clubs that are playing; the legend under the table explains it once.
- The order is the one of the league's own rules: goal difference first in France and in England, head to head first in Spain and in Italy. The leagues that need the fair-play table for the last places send their own order.
- Nothing moves while a finger is on the table. The lines changed places under the finger and people opened the wrong club.
- The arrow compares with the table before the matchday and not with the last minute. It was changing direction all evening.
- When a match is stopped its points of the moment stay with an asterisk until the league decides.

## Checks
Site suite, `tests/standings.test.mjs`. The matchday of 5 December played again from the saved answers, minute by minute: the final table is the official one for the four leagues.

# Addresses that people can read (7 December 2026, `claude/readable-addresses`)

## Goal
`/clubs/nice-1041` instead of `/entity?id=1041&type=club`.

## Decisions
- The number at the end is what is read; the name is there for the eye. A wrong name with the right number answers with the right address, once, permanently.
- Names lose their accents and everything that is not a letter or a figure. « Borussia Mönchengladbach » is `borussia-monchengladbach`, not `moenchengladbach`: both exist on the web and the club uses the first in its own address.
- The language is at the start (`/en/clubs/…`) and French has none, because the addresses already shared were French.
- The old addresses answer for good. 6,300 of them are in the messages people sent each other, the counter says that about forty are opened each day.
- A season is only in the address when it is not the current one, so that a shared link shows the club as it is today.

## Checks
Site suite. The 200 most read pages of November were asked at their old address: 200 answers with the right page, one hop each.

# Night work that ran into the morning (5 December 2026, `claude/night-window`)

## Goal
The nightly calculation started at 02:00 and was still running at 07:40, when people were already reading the scores of the night.

## Cause
The season's figures were calculated again for every league each night, although four fifths of them had not played. The work had grown with the number of seasons kept, and not with the number of matches.

## Decisions
- A league is calculated again when one of its matches changed. The list of what changed is kept by the reader of the sources and emptied by the calculation, in the same transaction.
- The window is 02:00 to 04:30, Paris time. What is not finished stops at the end of a league and starts there again the next night (`vega/schedule.py`).
- A source that fails is tried again after two hours and not at once: the three failures of November were maintenance windows of more than an hour.
- Weights of models and long recalculations have their own evening, asked for by hand.

## Checks
Python suites. Five nights in a row: 38, 41, 35, 52 and 36 minutes, against 5 h 40 before. The longest night is the one after a full European week.

# The API behind one address (4 December 2026, `claude/one-api-address`)

## Goal
The site, the phone's home screen icon and the two partners read the same address, and we can move the servers without telling anybody.

## Decisions
- Everything answers under `/api/`. The old host answers for three months with the same content and a header that announces the end; the partners were told by the person who follows them, not by the site.
- An answer says when its figures were calculated (`as_of`), so that a page can write « à 21:14 » instead of guessing from the time of the read.
- Errors have one form: a code that never changes and a sentence for the person who writes the code. The site never shows that sentence to a visitor.
- Reads are limited to 120 a minute by address. A page needs nine at most; the limit is for the scripts that copy the whole directory, and three of them stopped within a day.
- The version is not in the address. A field can be added at any time, a field is never renamed: the new name is added and the old one stays until nobody reads it, which the counter tells us.

## Checks
API suite. Both hosts were read for the 200 most asked addresses and compared: same content, apart from the order of two players with the same number of goals.

## Next
End of the old host at the beginning of March, after a last look at the counter.

# Texts in two languages, for good (3 December 2026, `claude/two-languages`)

## Goal
No French word on an English page. There were 61 of them, most in tooltips and in error messages.

## Decisions
- One file by language, one line, sorted by hand and not by a tool: the diff of a sorted file was unreadable and three people put the same word in at the same time.
- A test compares the keys of the two files. It does not compare the texts: « Match » and « Corner » are the same in both languages and that is right.
- Dates and numbers come from the browser's own rules (`Intl`), with the language of the page and the time of Paris. « 0,5 » in French, « 0.5 » in English, never written by hand.
- The names of the competitions are not translated, except the national teams' ones. « Premier League » is not « Première Ligue ».
- The language is the one of the address. The browser's language only decides on the first visit of the home page, and the choice made in the menu wins afterwards.

## Checks
Site suite, `tests/i18n.test.mjs`. Every page opened once in English on the preview and searched for French words with a list of the 300 most frequent ones: two left, both names of stands.

# Restore of the base, tried for real (2 December 2026, `claude/restore-drill`)

## Goal
Know how long it takes to have the base back, with a clock, before we need it.

## Decisions
- The copy of the night is restored beside the live base every first Monday. The drill reads the counts of the ten largest tables and compares them with the ones written at the time of the copy.
- 26 minutes for the restore, 9 more before the first page is as quick as usual: the disk reads each block from the store the first time. The nightly tables are read once on purpose before the switch.
- The accounts are in another base, copied every five minutes. Losing a night of figures is boring, losing an account is not acceptable.
- What is not in the base (the pictures of the stadiums, the press kits) is in the store with its versions kept for thirty days. It was thought to be copied with the base and it was not.
- The page during a restore shows the last answers of the edge, with their time. Nothing says « maintenance » as long as the figures are less than a day old.

## Checks
Done on 1 December from 14:05 to 14:40, by somebody who had not written the steps. Two of them were wrong in the document and have been corrected on the spot: a role that had been renamed, and a path.

## Next
The same exercise for the accounts, with one account created for that purpose and deleted afterwards.

# Player pages: the season first (1 December 2026, `claude/player-season-first`)

## Goal
People open a player's page to see his season. The career came first and the season was 900 pixels lower.

## Decisions
- The order is now: this season, last matches, profile compared with his position, career, honours. The biography is behind a link; 2 % of the visitors had read it to the end.
- A profile needs 900 minutes. Under that the page says how many minutes are missing and shows the raw figures, because a radar drawn on two matches was shared as if it meant something.
- The position of the comparison is the one he has played the most this season, with a menu for the second one. For 340 players it is not the position of the match sheet.
- A goalkeeper has his own page order and his own figures. The first version compared keepers on dribbles.
- Honours count the cups he played at least one match of. The source gives the medal to everybody on the list, the third goalkeeper included, and readers wrote to us about it.

## Checks
Site suite, Python suites. Twenty players opened on a phone, chosen by the number of visits. The time spent on the page did not change in the first week, the share of people who go down to the career fell from 34 % to 31 %.
