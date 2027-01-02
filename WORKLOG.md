# A player's three tabs of figures become two (2 January 2027, `claude/fiche-joueur-onglets`)

The owner asked for a before and an after, then chose « Oui, comme sur les images ». Not on the public site until he has tried it on the beta. The site's code only: no Deploy.

- **Nine tabs instead of ten.** « Statistics », « Scouting » and « Advanced stats » told the same figures up to a dozen times. Two are left: **Statistics** (every figure) and **Pitch** (shots, chances, passes, zones). The old addresses still open the right tab.
- **Statistics:** one table. A subscriber reads where the player stands among his peers in its column, under the row on a phone, and can sort every figure by percentile. The value of his actions sits under it. A free visitor keeps what he had.
- **Pitch:** the season's shot map and zones are open to all; the goal, the filters, the past seasons, the chances and each match are Plus; the passes are Pro. Nothing paid became free, nothing free became paid. A goalkeeper has it too: the shots he faced, his zones, his partners.
- **Gone for good:** the lists « against his position », the summary by role with its radar (the same marks are in the overview), the tiles by family. Their figures are in the table.
- Words in eight languages, offers, guides and tests follow.
- Trap: a `PlanGate` whose props come from a spread is not seen by the test that compares locks and offers: write `feature` and `says` on the tag.

# The players' ranking finds a name wherever it ranks (2 January 2027, `claude/recherche-classement`)

- Found while writing the first post on X (« Vinícius Júnior is the 782nd best player in the world »): on the players' Power Ranking, « Vinicius » answered that no player matched. The field only read the rows loaded, ranks 1 to 100.
- Now the site's search names the players, each one's read gives his rank, and the list gives the row at that rank. Up to six players, each in his place, with the position filter. « Close scores » are those around him.
- A club's name still looks in the loaded rows only: its players would need a read of their own.
- The site's code only: no Deploy.

# Repeated or useless charts taken out (2 January 2027, `claude/rangement-graphiques`)

The owner said yes to the list « to take out » of the review of every chart. He tried it on the beta, asked for the changes told below, then accepted all of it for the public site. The site's code only: no Deploy.

- **Out, said elsewhere or not telling anything:** « what if the model dared more? » (Accuracy), the form tab of a match to come (the same curves are under the forecast), the list of events of the Board (the timeline above says it), « from threat to goal » and the cloud of style and impact, a player's grade by the strength of the opponent, a player's projection, a club's advanced statistics, « close scores » of the national teams.
- **Kept from the advanced statistics:** three cards (goals against xG, chances, both boxes), now under a club's Statistics. The old address opens that tab.
- **The wheel of percentiles stays.** The owner refused to lose it: it is not on this list.
- **Put back after he tried the beta.** The clubs' Power Ranking keeps its profile at the right and « close scores »: he only wants it better drawn. Its figures are now bars in the club's colour beside grey ones (record, result, expected), a line from the season's lowest Elo to its highest, and its neighbours in the order of the ranking. The 3D zones of the Board stay too; the list of events went instead. The national teams' page is accepted.
- **« Attack or defend » stays, under the name « Quand attaquer ? ».** It was on the list to take out: most of its cells say what a reader knows. The owner keeps it, better drawn, better ordered, with a name that says more. The page opens on one sentence (from which minute to attack when level; on a finished match, for how long it was right), then a board of five rows with the words on them, the three choices at the moment picked, and the assumptions last. The board and the bars now read the same figures: before, they could disagree (BT-8).
- **Fixed on the way.** The 3D zones were drawn before the crests were read and kept the theme's colour (purple for Liverpool): they are drawn again when the clubs' colours arrive.
- **Holes closed.** Taking a block out left half columns empty. A national team's matches sit beside the table and its curve runs under both; the Accuracy page's chart is shorter.
- Offers, words in eight languages, guides and tests follow: the feature `fit` no longer exists.
- Trap: a text whose key is built at run time (`match.vx.${…}`) looks unused to a search. One had been taken out and put back.
- Trap: the browser tests measure the footer with the cookie banner open unless the choice is stored first.
- Next list of the review: the charts to merge.

# « S'il signe là » open to all for the January window (2 January 2027, `claude/mercato-ouvert`)

- Question (owner): how to make the site known on Twitter. A post that works makes people want to try their own player, and that click fell on the plans' page.
- Choice (owner): any player, without an account, to the end of 1 February in Paris; then Pro again.
- One number in the grid (`free`), read by the gate at the edge and by the site. Nothing to do on the day: each looks at its clock.
- A shared link now shows the transfer, in its title and its image, instead of our logo. Only while the tool is open: an image would give a paid figure away.
- During the opening, anyone can copy this tool's figures: that is what open means. Nothing else opens with it.
- To put online: the site, then a Deploy of the API at once. Between the two, a visitor who picks a player is refused; a Pro subscriber is not.
- To try it on a machine: the public API refuses every player but the site's example until the Deploy.
- The page that shows nothing has 183 bytes left in its budget.

# A search finds the player people mean (2 January 2027, `claude/recherche-joueurs`)

- Found while opening « S'il signe là » for the transfer window: « Vinicius » gave four players stored as Vinicius and two others, not Vinícius Júnior. Same for Dembélé, Martínez, Álvarez, Silva, Williams. At equal relevance the alphabet chose the six shown.
- Now a player once worth 25 M€ or more comes first under any of his names, the dearest first. The others keep their order. Rules: part D of `docs/audits/2026-12-23/FAILURE_MODES_GLOBAL_SEARCH_FULL_NAMES.md`.
- Checked with the site's real names and values on 18 names, by replaying the rule on the public answers: Cristiano, Kane, Julián, Lautaro, Bernardo, Nico, Ferran, Gabriel Magalhães, Darwin come first. Each was lower or missing.
- Trap: the index `signing_price_range` only holds values of 25 M€ and more. A lower bound would read the whole table at each search.
- Agon and the MCP server used to trust the first player listed when nobody below had the same rank: a player below with a better rank now counts as a namesake too.
- The pickers of a player (« S'il signe là », the comparison, the replacements) read two fields the search no longer sends, so namesakes showed neither club nor photo. They do.
- To put online: the site with the merge, then a Deploy (`api`; the assistant and the MCP server for the third point, not urgent).

# The title race to its end, and a match that says its story (2 January 2027, `claude/trois-blocs`)

After the review of every chart, the owner tried three blocks on the beta and kept two. No Deploy.

- **Title race (home).** It stopped at the last match played and named the leader. It now goes to the last matchday, dotted, with a sentence and a column for the end: in three leagues of seven the leader of the day is not the club we see first. Under two projected points apart, the two are said to be level.
- **A match's summary.** One sentence above the curve: the lead lost, the players sent off, the goal that decided. The page opens on that goal instead of the best chance, and the red cards are named in the banner and on the curve.
- **Refused: a club's profile in four lines (/clubs).** The owner keeps the wheel of percentiles. Do not propose the lines again.
- The projection is asked after the page: its place is held, and given back when there is none.

# The MCP server can no longer be used to copy the data (1 January 2027, `claude/mcp-anti-copie`)

- Question (owner): a blocker, so that nobody has fun scraping our data through the MCP server.
- Why the calls' limit was not one: the chart beside a ranking carried 100 players a call, so a free account's 500 calls a month could take most of a season's 15,600 players.
- Each account is now given a number of different players, clubs and matches: 300 a day and 2,000 a month free, 800 and 4,000 in Plus, 1,500 and 6,000 in Pro. What was read already counts nothing. The chart holds 50 lines.
- Set on a real day: 52 varied questions, charts included, were 630 records. A free account has about 25 such questions a day.
- Counted before the answer leaves, under the account's lock. A scraper played in the tests, page after page then all at once, stops at the limit.
- We keep a number, not what was read. The owners get an e-mail when an account is held back.
- Trap: to a client of 2025 the request's log line is written before its tools end, so a reason put there by a tool is lost. The alarm reads a line of its own.
- Not stopped: many accounts at once, and the site's own read API, without a limit per visitor since its firewall is off.
- To put online: a Deploy (migration 017 of the accounts, the store, the MCP server, its alarm). The privacy page, on the beta, says it.

# Wrong figures found by the review of every chart (2 January 2027, `claude/chiffres-faux`)

The owner asked for the wrong figures first, on the public site. All of it is the site's code: no Deploy.

- **Coupe de France.** 2026/2027 was there twice: the source's own cup, and a copy read from an archive whose pass could not link PSG, Nice, Brest and others to the clubs of the base. Unknown clubs got the chances of an average one (Concarneau 65 %, PSG 14 %, where the real cup says 1 and 95). `CUP_COPIES` and `CUP_TWINS` (`shared/league-twins.js`) leave one page per cup, the FA Cup's too. Seasons the source holds only in part (2024/2025) still come from the archive. The unlinked clubs remain in the base: an alias goes into PostgreSQL, not in this change.
- **A cup has no table.** `hasNoTable` (`shared/competition-scope.js`): its page opens on its matches.
- **Pressing.** The passes allowed per defensive action count every tackle wherever it is made, so PSG was last of 31 for pressing while first in Ligue 1 for balls won near the other goal. The figure stays as a figure and no longer judges: out of the index, the labels, the style axes, the wheel, the comparison and the style map (six measures). A real one needs `poss_won_att_3rd` in a club's season, so the API and a Deploy.
- **Counter-attacks and direct free kicks.** The source marks 4 and 0 of 135,811 shots: « 0 – 0 » meant unknown. Hidden.
- **Expected rank.** In the Champions League it counts 81 clubs beside a table of 36: shown only when it counts no more clubs than the table. The right rank needs the SQL view.
- **Bookmakers.** The sentence speaks of the favourite (CK-8).
- **One match, one figure.** « More xG with fewer shots » is not written when the two measures disagree; the entries into the box keep the statistics' count alone.
- The page that shows nothing had 51 bytes left in its budget: 40 old texts, which nothing reads, left the eight languages.
- « Player of the match » is now « Best rating », with the club; the national team's line says « matches tracked »; the Ballon d'Or banner no longer says that the ranking opens after the quarter-finals.

# One art direction (1 January 2027, `claude/charte-graphique`)

- Question (owner): one chart has a style, the site has ten others, the e-mails another: it does not look professional. Write somewhere that it has to stay the same everywhere.
- What was there: about 750 colours written by hand in 91 files, seven grounds for a pitch, eight blues for « the main series », a bar from 2 to 10 px thick, two bubbles. No page said which one was right, so each new screen made its own.
- Done: `docs/DESIGN.md` says it in one rule (colour says who we are talking about, the rest is ink or grey), `AGENTS.md` sends every session there, and a test refuses a colour written by hand.
- Nothing changes on the site yet: the charts that do not follow the rule are named at the end of the guide, to redraw with the owner's approval.
- Trap: the test holds a number for each file, never an exact count, and it knows the two files of the assistant that are not on `main` yet: two green pull requests merged one after the other do not turn `main` red.

# A crowd on the players' and the clubs' pages (1 January 2027, `claude/kept-pages-in-a-crowd`)

- Question (owner): every page in 2 to 3 s whatever the crowd. 4,100 visitors in ten seconds were sent to the public API on 1 January: the live match held, 40 % of the players' pages and 27 % of the clubs' had a hole.
- Why: the base was asked for 28 to 32 things at once on two processors for sixteen seconds. Its average over the minute said 39 %. A player's page kept ready still cost it up to 25 ms, to check at each visit that nothing had moved.
- Done: the calculator does that check in turns, and a visit reads one row. The clubs' seasons and the lists of the players of one position are kept ready too (`agg.kept_reads`, migration 372), at their usual addresses: nothing changes in the site.
- The price: after a goal, a club's season may be a minute late (fifteen at most, if the calculator stops) and a player's page some minutes (thirty at most).
- On paper, the same crowd then opens every page whole, and twice that crowd too. To be sent again once online.
- Trap: a club's page does not name the first page in its HTML and names it in the browser. Keyed on the address as it is, the reads of the HTML would never have found theirs, without any error; the test that has the site itself write the addresses saw it.
- A reviewer found that after a stop of the calculator, answers hours old came back for some minutes: the time is now counted from the last moment an answer was known to be right.
- To see that it lives: the worker writes `kept reads ready clubs=… lists=… players=…` every ten minutes.
- To put online: a full Deploy, for the worker and the API. No change of the site.

# A comparison in Claude says what its figures are counted by (1 January 2027, `claude/mcp-comparaison-par-90`)

- Seen on the owner's capture of Claude: « Buts » 1.09 and 0.96 on our chart, 25 and 22 in Claude's own table, and nothing that said « par 90 minutes ».
- The page that draws inside Claude and ChatGPT took a comparison for a ranking. Its head now says the criterion and its base, the position, the competitions, the season and the fewest minutes; a line pointed at says its place among the players of the position. Same words as the site, 8 languages.
- The same capture shows our logo above the chart.
- Not changed: « E. Haaland » beside « Kylian Mbappé ». The base stores 15,600 players of this season that way, and the whole site shows them so.
- To put online: a Deploy. Not seen yet in Claude.

# A club's keeper no longer pays for the penalties (1 January 2027, `claude/gardien-penalties`)

- Found while checking Agon's answer to « Pourquoi Rennes encaisse autant ? »: it blamed the keepers most, and their own figures did not say so.
- The source gives a side's xG on target without its penalties (32 of 33 sides checked), while the goals against count them. « Buts évités par le gardien » of a club charged each penalty scored whole: Rennes read 0.54 goal a match let in too many, it is 0.29. « Qualité de frappe » had the same defect the other way.
- Both now add what the side's penalties were worth once hit, read on its shots by the view that already counts own goals (migration 363, a view). Unknown when the shots were not read: on Ligue 1 no match is lost for it.
- Not changed: « xG cadrés / match », the source's own figure, and a player's figures, which already counted them. No page or read shows the two figures kept in the base: seasons already over are not calculated again.
- The players' pages kept ahead carry the same match records: their form moves on, so each is made again within a day after the Deploy.
- To put online: the site's part shows the old figure until the API sends the new field, so a merge, then a whole Deploy.

# The site opens in Russia (31 December 2026, `claude/relais-russie`, on the beta first)

- Hugo, from Moscow: « le site principal n'est pas fonctionnel en Russie genre il load pas »; with a VPN it works. Vercel and its firewall refuse nobody: the network there freezes each connection to many foreign hosts after about 16 KB. Measured beside the VPN on one provider (MGTS): five of Vercel's six addresses and the API's distribution freeze, `76.76.21.21` serves everything.
- Two halves. The site's address is a DNS record (`beta` → `76.76.21.21`, that name alone). The API's reads and image copies come through the site for a visitor of `RELAY_COUNTRIES`, by a cookie and a script of the head; nothing changes for the others.
- Vercel keeps what it relays, by default for a project of this age: a paid answer would have been served to everyone. `/relay/api` and `/relay/live` are never kept there; the distribution still checks each pass.
- Not covered: the live score's socket (AppSync). The score is read again every 30 s. Other Russian providers and 4G are not measured, and some are said to cut `76.76.21.21` too.

# The alert's e-mail becomes a poster (31 December 2026, `claude/affiche-alertes`)

- Question (owner): the aired e-mail was « un peu trop basique et simplette ». Two directions drawn on a real player, « l'affiche » chosen.
- It opens on one player: his face in the dots of our symbol behind his ten last matches, his club's colour on the last five, his two averages, and what changed the most in his play (« gagne maintenant 55 % de ses duels, contre 41 % avant »), counted on the same ten matches. The others come under him.
- The four kinds of alert and the eight languages have it. Without a photo, without a picture, the same e-mail with its figures.
- The site draws the picture (`/api/alert-image`): its address holds file names and ten numbers, nothing somebody could forge a text with. No new table, no migration, no model.
- Tried on tonight's real players in Ligue 2, and on the crests of its 18 clubs. Not seen yet: a real e-mail in a mailbox, and how each e-mail program draws it.
- To put online: the site's part on `main` first or together, since e-mail programs cannot read a picture on the beta, then a Deploy.

# Agon finds a player, and explains a club (31 December 2026, `claude/agent-ia-et-mcp`)

- Question (owner): « permettre à Agon de faire des trucs sympas et poussés », then « lance les 5 points alors ». These are the first and the fourth.
- A player to find: several statistics at once, each placed among the players of the same position, with an age, a position, a club or a player to replace; who looks like him; a comparison of two to six. The page draws every criterion with its bar.
- Why a club concedes, scores or wins less: its figures against its championship and its season before, the gap in goals shared out among its causes, when and how the goals come, the matches that weigh most. The instructions ask for the fact first, then the cause that weighs most, then what the figures do not say.
- Rennes, on the real figures: 2.14 goals conceded a match for 1.46 on average, as many shots as the others, chances a little better, and above all keepers who stop less than expected.
- Found on the way: a list of more than a hundred rows failed when the data moved on between two pages, for up to a minute. It starts over now.
- Match hours are the reader's own, no longer UTC.
- Both open with Plus. Not seen yet: the real model with these tools, and what they cost a reader.
- To put online: the common Deploy with the four other threads, then the page on the beta.

# Agon goes further, the server half (31 December 2026, `claude/agon-serveur-5-points`)

- Question (owner): « permettre à Agon de faire des trucs sympas et poussés », then « lance les 5 points alors ». The pages stay on `claude/agent-ia-et-mcp` (#654), shown on the private beta alone.
- Find a player: a new read of the API (`/api/read/players/scout`), several statistics at once, each placed among the players of the same position. Reserved to Plus, like the figures it reads. Who looks like him, and a comparison of two to six.
- Why a club concedes, scores or wins less: its figures against its championship and its season before, the gap in goals shared out among its causes.
- « Et si… ? »: the end of a season played again 10,000 times with the results asked, and a transfer by the site's own two reads. Nothing new in the base.
- A match prepared: a page under a drawn address, open to whoever has it. It holds only what everybody reads for free; having one written asks for Plus. $0.045 to $0.050 each. Account migration 013.
- Alerts: « préviens-moi quand… », looked at every hour, 5 in Plus and 20 in Pro, three e-mails a day at most. The reader's address is kept enciphered while one alert lives. Account migration 014, a new hourly rule on AWS.
- Also: match hours in the reader's time zone; a long list starts over when the data moves on between two pages, where it failed for up to a minute; a birth date taken from the linked profile when ours is missing (migration 341, a view).
- Agon's own tools are in a file the MCP server never loads: its package had gone past its limit.
- To put online: a whole Deploy, then the pages on the beta. Nothing changes on the public site.

# Our logo in Claude and ChatGPT (31 December 2026, `claude/logo-plugins`)

- Question (owner): « on met logo de agonetic » in place of the « M » beside the tool's name in Claude.
- That place is not ours to fill: Claude asks Google's favicon service for the domain of the server's address (claude.com/docs names that service; its two last names are what the reports of others show). Read there: our logo for `agonetic.com`, nothing for AWS's domain, where the private beta's server lives. So it comes with our own address, at the opening.
- What the server can give, it gives now: its logo, written in its own card, which Claude shows on our chart in the side panel and in full screen. It is the small drawing of the favicon, readable at 24 pixels.
- ChatGPT takes a picture in the form that adds a server by hand (PNG, 10 KB at most), and the listing's logo from its store.
- Not seen yet in either application. To put online: a Deploy.

# Agon answers « et si… ? » (31 December 2026, `claude/agon-et-si`)

- Question (owner): five ideas for Agon, « lance les 5 points alors ». This is the third: « Et si Marseille gagne ses 3 prochains matchs ? », « Et si Mbappé signait à Arsenal ? », answered by our own models.
- A season: the results asked are imposed, the rest is played again 10,000 times, and each club has its points, its rank and its chances before and after, with the chance that all of it happens. A transfer: what the site's « S'il signe là » and its swap already give, then the season of the club he joins and of the one he leaves; without a club, his own club without him.
- « Before » is always the figure of the site's page. Our replay was compared with it on 32 competitions: half a point apart at most in every simple league. Liga MX, two tournaments a year, is refused.
- The base: seven to ten reads the site already makes and keeps, no new statement, no migration, no change of the read API. The computation takes less than half a second here.
- The chart says « before → after », a line marks what it was, and what is lost stays pale. The same in the shared image and in Claude or ChatGPT.
- Chances of each place are in Plus, transfers in Pro, as on the site; a free account in Claude or ChatGPT gets points and rank.
- Not seen yet: the real model with these two tools (five questions added to the trial series), what they cost a reader, and a transfer on the real figures, which needs a Pro account.
- To put online: with the other three points, one Deploy, then the page on the beta.

# Agon is closed in Russia, for good (31 December 2026, `claude/agon-russie`)

- hugo: « je ne pense pas que l'on puisse fournir de l'IA pour la Russie », then « même quand Agon sera live, il ne sera pas dispo en Russie ». Anthropic does not serve its models to a person who is there (https://www.anthropic.com/legal/supported-regions).
- `/agon` and a past conversation say so, in the reader's language; every link to them is hidden before the page is drawn; `/offres` seen from Russia has no line of Agon nor of the plugins. The question itself is refused by the site's server (`/api/assistant`, 451 `COUNTRY_CLOSED`) before the session is read: a tab left open when a VPN goes off gets there.
- The function on AWS is unchanged, so no Deploy: only the site's server holds the session's token, so nobody reaches it another way from a browser.
- The list is `ASSISTANT_CLOSED` (`dashboard/shared/assistant-plans.js`), Russia alone. The plugins stay open: the model is the reader's own, and their requests come from its maker's servers, without the reader's country.
- hugo is in Moscow: without a VPN he no longer sees Agon on the beta either.

# A match dossier read again on real ones (1 January 2027, `claude/dossiers-match`)

Two dossiers written by Agon on the beta (Brest – Marseille, Lens – PSG) were checked figure by figure: none was wrong. What was:

- The shots came from other matches than the form beside them: an own goal, without xG, took its match out. Both now take the same six; a cup match without the clubs' xG takes that of its shots (`backend/assistant/FAILURE_MODES.md`, D14).
- « Trophee Champions », « 1 janvier », « qu'1 but », « victoires de Auxerre », straight apostrophes: written as French does.
- On a phone, a share of 20 % touched the next one; a first place hid the start of its axis.

# Agon prepares a match: a page to share (31 December 2026, `claude/dossiers-match`)

- Question (owner): five ideas to make Agon do more, « lance les 5 points ». This is the second: « Prépare-moi Brest – Marseille » gives a real page to share, with the form, the absent, the key players, the shots on the pitch and the forecast.
- `/dossiers/<id>`: an address drawn at random, open to whoever has it, kept out of search engines. Its figures and texts never change; who is absent and the final score are read at each visit.
- It holds only what everybody can read on the site, whatever the plan of whoever asked. Having one written stays with Plus and Pro.
- The figures come from the site's own reads. The model writes a title, a lead and one short text a part, and each figure of a text is checked against the data before anyone sees it. Who is absent never goes to the model.
- Three paid to the real model: $0.045 to $0.050 each, 15 to 20 s. Corrected from that reading: a cup played elsewhere said to be « on this ground », a figure without its club, a whole dossier written again for one text.
- The site's weight: past some number of files, the bundler gives each module a sixth digit, and every page gains about 900 bytes. Given back by taking the sign-up popup's own code out of the pages that never open it (`onboarding-gate.js`, `suggested-items.js`). The same step waits for any branch that adds files.
- Not seen yet: the real model since those corrections.
- To put online: a whole Deploy (account migration 013), then the page on the beta.

# The plugin's first real try: Claude drew its own chart (31 December 2026, `claude/graphique-annonce`)

- Question (owner): the plugin is connected in Claude on the beta, check it. Sign-in and five calls went through, no error. « Montre-moi les meilleurs buteurs de Ligue 1 en graphique » gave the right figures in a chart drawn by Claude, not ours.
- The log: after the call Claude asked for the tools, then for the list of resources, and never for the chart's page. The list was empty, since the specification lets a server leave such a page out of it.
- Now the list names the page, the server says that it draws, and each result names the page again. The site's address leaves the server's own card: nothing read it, and the author of another connector saw Claude stop drawing with it (modelcontextprotocol/ext-apps, issue 671).
- Not seen yet: that Claude then opens the page. A `resources/read` in the log after a `tools/call` tells.
- To put online: a Deploy; nothing of the site.
# Agon: its name, its address, its reasoning shown, and what comes next (31 December 2026, `claude/agent-ia-et-mcp`)

- Question (owner): the assistant takes a name, « Agon »; it knows the favourite clubs and players; two or three questions to go on with; the names it writes open their pages; its reasoning shown as at Claude or ChatGPT, tools included; the address follows the name.
- `/agon` is a new conversation, `/agon/<name>` a past one, for its account alone. `/assistant` leads there. The tab no longer reopens the last conversation by itself: its address does, and the list.
- While it works: each read as it is done, with the names it found. Once the answer is there, one line (« Calendrier · Pronostic du match · 4 s »), opened by a click. What it reads, not its thoughts: the model does not give them.
- Names: linked by the server from what the tools gave, the first time each is written; nothing when a name means two pages. The model's own links stay.
- Favourites: the account hands over five clubs, three national teams and ten players at most with the question. The privacy page says that their names go to Anthropic.
- The 62 questions asked again one at a time: one false (a list cut among equals), four awkward, corrected in the tools and the rules. One reader waits 3.8 s (median).
- Not seen yet: the real model with the favourites, the questions to go on with and the new rules.
- To put online: a whole Deploy, then the page on the beta. The page works before it, without the steps' names nor the questions.

# Ask the assistant from a match or a player, share a chart, and fewer turns before an answer (31 December 2026, `claude/agent-ia-et-mcp`)

- Question (owner): of five ideas for the assistant, the third, fourth and fifth: are its figures right with charts too, can it answer sooner, and can it be asked from a match or a player, with a chart shared as an image.
- « Demander à l'IA » on both pages, an icon in the phone's bar: it opens the assistant with the question written, never sent. The address carries the names alone; the assistant's page writes the sentence in the reader's language. A question that comes this way begins its own conversation.
- A chart's image shows what is on the screen, and names its measure, its minutes and Agonetic: the phone's share sheet, a file on a computer. Drawn in the browser, nothing is sent.
- Sooner: the tools take « PSG » or « Kylian Mbappé » themselves, where the model first had to look each name up, one more turn every time.
- Fixed on the way: a club's name could give its women's team (« Manchester City »), whose power rank is counted apart.
- 62 questions now, charts included, and `--against` to have another copy of the code answer them at the same moment. Asked to the real model on 31 December, before and after, as a free account: every answer read again against its own reads, no wrong score, date, total, player or club. 15 answers had a clumsy sentence or an invented link.
- Corrected from that reading: a list of matches or a ranking gives its competition's page; a change of Elo says since when; a ranking that falls back to last season says so; a player's club tells namesakes apart; what the tools cannot read is no longer said to be missing from the site.
- To put online: the page alone for the buttons and the image; a whole Deploy for the tools.

# Charts in the assistant's answers, and the conversations it keeps (31 December 2026, `claude/agent-ia-et-mcp`)

- Question (owner): an interactive chart when the question suits one, on the example « best scorers with more than 34 minutes, Champions League alone, from the quarter-finals on ». Then: find one's questions again, on the side as at OpenAI, and go back to them.
- Charts: the tools draw them from the rows they read, the model writes none of their figures. Total or per 90 minutes, a slider for the least minutes, a line's own figures on hover or touch. The rankings of players now take a first round and a least number of minutes.
- Conversations: kept by the account when an answer ends (migration 011, two tables), 200 at most. A column beside the page on a computer, a panel on a phone. Opened, gone on with, deleted one by one; they leave with the account and are in its export. The privacy page says so.
- Whoever leaves a paid plan still reads and deletes theirs.
- To put online: a whole Deploy, then the page. The other way round, the assistant refuses every question (`backend/assistant/DEPLOYMENT.md`, section 5).
- Not seen yet: the real model with charts.

# Agon, the server half: names linked, favourites known, questions to go on with (31 December 2026, `claude/assistant-outils`)

- Question (owner): the assistant, now « Agon », knows the favourite clubs and players, proposes two or three questions after an answer, opens the page of what it names, and shows its reads as it goes. The page is on `claude/agent-ia-et-mcp` (PR 654); a Deploy runs from main alone.
- Names: linked by the server from what the tools gave, the first time each is written; nothing when a name means two pages.
- Reads: each one is announced, then closed with the names it found.
- Favourites: the account hands over five clubs, three national teams and ten players at most with the question.
- The 62 questions asked again one at a time: one false (a list cut among equals), four awkward, corrected in the tools and the rules. One reader waits 3.8 s (median).
- Not seen yet: the real model with the favourites, the questions to go on with and the new rules.
- To put online: a whole Deploy, with the plugins' part below. Seen on the private beta alone.

# The plugins sign in with the account, the server half (31 December 2026, `claude/assistant-outils`)

- Question (owner): official plugins for Claude, ChatGPT and Gemini, free with any account, that a person picks and signs in to. The pages and `plugins/` are on `claude/agent-ia-et-mcp` (PR 654).
- The applications an account let in are a list of its own (migration 012, one new table). The list decides: a token of an application that is not on it opens nothing, since Neon keeps a refresh token good after its agreement is erased.
- Five questions ready to pick, and the site's chart shown inside Claude and ChatGPT. It travels beside the figures, so the model reads no more than before. `src/mcp/chart-view.mjs` is written by `src/mcp/view/build.mjs`, which reads the site's pages of PR 654 and stays there.
- The private beta stands behind Vercel's sign-in, which no application passes: there the server is reached at its function's own address, and the Deploy now accepts it.
- To put online: a whole Deploy, everything still off for the public; then the beta's pages; then Neon's OAuth server, on the owner's word.

# Fewer turns before an answer, and what 62 questions to the real model showed (31 December 2026, `claude/assistant-outils`)

- Question (owner): are the assistant's figures right, with charts too, and can it answer sooner? The pages are on `claude/agent-ia-et-mcp` (PR 654); a Deploy runs from main alone.
- Asked to the real model, before and after, as a free account: every answer read again against its own reads, no wrong score, date, total, player or club. 15 answers had a clumsy sentence or an invented link.
- Sooner: the tools take « PSG », « Kylian Mbappé » or « España » themselves, where the model first had to look each name up. 2.0 turns with the model instead of 2.5, 11% cheaper.
- Corrected: a list of matches or a ranking gives its competition's page; a change of Elo says since when; a ranking that falls back to last season says so; a player's club tells namesakes apart; « Manchester City » no longer gives the women's team; what the tools cannot read is no longer said to be missing from the site.
- To put online: a whole Deploy. Seen on the private beta alone; the public site shows neither the assistant nor the MCP server.

# The beta follows a push, not the clock (31 December 2026, `claude/beta-suit-main`)

- Seen: `beta.yml` was to run every hour at :17. GitHub started none of its first four hours (14:17 to 17:17 UTC); only the runs asked by hand worked. GitHub's documentation says that a schedule can be late or dropped, and the other scheduled workflow of this repository, set at 08:00 UTC on 26 December, ran at 14:38.
- Done: a push that changes the site on `main` starts the merge. It waits until an hour after `beta` last moved, so that Vercel bills one build an hour at most, and takes everything that came meanwhile. The schedule stays as a net.
- To verify: the first run that a push starts.

# Charts in the assistant's answers, and the conversations it keeps: the server half (31 December 2026, `claude/assistant-semaine`)

- Question (owner): an interactive chart when the question suits one, and one's past conversations on the side as at OpenAI. The pages are on `claude/agent-ia-et-mcp` (PR 654); a Deploy runs from main alone.
- Charts: drawn from the rows a tool read, none of their figures written by the model. The rankings of players take a first round and a least number of minutes.
- Conversations: kept by the account when an answer ends (migration 011, two new tables), 200 at most, listed, opened and deleted through the account API; they leave with the account and are in its export. Without a name given by the page, nothing is kept.
- To put online: a whole Deploy, then the page on the beta. The other way round, the assistant refuses every question.

# The assistant's week, counted in what it costs (31 December 2026, `claude/assistant-semaine`)

- Question (owner): a weekly limit as at OpenAI or Anthropic, counted in the cost of use and not in questions, with a circle that shows the share used.
- Done: the account's week starts on Monday (UTC). Each answer adds what its tokens cost at the model's price; an open question holds an ordinary one's cost, so that several sent together do not pass as one; a failed one costs nothing, five times a day at most.
- Amounts (owner, 31 December): a dollar a month in Plus and three in Pro, so $0.23 and $0.69 a week, about 25 and 75 ordinary questions ($9.17 for 1,000, measured on 25 December). One line each in `dashboard/shared/assistant-plans.js`.
- The site is told a share and a day, never an amount.
- Migration `010_assistant_cost.sql`: one column with a default, on a table that only the beta fills.
- To put online: a whole Deploy. Until the beta's page follows, it shows no count.

# The waiting signs come from Dot Matrix (31 December 2026, `claude/loaders-dotmatrix`)

- Question (owner): for the assistant and any other loader of the site, those of https://dotmatrix.zzzzshawn.cloud only.
- Done: one component, `DotLoader.jsx`. Their « Twin Orbit » for a page that opens (it replaces the logo that breathed, and its game of the mouse); their « Core Spiral » in the buttons that turned (fantasy, account) and before the blocks that only said « Chargement… ». The assistant's own is on `claude/loaders-assistant`.
- Brought in as plain CSS, 25 dots that change opacity alone: their React version draws again at each step, and the JavaScript budget has some 300 bytes left. Same timings, same order of the dots. Still without motion under `prefers-reduced-motion`.
- Their licence is their own: a product may use them, nobody may offer them again as components. The notice stays in `DotLoader.module.css`.
- Not touched: the grey shapes of the pages (skeletons), which Dot Matrix does not have, and the dots of a live match, which are no wait.
- Fixed on the way: under the mouse, « Actualiser » of the fantasy page was dark on dark.

# The assistant and the MCP server (25 to 30 December 2026, `claude/agent-ia-et-mcp`)

## Goal
A reader asks Agonetic's data in their own words: on the site (assistant, a paid plan), or in the Claude, ChatGPT or Gemini they already use (plugin, any account).

## Decisions
- One folder, `backend/assistant`: twelve reading tools shared by two functions, so that the site goes on when either stops.
- A tool reads the public API with a pass at the reader's own level: the gate refuses it what it refuses a browser.
- Quotas in one file, `dashboard/shared/assistant-plans.js`: 50 questions a month in Plus, 150 in Pro, none for a free account; the MCP server for every account, more calls as the plan rises.
- The plugin holds no code and no key: the server's address, a skill, a listing (`plugins/`). The person signs in with their account, on Neon Auth's OAuth server, and agrees on `/autoriser`.
- Conversations are kept in the account since 31 December (entry above); before, counts alone.
- Left out of every tool: odds, market values, contracts, football-data.co.uk's archives. The MCP server also drops what a licence does not let us redistribute.
- Off by default: two SSM switches, two site variables, and Neon Auth's OAuth server. Merging changes nothing for visitors.
- The new pages went over the site's JavaScript budget. The build copies a small module into every chunk that needs it, so three of them (a shot's reading, a league's docked points, the leagues with a table) are named in `src/shared-modules.js`, and `shared/inplay.js`, needed by live matches alone, no longer is: the site's total is 7 KB under its budget with the new pages in it.

## Checks
Suites of the three parts, a production build of the site with both on, fifty questions read by eye on three models (`eval/`), and the whole sign-in of an application on one machine: a real OAuth server, a real MCP client, free, Plus and Pro accounts (`tests/e2e/accounts/plugin.e2e.mjs`). Nothing has met AWS, Neon's own OAuth server nor a store.

## Next
`backend/assistant/DEPLOYMENT.md` then `plugins/README.md`: the Anthropic key and its cap, PitchAPI's written agreement before the MCP server opens, Neon's OAuth server, the stores.

# The assistant's server, switched off (31 December 2026, `claude/assistant-serveur`)

- Choice (owner, 31 Dec, on a card): the assistant goes on the private beta first, on the same AWS, invisible on the public site. A Deploy runs from main alone, so its server half comes to main without the pages; these, the plugins and their notes stay on `claude/agent-ia-et-mcp` (PR 654).
- In it: `backend/assistant` (assistant and MCP server), the account's counts and keys (migrations 006 and 008, four new tables), `account-ai.yaml` and its step of the Deploy.
- Off by default: without `/vega/v2/assistant-deploy` and `/vega/v2/mcp-deploy`, a Deploy adds the four empty tables and no function. The steps to open are in `backend/assistant/DEPLOYMENT.md`; on the beta, `ASSISTANT_API_ORIGIN` goes to the branch `beta` alone.
- The site reads the same answers as before. What the assistant asks more of the read API is asked for by name: `playedFor` and `measured` (players), `team=club` (search). A player's full page gains one field, `teamIsNational`, which no page reads.
- To put online: a whole Deploy, which stops the worker and the backfill during its migrations. Not during matches, nor between 01:00 and 02:30 UTC.

# A private beta of the site (31 December 2026, `claude/beta-privee`)

- Question (owner): the public version on app.agonetic.com, and a beta where the code of future versions goes, for us alone. Fixes and speed go straight to the public site and the beta follows; a new design, the assistant or the MCP go to the beta first.
- Done: the branch `beta`, built by Vercel and shown on beta.agonetic.com. `beta.yml` merges `main` into it each hour. How to put work there: AGENTS.md, « The beta ».
- Access: Vercel's own protection covers a domain tied to a branch. Without its cookie every address answers a redirect to its sign-in: pages, texts, images and API (read in a browser, cookies left out). A read-only seat of the team is enough to enter.
- Payments: the proposal said « test mode ». They are refused instead: Stripe's key lives in the account API on AWS, which the beta shares with the public site, so a purchase there would have charged a real card.
- Vercel, branch `beta` only: `VEGA_PAYWALL=on` (the locks of the public site), `VERCEL_PREVIEW_FEEDBACK_ENABLED=0` (no toolbar). Neon Auth trusts the new address. The feedback button is hidden there: its mail settings are production's alone.
- Trap: `beta` points at a commit Vercel has never seen, always a merge commit. The same commit on two branches is built for the first alone.

# A player's page in one light answer (30 December 2026, `claude/player-pages`)

- Question (owner, 29 and 30 Dec): every page in 2 to 3 s at most, whatever the crowd; then test live matches, clubs and players. A simulation said that live matches and clubs hold, and that more than one player's page in two would miss a block.
- Why: a player's page reads eight to ten addresses, 0.8 to 2 s of the read API. The two heaviest were hidden: his club's calendar, and each season before in which he played for his country, read whole for one line of his caps.
- Done as for finished matches (29 Dec): the calculator has all the answers made once and keeps them in one row (`agg.player_pages`, migration 316); the page and its server take each read from it. What it was made from is written beside it in one line and compared at each read: when anything moved, the page is read as before. A player's page is never older than it was.
- For the 3,000 best ranked of the main competitions, season in progress. The others, and past seasons, as before.
- Checked in a real browser on four players, computer and phone: the same text, one request instead of six or seven.
- Traps: the distribution hands on to `/api/ops/*` only the parameters it names, so the worker's `season` had to be added there: every test passed without it, a reviewer saw it. A local site shows what is online only with `VEGA_PAYWALL=preview` and the free plan; a `.next` kept from another build shows the former pages.
- Not done: the list of the players of his position (0.1 to 0.2 s, shared by players of clubs of one level).
- To put online: a full Deploy, outside matches and the night's computations. The site can go before or after it.

# Sixteen tables nobody reads go (30 December 2026, `claude/drop-unread-tables`)

- Question (owner, 29 Dec): « now that we precompute each page in a way some table might become obsolete no ? ». No: a kept page is made from the tables and made again when they change. The search found sixteen others, unread before that already. His choice the same day: remove them after the crowd test, shown before it goes online.
- Gone (migration 310): the old indices, roles, similarities, club levels, squad profiles, game states, first Ballon d'Or list and projections, plus two tables the night's computations still filled, `player_power_roles` and `player_opta_xmetrics`, with their two unused views. About 370 MB of 57 GB: tidier, neither faster nor cheaper.
- Stays: the `levels` line of `agg.calc_runs` (without it every night would compute every season again) and the source rows (`core.opta_player_xmetrics`, read by the goalkeepers' page).
- Checked in production on 29 Dec by PostgreSQL's own counters. Trap: the restore test of 28 Dec read 180 tables whole, so `last_seq_scan` makes an abandoned table look used; the index reads and the code decide.
- Tried on a full schema with 4 connections always reading players and clubs: no read slower than usual (406 ms for a 400 ms read), the drop waited 4 s for a gap.
- To put online: a full Deploy, which stops the collection and the live for some ten minutes. Not during matches, nor between 01:00 and 02:30 UTC (the night's computations).

# Official points, and words cut on the home and the players' page (30 December 2026, `claude/points-et-defauts-20261230`)

- What sums up a club in one line (search result, share image) counts one league, that of the club's page (`services/club-league.js`). Every competition was added under its name: Arsenal had « 49 points » in the Premier League for 38. The season report keeps every competition, says so, and turns none of it into points.
- Points a league took: its official table alone knows them. The title race, the winning streak and « Forme en championnat » take them off (`services/points-deducted.js`). Without that table, no figure rather than the points won.
- The players' bar keeps its line, its order and its pills. The league's name comes first: short of room, « Filtres avancés » becomes « Filtres », then its symbol. Under 1140 px in French (1210 in English, 1280 in German) the bar and the search take a second line, as on the clubs' board. A tab added or renamed asks for new widths (`NARROW` in `directory-board-styles.js`), measured with letters at their true width and a scroll bar.
- A followed player's line leaves out what does not fit: cut, « 65′ » read « 6 ».
- Weight: the leagues with an official table are listed in the schedule's own module, ids alone. The same 0.4 KB in a module that other pages share added 2 to 16 KB to the site's total: the build copies it, or groups the code another way.
- Left as it is: the API ranks the race's six clubs on the points they won. Southampton, four points docked, is shown sixth and is tenth.

# A Team of the Round made without data is taken away (30 December 2026, `claude/equipes-journee-20261230`)

- Seen in production: matchdays 8 to 18 of Germany's 3. Liga each show an eleven graded on goals alone. The source had filled those matches with zeros; since 23 December nobody is graded there, but a closed round was never rewritten.
- Decision taken: a team made without data is not a published result to keep. Every other one still never changes.
- Rule (FAILURE_MODES.md §100): fewer than 80 % of the round's matches graded today, and players from the others. Read on the 1,033 published teams, it takes those eleven and no other. The share alone would also take two teams of Brazil's Serie B, made from graded matches.
- A team comes back by itself if the data does, and the night's task starts for it in every region. The Player of the Season race beside it is made again, and a club's possible minutes are now those of its graded matches: the race was to empty at matchday 19, in January.
- The « Joueurs » tab says there is no team with the sentence the overview already had.
- To put online: a Deploy (migration 309, online), with #982 or before it. After it, data back before this change is in place would leave the false teams.

# Tables write the clubs' usual names (30 December 2026, `claude/noms-courts-clubs-20261230`)

- romain, on a match's table: « plutôt mettre ESTAC Troyes et AJA Auxerre enfin faire comme c'est fait sur les classement google ». Google's own Ligue 1 table, read that day, writes « Troyes » and « Auxerre »: that is the rule.
- `clubLabel` already did it for the home page and the calendar. The standings, projections, cups, brackets, archived seasons, the clubs' ranking and the club page's two tables now use it too, with the full name on hover. `shortClub` is gone. Titles and the club's own page keep the full name.
- Every page downloads that file and the size budget is nearly used up: the rules do most of the work, a line is only for a name they leave wrong. The first draft, one line a club, was 4.6 KB over.
- Checked on the names of the tables the API serves: no two clubs of one league under one label. In national cups a few amateur clubs still share one (Rayo Majadahonda, Kolding, Roeselare, Vilkhivtsi, Excelsior).

# The legal pages without the former look (29 December 2026, `claude/legal-pages-design`)

- Goal (owner, 29 Dec, listing the terms of sale by region, the terms of use, the privacy page, `/retractation` and the presentation site's legal notice): « leurs design est basé sur vegasport refait les [...] simple epuré et classe ».
- Decision: the night banner with its pitches, EB Garamond, the asterisk, the icons, the pills, the blue links and the framed tables go. Title, key points and text start on one vertical axis, in Inter; the margin on its left holds the date, the regional versions and the Sommaire; a dot of the logo marks the current one. `/retractation` keeps its sentence (his choice of 24 December) and takes the same head, with square fields and button.
- The words are the same, compared page by page in French, English and Russian. The links to the other texts moved from the banner to the end of the page. The marks the confirmation e-mail reads (`backend/account/src/mails.mjs`) stay.
- Same layout on agonetic.com's three static pages, in Geist (`Agonetic-Business`, branch of the same name).
- Next: the owner's go-ahead on the screenshots, then the two merges. `/offres` and the locks (`PlanGate`) still use EB Garamond.

---

# The choices of « Attaquer ou défendre » on a phone (29 December 2026, `claude/selecteurs-telephone`)

- Seen by hugo on his iPhone: « ce design ça va pas c'est degeulasse ». Two bars as wide as the screen, one above the other, their choices packed on the left and the rest empty.
- The two teams share one bar in equal halves, with their crests. A long name takes a second line. « Championnat / Coupe » is a setting: it moves beside the minute and the score, as « Type de match ».
- The empty end came from a rule common to the tools: on a phone the bar was widened, its choices were not. They now fill it in « Pépites », « Styles de jeu » and « Précision » too.

# What each plan opens (29 December 2026, `claude/offres-xgstat`)

- hugo, not signed in: « i have access to 90% of the website so it doesnt incite people on to take subscirptions ». Checked: 56 tabs of 60 were free, and a free account opened nothing more. He asked for xG Stat's way of limiting, and chose the split on a card: the season's figures and percentiles free, digging is Plus, recruiting and exports are Pro.
- The figures were in public reads, so a lock alone would have protected nothing. Six reads now have a public half and `depth=full`, refused at the edge below Plus. The two lists the site keeps are refused by the site. What the browser works out from public facts is hidden only, and said so (docs/COMPTES_SITE.md, section 16).
- A free account now has a reason to exist: favourites, three lists, and one match's whole analysis a week, which its pass names.
- Each lock is on the block, in place, with its name and its plan. A line at the foot of a page counts what is free and what is not.
- To put online: the site, then a Deploy of `all` right after (backend/account/DEPLOYMENT.md, section 6).

# League results, match previews and the periods of shots (29 December 2026)

## Decisions
- The calendar needs a match sheet. A gap in a table alone proves neither the opponent nor the date. On a standings read, apply a reviewed result only when the edition, identities and both teams' complete outstanding records still match. Leave a moved or disputed fixture alone.
- Restore the openings in Armenia and Bulgaria. Count Gandzasar–Syunik once. Keep the existing Tenerife–Andorra link and the 2–2 result confirmed by the federation. AS Marsa–Étoile is awaiting a replay. Do not count the annulled 1–0. The evidence links travel with each decision in `reviewed_league_results.json`.
- Previews use the competition's published table, including deductions. Compare expected points on a single basis across the league while older calculations catch up.
- A late shot file may lack the period even when the action is on file. A clock by itself cannot separate second-half stoppage time from extra time. Look for an unambiguous action in the same match.

## Verification
- Replay each affected table twice and compare every club, match and public link. Exact tie orders are valid only for the published records that support them. Retain the current relative order where sources disagree.
- Start the worker with `--mode repair-missing-shot-periods --provider-key <Opta match> --dry-run`. Compare the proposed counts by period with the source actions. Replace `--dry-run` with `--at-most <confirmed count>` to apply. A second preview should find no remaining supported changes. Omitting the key on a dry run checks all seasons.

# Two match sections that say what they mean (29 December 2026, `claude/marche-et-banc`)

## Goal
The owner did not understand « Agonetic et le marché » nor « Banc de touche » on a match page. Each opens with its answer in one sentence.

## Decisions
- No match has odds in production, so « Agonetic et le marché » compared our forecast with dashes. On a finished match it becomes « Prévu et réel »: the forecast beside what happened, and what each goal changed.
- Before a match the block without odds is gone: it said again the forecast shown above it. The owner chose the free odds the same day (read every other night): where they exist, « Agonetic face aux bookmakers » says in one sentence whom we rate higher, with both chances side by side, then the prices and the date they were read.
- Typing odds by hand is gone, and so is our « cote juste »: a chance in per cent says the same thing and is understood.
- « Banc de touche » becomes « Attaquer ou défendre »: the advice first, then each choice compared, then the settings. « Fermer » is now « Défendre ».

## Next
Merge: the owner said yes to the captures on 29 December. Site only, no Deploy. The odds themselves come with their own Deploy.

# The e-mails get the brand's look (29 December 2026, `claude/email-design`)

## Goal
The owner found the e-mails plain: a logo, a better design, and a word that says not to reply.

## Decisions
- One page for every e-mail a visitor gets (`dashboard/shared/mail-page.js`): codes, subscription, receipt of a withdrawal.
- The first design (a band of dots, a card, plates, a pill button) was turned down by the owner: « too roundish ai sloppy ». They asked for something « épuré »: white page, logo, thin lines, a square button, no box.
- The symbol is a picture with its night behind: an app that turns the colours round cannot make it vanish. The name is text.
- The sender is `noreply@agonetic.com`, and each e-mail gives `support@agonetic.com`. A subscriber's answer still reaches support, for a withdrawal may be written that way.
- The code stays in the subject, to be read from a notification.

## Next
Merge, then a Deploy (`all`): the site must serve the symbol before the e-mails ask for it.

# The sign-in e-mails leave from our own sender (28 December 2026, `claude/sign-in-mails`)

## Goal
Codes and reset links come from Agonetic Sport, in the site's language, and we know when one does not leave.

## Decisions
- Neon keeps making the codes; its webhook asks the account API to send them (`backend/account/src/auth-mails.mjs`). Not the site: it stands behind its own firewall and has no alarm.
- Same layout as the subscription e-mails, with the code in large. The code is in the subject, to be read from a notification.
- The owner stays on Resend's free plan (100 e-mails a day) for now: an alarm at 80, another when a code is refused.
- Neon's webhook has no language: the site adds its own after the browser's name it forwards.
- Resend's two settings no longer depend on Stripe's: selling can stop without stopping the codes.

## Next
Merge, Deploy, then Neon's webhook, in that order: `backend/account/DEPLOYMENT.md` section 8.

# What each plan opens, and paying for it (24 December 2026, `claude/paywall-offres`)

## Goal
Free, Plus and Pro open different blocks of the site, and a person can buy, change and leave a plan through Stripe.

## Decisions
- One grid (`dashboard/shared/plan-access.js`) for the site, the gate and the plans page.
- The gate runs at CloudFront before the cache, so a reserved answer stays cached once for everyone and is refused without a pass.
- Off by default twice: `VEGA_PAYWALL` (site) and `/vega/v2/paywall` (edge). Merging changes nothing for visitors.
- Kept from the example (xGStat): breadth is free, depth is paid, and a lock shows what is behind it. No blurred figures: a locked read is not sent.
- A paid figure is refused by a server (edge or site), never only hidden: `docs/COMPTES_SITE.md` section 14.
- Stripe holds the card, the invoices and the consent; our base holds the customer id, the plan, its status and its end.
- Every event reads the subscription again at Stripe, so their order does not matter.
- A changed plan goes through the portal, never a second checkout.

## Checks
Account suite on PostgreSQL 16, site suite, E2E phase `paywall` (12 steps). Stripe is a stand-in: its real test mode has not been met yet. The CloudFront function was compared with `gate.mjs` in njs, not on AWS.

## Next
The review of the grid, then `backend/account/DEPLOYMENT.md` section 7 in Stripe's test mode.

# WORKLOG — Lot 7: Club Elo v2 (`E8`) & `forecast-v4` (`F4`) (`feat/lot7-elo-v2-forecast-v4`)

## Goal
Wire the two largest RDS-proven, zero-migration model upgrades live in production:
1. **Club Elo v2 (`E8`)** in `elo_v2.py` + `power.py`: zero-bias normalized goal-margin multiplier + strictly causal per-league pooled home advantage.
2. **`forecast-v4` (`F4`)** in `forecast.py`: L2-regularized (`ridge=1.50`) xG-blended Attack/Defense (`0.45 goals + 0.55 xG`, integer-goal Dixon-Coles `rho`) combined in a 50/50 geometric hybrid with Elo Poisson rates, aligned across match forecasts and season projections (`simulate` / `simulate_cup`).

## Constraints
- Isolated worktree `/home/romai/Perso/Vega/.claude/worktrees/lot7-elo-v2-forecast-v4` (main checkout untouched).
- Zero SQL schema migrations (`cs.competition_id` already in `power.ELO_MATCHES`, `sh.xg`/`sa.xg` already in `forecast.FITTED`, all columns already present in `agg.match_forecasts`).
- Preserve exact zero-sum Elo conservation, neutral-ground symmetry, legacy `margin=False, pooled_home=False` opt-out, `simulate()` bit-for-bit parity with `_replays()`, and numpy-lazy `probable`/`power` imports.
- Zero AWS infra/cost changes (billing observation window active).

## Key Decisions & RDS OOS Evidence
- **Club Elo v2 (`E8`, read-only RDS walk-forward OOS on 79,974 club matches 2023–2026, warmup 2021–2022 margin normalizer `a=-1.7686, b=0.6031, lam=0.5`, pooled home `prior=250` clamped `[15, 115]`)**:
  - OOS RPS: `0.215688 -> 0.213998` (`-0.001690`, 3.8× larger than Lot 6 Davidson `nu` gain).
  - OOS 1X2 Log-Loss: `1.022822 -> 1.018176` (`-0.004646`); Binary Brier: `0.170137 -> 0.167693`.
  - High-favorite calibration `cal_75`: `1.0099` (zero drift).
  - Global inter-season regression (`E5`) explicitly rejected (`+0.0136` RPS OOS).
- **`forecast-v4` (`F4`, read-only RDS fresh 30-day rolling OOS across 3 cutoffs: Oct 2025, Jan 2026, Mar 2026, `n=5,519` matches)**:
  - Live `forecast-v3` (`ridge=0.05`, goals-only) overfit goal rates (`Goal LL 2.96410` vs Elo `2.96010`; `O/U 2.5 0.69721` vs Elo `0.69058`).
  - `F4` (`ridge=1.50` + `0.45 goals + 0.55 xG` + 50/50 geometric Elo × A/D hybrid) beats live `forecast-v3` on every metric: RPS `0.208255 -> 0.207497` (`-0.000758`), 1X2 LL `1.010756 -> 1.006193` (`-0.004563`), Goal Poisson LL `2.96410 -> 2.93123` (`-0.03287`), O/U 2.5 LL `0.69721 -> 0.67865` (`-0.01856`; `-0.0295` in international club cups).

## Progress
- Red-first tests written (`backend/tests/test_lot7_elo_v2_and_forecast_v4.py`), verified RED, implemented in `elo_v2.py`, `power.py`, `forecast.py`, verified GREEN locally (78 unit tests passing).

## Next Action
Commit, push, open PR, wait for full GitHub Actions PG 18 CI green, squash-merge into `main`, and verify live AWS deployment.

# Terms of sale by region (24 December 2026, `claude/cgv-par-region`)

- Goal (user, 24 Dec): bring the terms of sale and the other legal pages up to date for the paid plans, with a European version (14-day withdrawal etc.), so that each region has a version valid there.
- Decision: one commercial rule everywhere (14 days to withdraw, online; immediate access on request, the part used stays due, never trial days; cancel any time from « Mon compte », effect at the end of the paid period; 30 days' notice of a price change). Four versions, picked from the buyer's country (`src/content/legal-regions.js`): Europe (French, binding, `/conditions-generales-de-vente`), United Kingdom, United States, other countries (English, binding, under `/conditions-generales-de-vente/…`). A « Version » switcher on each.
- Law checked at its sources (EUR-Lex, legislation.gov.uk) or concordant summaries where the source refused automated reads (Légifrance, leginfo): EU online withdrawal function (Directive 2023/2673, from 19 June 2026; France: ordonnance 2026-2, décret 2026-3), UK subscription rules from 1 January 2027 (DMCC Act 2024, SI 2026/1275), California's automatic renewal law as amended from 1 July 2025. ODR platform closed: no link.
- Also: privacy page (Stripe, subscription data, withdrawal declarations), terms of use (paid plans exist), facts of « En bref » in 8 languages; the proxy now serves the three new addresses (without it they fell to the app shell).
- Requirements for the payment page (consent sentence in 8 languages, summary next to the button, `/retractation`, reminder emails): `/mnt/project-files/pages-legales/regions/paiement-exigences.md`, sent to the paywall thread (PR 614), which builds `/retractation`.
- Validated locally: `tests/legal-regions.test.mjs` and `tests/e2e/legal-regions.e2e.mjs` red on `main` (23 of 30 e2e checks failed), green on the branch (30 of 30); unit suite 1,533 passing (the 3 known Node 22 perf tests aside).
- Open: owner fields (prices, company number, VAT, mediator, publisher), and the points for a lawyer listed in the PR.

# React error 418 on the entity pages (9 December 2026, `claude/hydration-418`)

- Goal (user, 9 Dec): find and fix React error 418 on a player's, a club's and a match's page in production (24 loads of 24 at 16:15 UTC).
- Cause: `usePhoneTab` called a page an entity's page from `usePathname()`. Vercel renders a static page with the internal path (`/loc/<lang>/joueurs/e/<id>`): top bar served « detail » with the back link. The browser's path is the public one and the query is read after mount: first render « tab root ». `next start` renders with the public path, so nothing showed locally.
- Decision: the entity route says it has an id (`Providers entity`, `EntityRouteContext`); `usePhoneTab` reads that until the query is known. No visual change on Vercel; with `next start` the back link is now served instead of arriving after mount.
- New tool: `tests/e2e/support/vercel-mode-server.cjs` serves a build as Vercel runs it (the matched internal path, no proxy); `tests/e2e/entity-hydration.e2e.mjs` uses it.
- Validated locally: the test red on `main` (2 of 10), green on the fix (10 of 10, three runs); 0 error on 32 loads served as Vercel serves them (12 of 12 before); unit tests and `mobile-app-shell.e2e.mjs` fail the same before and after (9 of 1,490; M11 and M14). Evidence: `~/Agents/claude-runs/vega-hydration-418-20261209/EVIDENCE.md`.
- Shipped: pushed to `main` (`fc857876c7`) at 17:45 UTC, deployed by Vercel. Verified in production at 17:59 UTC: 0 error 418 on 48 loads (a player's, a club's, a match's page, a player with a season, the directory; 24 of 24 before); bar served « detail » with the back link on a player's page, « tab root » on the directory. Chromium only.
- Found, not fixed: with `next start` the home breaks after a link from a player's page (« reading 'competitions' » of null, 11 loads of 12, before the fix as after); not seen in production on 6 loads.
- Linear: not consulted (the user's rule for this repository's folder).
- Next action: none for this defect.

# The new models reviewed (10 December 2026): forecast readers and league levels

## Goal
The user, 10 Dec: « Normalement j'ai modifié le smodèle , tu peux continuer à travailler dessus si jamais tu vois des incohérences dans les nouveaux modèles de vega », then « Tu peux pousser ce que tu trouves ». Review the models now on main (`de937b0a98`), fix what is inconsistent, push it.

## Fixed: a forecast read everywhere as it was published (`claude/forecast-v4-consumers`, FAILURE_MODES § 92)
- Since `forecast-v3`/`v4` a club match's forecast is the Elo × Attack/Defense hybrid with the A/D fit's ρ, but `agg.forecast_models` stores the Elo's coefficients and ρ only, and every reader rebuilt a forecast from them.
- Measured in production, read-only (10 Dec, 39 matches to come): the kick-off point of `/api/forecasts/live` against the published forecast, home win 3.4 pt apart on average, over 5 pt on 10 matches, 15.3 pt at most. The confirmed-line-up forecast dropped the A/D half. The grid's ρ mismatch is latent (both ρ are −0.03 today).
- Fix: migration 231 (`-- vega:online`; 227–230 are taken by the open PRs #489–#492) adds `agg.match_forecast_terms` (ρ of the grid, home and away scale = hybrid ÷ Elo expected goals, the forecast's model) and `api.match_forecast_terms`; `forecast.match_terms` / `forecast.forecast_with`; the line-up forecast, the kept forecast's ρ, `/api/forecasts/live` and `/api/forecasts/match` start from them. No model changes. The table names a match without a foreign key: 141's archive guard, `snapshot.LAPSING`, `open_matchday_restore`, `test_deploy_migrations.ADDED`.
- Verified locally (PostgreSQL 18.6, Node 24): red before the code then green (`test_forecast_terms` 4, `forecast-terms.test.mjs` 7 with the seeded-base check, `test_models` 79); full Python suite still running at the push (1,290 passed; the wiring test that read `refresh`'s old text adapted; a cleanup that ran out of locks alongside the API suite, 24 of 24 alone); API suite on the base 587 of 589 alongside it, the two failures explained and rerun green. Computed with production's in-play model: the kick-off point 0.37 pt from the published home win on average (3.42 today). Evidence: `docs/calculs/09-audit-2026-11/evidence/forecast-terms/`.

## Fixed: a league's level at the start of its season (`claude/league-level-season-start`, L0-8)
- `agg.league_levels.level` was the mean of the clubs seen in the league's latest season: two clubs on a new season's first match (+135 Elo in the reviewer's example). Production, 10 Dec: NB I and Irish Premier read on 2 clubs (12 and 10 the season before); the season's row, read first by Score Vega and the Ballon d'Or, carried the same.
- Fix: a latest season stands for the league once its clubs seen are 75 % of the previous season's or have played 4 league matches each on average; until then the previous season's clubs at their strengths now, and the season's row says the same without an opening level. No migration.
- Verified locally: tests red before the code then green (module 11 of 11 on the base; the database test red on main's code); the suites that read league levels on the base, 370 passed, 1 skipped (a variable CI does not set). Evidence: `docs/calculs/09-audit-2026-11/evidence/league-level-season-start/`.

## Found, not changed (for the user's decision; several overlap open PRs #458, #479, #492)
- Forecast lane: the in-play model is fitted on Elo-only rates; cup brackets, domestic cups and the Nations League are replayed with the Elo alone; `evaluate_forecast.py backtest` replays the Elo-only model; in a made-up world the A/D half gives back 65 % of a gap between two leagues against 99 % inside one (no league levels in it), not checked on real results.
- Score Vega v11 / Ballon d'Or v3 / League Levels (two reviewers' reports, re-run by the coordinator): the keeper's Fisher prior and four blocks never run (live value 0.746× the documented one in the example); no continuous 24-month window; Ballon d'Or stakes and τ differ from the method document; the prior-season league context has two holes (women's own-Elo fallback, provisional leagues dropped); League Levels v5 has no call site.

## Coordination
Linear: skipped (the user's rule for this folder; Vega's own workspace is not connected). GitHub checked instead: no open PR or issue covers the forecast readers or `current_league_means`; #458 and #479 touch `level.py`, `award.py`, `power.py` elsewhere.

## Shipped
- Merged 10 Dec: #493 (`3a5a3d11ad`), #494 (`709c68d253`), squashed; both PRs' CI green. Deploy run 48454445585 on `709c68d253` (components auto → all, migration 231 applied), success at 02:24 UTC.
- Verified in production, 60 matches of 10–11 Dec, the same fixtures read before and after: kick-off point of `/api/forecasts/live` against the published home win, 3.3 pt on average and 15.2 at most at 02:12 UTC (before), 0.4 and 0.4 at 02:26 UTC (after); the live expected goals equal the published ones on 60 of 60. Evidence: `prod_live_check-*-deploy-2026-12-10.out` in the forecast-terms evidence folder.
- Not verified yet: the terms table fills at the worker's next forecast refresh (the grid's ρ and the line-up forecast use it; both ρ are −0.03 today, so no public read tells them apart); NB I and Irish Premier still read on 2 clubs at 02:27 UTC, until the worker's next Elo pass.

## Next Action
Recheck `/api/rankings/leagues` after the worker's next daily pass (NB I 12 clubs, Irish Premier 10, with `prod_league_cohorts.py`); then the user's choice among the findings not changed.

# Zero-cost polish pass (10 December 2026, `claude/polish-next-20261210`)

- Goal (user, 10 Dec): work through the improvements that add no hosting cost: the language a visitor gets, search-engine pages, keyboard focus, useless files; keep the repository public (user's answer « Rester public »: secret scanning and push protection enabled the same day).
- Constraints: nothing that raises the RDS/AWS bill; a visual change waits for the user's validation (keyboard focus is on its own branch, `claude/focus-20261210`, not in this one); no push without the user's go; Linear not consulted (the user's rule for this folder).
- Language. A first visit follows the browser's `Accept-Language` before the address's country, where the request is hosted (`x-vercel-id` or a country header). A cookie nobody chose is corrected on the proxy's word (`vega.lang.ask`, 5 min) by one reload, writing the cookie only (an adoption is not a choice); a stored choice whose cookie was lost comes back the same way. Decision: never compare with `navigator.languages` in the page.
- Server renders write numbers and dates in the page's language: the i18n engine reads the language of the page being rendered from the provider's context (an English `/joueurs` was served « 84,1 » and drawn « 84.1 »: React #418 on every load in production). An AsyncLocalStorage version lost the language in streamed parts and was dropped.
- Search engines. `/competitions?id=` and `/nations?id=` (the id alone) are static pages with their own title, description and canonical; an address asking for more keeps the directory's page. The server's catalogue is the page's (`seo-listing.js`): the sitemap lists 123 competitions of the manifest's 145; titles name what the page draws and promise standings only where there is a table. Non-French listing pages carry their language's details pack (+36–44 KB gzip): the server keeps a pack once any page used it.
- Fixed on the way: the home (and a player's or club's page) reached by a soft navigation from the legal pages, the Wiki or a 404 showed « Chargement impossible » until the manifest arrived (production: 7–12 loads of 12); « Vega Elo NaN » on unranked nations; a competition's title written into the next page's tab; the privacy table lacked 15 browser keys (text to be reread by its owner).
- Validated at `a722539459` on one production build (next start and the Vercel-mode server): unit 1,511 tests, main's 9 failures only (run without the build's environment variables); listing-seo 16/16, render-language 5/5, home-soft-navigation 25/25, entity-hydration 10/10, directory-hydration 11/11 (WebKit not installed: 4 skipped), i18n 30/31 (X1b: CloudFront images refused to 127.0.0.1). Evidence: `~/Agents/claude-runs/vega-polish-20261210/final-a722539459/`.
- Known limits, not fixed: one address serves the 8 languages, so Google indexes the English rendering only (hreflang needs a URL per language: the user's decision); 6 competitions where the standings wording and the page's data-driven table disagree; teams of the past keep their English name in 6 languages; a server-side guard so a page without its own details pack never uses another's (main has no such page today).
- Next action: the user's go to push to `main`, and their review of the keyboard-focus contact sheets.

# Hyphenated seasons refused by the Read API (15 December 2026, `claude/season-dash-20261215`)

- Goal (user, 15 Dec): after a survey of what to improve (« Qu'est ce qu'on peut améliorer sur Vega ? »), « Oui, corrige » on the season format the API refuses.
- Cause: the manifest names a two-year season « 2026-2027 » on 77 of its 145 competitions (the provider's form) and files it under the site's « 2026/2027 ». `seasonLabel` (`model.js`) turned « 2026 » into « 2026/2027 » but left « 2026-2027 » as it was; the Read API's strict routes take « 2026/2027 » only.
- Seen in production, 15 Dec: `/api/rankings/rounds` answered 400 on a league's page (39 current competitions hold closed rounds under the slash form: 12 leagues by name, the rest cups and continental competitions); `/api/read/club?detail=preview` answered 400 twice on a match's page; a league's fates and season projection were never asked (their hooks wait for « YYYY/YYYY »), while projections exist for PrvaLiga, Ukrainian Premier League and Women's Super League and fates for 18 leagues' previous season; a past hyphenated season was taken for the current one.
- Fix: `seasonLabel` files « YYYY-YYYY » under « YYYY/YYYY »; the rounds' and fates' reads name the site's season themselves (`roundsUrl`, `fatesUrl`). Site only: no API change, no backend deploy. The season picker still shows the provider's form (`String(season)`), so nothing changes on screen besides the blocks that now load. The two services were formatted first in their own commit (the CI checks Prettier on every site file a pull request touches).
- Validated locally: `tests/season-dashed.test.mjs` red before the code, 5 of 5 after; unit suite 1,265 of 1,265 on Node 24 (on Node 22 three tests of `perf-navigation-and-ssr` are cancelled, on main's code too). Browser, the local dev server reading production's API against production itself, 7 pages: Azerbaijan Premier, Ukrainian Premier League and Women's Super League draw the Team of the Round and the Player of the Season (the last two their Projection too) with no season read refused (one each before); a past season no longer asks for rounds and reads its fates; a Slovenian Cup match reads its two clubs (page text 1,753 → 2,242 characters); a finished Azerbaijan Premier match, the Bundesliga's page, the players' directory and the home are unchanged. Evidence: `~/Agents/claude-runs/vega-improvements-20261215/`.
- Known, not changed: a league without a projection now answers 404 to that read as any other league does (57 of the 60 whose latest season is hyphenated); `MatchPreview`'s stakes card hands the match's own season to `useSeasonProjection`, so a « 2026 » or « 2026-2027 » league has no projection there (`services/forecasts.js` and `MatchPreview.jsx` left untouched: 335 and 583 lines of formatting); the layout shift measured on a league's page (0.54 on the Bundesliga's) is not treated here.
- Linear: not consulted (the user's rule for this folder).
- Shipping: pull request VegaInteligence/Vega-Sport#518, opened on the user's go (« Oui, pousse »); its CI was green on `93c2632b13` and it carried no Codex review. To be merged on the user's second go (« Oui, fusionne ») once the run of this line's own commit is green.
- Next action: after the merge, the same three leagues' pages rechecked in production (reported in the session).

# Match page layout shift (15 December 2026, `claude/match-cls-20261215`)

- Goal (user, 15 Dec): « Oui, vas-y » on the match page's layout shift, announced as: measure on several kinds of match first, then hold the place of what arrives late, without changing the final appearance.
- Measured in production before (`shift.cjs`: 6 matches, a finished and an upcoming one in the Bundesliga, the Azerbaijan Premier and the Slovenian Cup; a Pixel 7 and a 1280×900 desktop; 2 loads each): first loads at 0.54–0.57 on a phone for the three upcoming matches and the finished Bundesliga one, 0.19–0.22 for the two finished matches with few data; 0.16–0.29 on desktop (good is 0.1 or less). A local production build of main reading the production API gives the same figures (0.20–0.56 and 0.16–0.30), and up to 0.69 with every API answer held back 700 ms (a first visit the CDN has not cached).
- Causes, each a block drawn late above blocks already drawn. Finished match: the leaders strip (624 px on a phone) arrives above the « minute par minute » card; that card arrives above the shots and the grades when the summary has no xG; the fifth figures tile moves the four others. Upcoming match: the preview is drawn card by card (the absents card first, the verdict then above it) and the strip (55 px on a phone, 88 on desktop) is inserted in the scoreboard. Desktop: the place of the competition's matches thread is 11 px short (76 for 87).
- Fix, site only. `services/match-reserve.js` holds the rules and the hold's time limit (4 s, after which the page goes on as before); `useResourceState` (`resources.js`) tells whether a shared read has answered. `MatchLeadersSlot.jsx` holds the leaders' place only when the summary's `coverage.playerStats` is true. `MatchPreviewHeld.jsx` draws the preview at once when its forecast, clubs and insights are in, and holds the strip's place meanwhile. `MatchDetail.jsx`: without the summary's xG, what follows the « minute par minute » card waits for the probabilities. `MatchKpis.jsx` holds the fifth tile's place. `match-analysis.css`: the panel keeps the screen's height while a section loads (the footer is not pushed) and the held places' sizes; `MatchNav.module.css`: the thread's place is 87 px. Three commits before it only format the four existing files it touches (the CI checks Prettier on touched files).
- What a place is held for was measured first (`sample.py`, 132 matches in 45 competitions): the 55 upcoming matches all have a forecast; the 64 finished matches whose summary announces the players' statistics all have players' rows, and no place is held for the 13 others; 11 of the 17 finished matches without the summary's xG have probabilities, which is why their place is not held and what follows waits instead.
- Found and corrected before the commit: (1) the preview's style card chooses its tab when first drawn, so drawing the preview before its insights opened it on the face-to-face figures instead of the profiles: the preview waits for them, and its reads all leave from the first render as before; (2) a component file loaded both with the page and with the on-demand preview pulled `MatchPlayerOpen.module.css` into an earlier stylesheet, where the global `.card` rule overrode `.cardButton`: the leaders' cards lost their side borders (1 px shorter). The shared file (`MatchReserved.jsx`) now imports nothing but React, and a test keeps it so. That cascade depends on the stylesheets' order (same specificity on both rules): not changed here.
- Validated locally: `tests/match-layout-reserve.test.mjs` red before the code, 14 of 14 after; unit suite 1,279 of 1,279 on Node 24 (main: 1,265); Prettier clean on the 9 site files touched. Stylesheets of the build: 40 of 42 byte-identical to main's, the two others differ by this change's five rules only; their order on 8 pages is production's. Browser, local production build reading the production API: 0 on a phone and 0–0.02 on desktop for the 12 cases, 0–0.021 with the 700 ms delay; once loaded, the 12 cases and every tab of two matches are identical to production (text, each block's position and size, console errors). With answers held back 6 s the places are released at 4 s and the pages end identical to production.
- Known, not changed: the broadcast strip (42 px, drawn when its code arrives; which match has a broadcaster is in a table loaded on demand) and, on a phone, the ranking line under the teams' names (15 px) still move the page, about 0.015 each; widths of 641 to 760 px, where the strip takes several rows, were not measured; a finished match without the summary's xG asks its shots once the probabilities have answered; past the 4 s limit a late block pushes the page as before (wrong for the held places: see the correction below). A local build has no visitor country, which hides the video block: the measures give it one (`COUNTRY=FR`).
- API requests (the user's question, 15 Dec: does it raise the AWS bill?): no. The branch touches no backend or infrastructure file, and a page sends the same requests as on main. Main's build and this one served side by side, the six matches, phone and desktop, 78 loads a side in four conditions (fresh, after a 5 min pause, through a local relay, the site server's own reads held back 2.5 s): 879 requests on each side, the same list on every load (`net3.cjs`, `apiproxy.cjs`). Built site: +2.6 KB of JavaScript on 4.1 MB. Seen once and not reproduced side by side: on a phone, production (main's code) cancelled 2 to 6 reads on a page and asked them again, 17 to 26 requests sent where 9 to 12 are usual; the fix's local build, at the same moment, 0 to 4 cancelled and 12 to 20 sent. Production against a local build does not tell the two versions apart, so nothing is concluded from that run; what sets it off is not known (a 5 min pause only makes the page ask the manifest and the summary again, on both versions).
- Evidence (scripts and results): `/home/romai/Agents/claude-runs/vega-improvements-20261215/match-cls/`.
- Linear: not consulted (the user's rule for this folder).
- Shipping: pull request VegaInteligence/Vega-Sport#519, opened on the user's go (« Oui, pousse »); its CI was green on `d5e712e9f9` and it carried no Codex review. To be merged on the user's second go (« Oui, fusionne ») once the run of this line's own commit is green.
- Shipped: #519 squashed to `231dc0316a` on its green CI and deployed. Production after the deploy, the same six pages, two loads each with and without the 700 ms delay: 0 to 0.043 on 23 of 24 loads, the loaded pages identical to the capture taken before the merge. The 24th load (finished Bundesliga match, phone) measured 1.143.
- Correction (same day, `claude/match-hold-20261215`). Cause of the 1.143: on that load the reads answered after more than 4 s. The 4 s limit then closed the leaders' held place (the page jumped up), and the leaders arriving 0.2 s later pushed it down again: worse than before any place was held. Reproduced with every API answer held back 5 s, the six pages, the code from before #519 / production with #519 / the correction: finished Bundesliga match 0.503 / 0.911 (1.143 on another load) / 0 on a phone and 0.129 / 0.167 / 0.021 on desktop; upcoming Bundesliga match 0.521 / 0.555 / 0.294 and 0.174 / 0.172 / 0.087. The correction is never above the code from before #519 (the worst case: 0.215 for 0.201, the same single shift). I had measured #519 without delay, at 700 ms and at 6 s for the final state only, never the shift on the far side of its own timer.
- What changes: a held place (the leaders, the strip, the fifth figures tile) now stays while its reads are out, `PLACE_HOLD_MS` (30 s) being only a safety for a read that never ends or is never asked; the two waits (the preview drawn at once, what follows the « minute par minute » card) keep the 4 s limit, past which the page goes on as before #519. Still there with a slow API: the upcoming match's cards arriving after the wait (0.26 to 0.29 on a phone for 0.52 before #519) and the « minute par minute » card of a match without the summary's xG (0.21, as before #519).
- Validated locally: the new test red before the code, `tests/match-layout-reserve.test.mjs` 15 of 15 after; unit suite 1,280 of 1,280 on Node 24; Prettier clean on the 4 site files touched. Local production build reading the production API: without delay and at 700 ms, 0 to 0.022 as #519; loaded pages identical to production on the 12 cases; with answers held back 6 s the places are still held at 5 s, closed once the reads are in, and the pages end identical to production. No read is added, moved or re-keyed by the correction.
- Found on the way, not changed: a match's reads are keyed on the manifest's publication (`matchResourceKey`). When the server renders a page with a manifest older than the one the browser then reads, the browser asks the summary twice, cancels the reads in flight and asks them again: 16 to 21 requests for 9 to 12, seen in production and on the code from before #519 (a local server left idle 8 minutes, phone, first load of each page: 6 reads cancelled on a finished match). It is also what makes a load's reads late. Not compared side by side with the correction (the two local servers were not in the same state).
- Shipping the correction: on the user's go (« Oui, envoie »), pushed and opened as a pull request to main, to be merged once its CI is green and any Codex review is handled.
- Next action: after the deploy, the six pages in production with the 5 s delay (reported in the session).

# Played matches without their win-probability curve (16 December 2026, `claude/live-curve-20261216`)

- Goal (user, 15 Dec): « Le but c'est de bosser un max sur le modèle de prédiction »; of the two first jobs proposed, « Courbes manquantes » (16 Dec).
- Found while judging the published forecasts (15 Dec, read-only, public API): `/api/forecasts/live` answers 404 for 98 of the 972 matches played from 1 August to 14 December 2026 in the seven leagues of `models.EUROPE_LEAGUES` (Manchester City 3–3 Chelsea of 12 December among them). 73 of the 98 had a curve on 27 November (the reads kept from that day), 5 had none, 20 were played since. Still 404 on 16 December.
- Cause, read on the 98 matches (`/api/matches/<id>/events` and `/shots`): each has as many goal events as goals, not each side's. An own goal is held as a goal of the team of the player who scored it, unflagged (`is_own_goal` false), where a goal event's team is the side credited (`132_match_scoring.sql`); the route refuses a finished match whose goal events do not give its score. The shots do mark it: 101 own-goal shots in the 98 matches, each naming one goal event of the same team, player and minute.
- Where the events come from, inferred and not proven (no access to the base): `132_match_scoring.sql` measured on 17 November that an event's team was the side credited, own goals included; the events of these matches changed after 27 November; since 4–5 December the second source's events replace a match's (`panna/ingest.py` `load_events`), where an own goal is flagged only when the event's name says so (`_map_event_type`) and `normalize_opta_own_goal_teams` moves flagged goals only. `ops.family_provenance` (family `events`) of one of the 98 would settle it.
- Fix, the read API only (`backend/api/src/routes/rankings.mjs`): when a finished or running match has as many goal events as goals without their being each side's, one more statement (`OWN_GOAL_SQL`: `api.match_event_rows` met with the own-goal rows of `api.match_shots`, bound to the season and the match) names the goals left with their scorer's team; they are credited to the other side only if each side's goals are then the score (`creditOwnGoals`), otherwise the answer is the 404 of before. A match whose goals give its score runs the one statement of before. `LIVE_SQL` gives each event its `seq`; the answer's events keep their four keys. No migration.
- Validated: `backend/api/test/live-own-goals.test.mjs`, 8 of 8, the last on PostgreSQL 18.6 (three matches: the goal left with its scorer's team, the one already credited, the one flagged and left; one season's partitions, no temporary block; the route under the strict version check). Seven ways of breaking the route or the statement, each caught. The 98 matches replayed through `creditOwnGoals` with production's own events and shots (`replay.mjs`): 98 credited (101 goals), 98 timelines of 91 points ending on the score. The read API's whole suite on that base: 552 of 552, none skipped. `python3 backend/ci/db_guardrails.py` passes; the guardrail unit tests pass (73 run, 11 of them skipped without a base).
- Not changed, for the owner of the second source's ingestion: the events themselves. The match's event list and `agg.match_scoring` (own goals unclassified where the goals do not give the score: the club indicators finishing, keeper and conversion leave those matches out) still read the scorer's team. Flagging the goal an own-goal shot names when the events are written, and once for the matches already held, would make this route's second statement idle.
- Not verified: production itself before the deploy (the 98 are replayed from its public reads, not from its base); leagues outside the seven.
- AWS: no infrastructure and no migration. One more statement for a curve read of a match in that state (about one finished match in ten in these leagues), none for the others; the answer is kept 60 s by the CDN as before.
- Evidence: `/home/romai/Agents/claude-runs/vega-forecast-state-20261215/` (`results.md`, `curves/`: the 98 matches' events and shots, `replay.mjs`); the local PostgreSQL run under `/home/romai/Agents/scratch/vega-live-curve-20261216/`.
- Linear: not consulted (the user's rule for this folder).
- Shipping: on the user's go (« Oui, pousse », 16 Dec), pushed and opened as pull request #528 to main. Not merged: the merge waits for a green CI, any Codex review handled, and the user's go.
- Next action: read #528's CI and any Codex review; after the merge and the read API's deploy, read the 98 matches again in production.

# Past odds: a free collection and a private trial (24 December 2026, `claude/past-odds-trial`)

- Goal (user, 24 Dec): « En terme de modèle je pense qu'on peut travailler dessus », then, of the leads measured, « Cotes passées »: prepare the free collection and a private trial, the site unchanged.
- Idea: never the odds of the match forecast, those of the matches already played. What they say of two clubs beyond the published forecast corrects the forecast of their next match. `forecast-v4` does not change and nothing of the trial is published; MatchNet, its trials and its rule that a shadow model never reads odds are left alone.
- Measured offline first, on a replica of `forecast-v4` (real xG, no line-ups, no cups) and football-data.co.uk's odds, log loss, below 0 is better. The correction, prices one to four days before the match, July 2022 to June 2024, 11,107 matches in the fourteen leagues: result -0.0062 [-0.0079, -0.0044], over 2.5 goals -0.0053 [-0.0071, -0.0036]; optimistic, the settings were chosen there. A first method (two strengths mixed), closing prices, July 2024 to December 2026, 16,525 matches in nineteen leagues: -0.0053 [-0.0073, -0.0032] and -0.0044 [-0.0059, -0.0029]. That later period was not read again for the correction. Three other leads measured the same day (home advantage per league, squad values, what is at stake at the end of a season) gave nothing that holds.
- Collection: `sources/odds.py`, scopes `market:`, fourteen leagues every other night, 448 of the free plan's 500 monthly credits at most; median prices of the European bookmakers in `core.market_odds` (migration 262, `-- vega:online`), read by `vega_collect` and `vega_calc` only. The key travels in a header. The request is made with no transaction open.
- Changed on purpose: the key alone no longer turns on the site's odds card; that also needs `V2_ODDS_SHOWN=true` in the task. On the code before this branch, storing the key and deploying shows the card: the key is to be stored after the merge, not before.
- Trial: `past_odds.py`, `python -m vega.worker --past-odds` (read-only, prints four lines). Settings and verdict are written in the code before the first price: matches from two weeks after the first price to 1 July 2027; « better » only if the result's whole 95 % interval is below 0 and the goals are no worse.
- Found and corrected on the way: `ops.archive_match_dependents` reads every table naming a match, so a private price would have kept on the site a match its source withdraws (`snapshot.LAPSING`); the reader first linked « Bologna v Lecce » to Milan v Lecce (a name now designates one club or none); an average would follow the absurd prices a betting exchange shows until somebody plays (medians, for the same measured gain).
- Not verified until the first night: the source's spelling of the clubs (its list is not public; 280 of 282 recognised on the spellings expected, none wrongly), and whether it quotes the goals for football. Without the goals the trial goes on with the result alone.
- AWS: no new task, no new service, one row per match. The price of the source: 0.
- Evidence (scripts and results): `/home/romai/Agents/scratch/vega-modele-pistes-20261224/`.
- Linear: not consulted (the user's rule for this folder).
- Shipping: on the user's go (« Envoie et fusionne », 25 Dec: a pull request, green checks, then the merge; no deployment). Brought to main `028365270b` first; the migration moved from 260 to 262, main had taken 260 and 261.
- Next action: the user creates the free account and stores the key in SSM after the merge; the deployment waits for the user's own go. After the first night, read `ops.source_runs.unmatched` and whether the goals' prices came.

# Forecast coefficients, cup clubs and season projections (25 December 2026, `claude/season-projections`)

## Goal
Better forecasts and projections from the model already in service (user, 25 Dec: « Ok continuons d'améliore tu as carte blanche »). No page of the site changes, only its figures.

## What was wrong
- National cups flattened the forecast's slopes (0.70 / 0.60 for 0.93 on the leagues): clubs known by a cup alone entered at 1500.
- The attack and defence ratings bring clubs of two leagues together: they are tied by a few matches only.
- Projections took the uncertainty twice too large and dropped the form after fourteen days. They ignored the points a league takes off too: #676 corrected it the same day, and its rule stays alone.

## What changes
- Coefficients and form weights read the leagues alone; a club with no league, country or cup key enters at its first competition's level.
- Those ratings weigh a quarter, not a half, in a cup match between two leagues.
- Projections have 45 Elo points of uncertainty (90 before) and 0.45 of the form.
- Migration 274 names four cups the base called leagues.

## Checks
- FAILURE_MODES.md sections 97 to 99, each piece undone in turn.
- An independent review of the whole change found three small defects, each corrected with its test: the line-ups' factor was fitted again a day late (the worker looks again after the forecasts), a cup with no kind kept the leagues' weight (« FA Trophy »), a new base would have held the Dutch and the Portuguese cups twice.
- The night replayed on a local base with the site's own facts (138,282 matches): the old code gives the site back, the new one takes the same time and memory.
- All cups since July 2025: log loss 1.0371 -> 0.9634 (10,284 matches); leagues 1.0149 -> 1.0124.

## Next
- `forecast-v4` keeps its name, but it is the reference of MatchNet's private comparisons (`forecast_blend`, kickoffs from 24 December 2026; the ledger's from 1 January 2027). It moves at the first Deploy: hardly in their three leagues, clearly in the Champions League, back on 19 January. Hugo is to be told; best deployed before then.
- The past-odds trial has no price yet: it starts on the new reference if the Deploy comes first.
- The slopes jump on the first night, so the line-ups' factor and the in-play factors are fitted again that night, and the model of « S'il signe là » the next day.
- AWS: no new task or table, three short reads more in a pass; the calculator's night takes the same time and memory.
- Linear: not consulted (the user's rule for this folder).

# Scouting tab and match board, with paid views (28 December 2026, `claude/scouting-and-match-board`)

## Goal
Two ideas hugo sent (xG Stat's player report, Vamsi Batchu's match board), built into the real site, then « code everything and merge and deploy if needed but then as me I have a pro version I should see some additional stuff » (28 Dec).

## What changes
- A player's « Scouting » tab: finishing against an average finisher, chances, creating, without the ball. A match or a filter chosen changes every block. Open to all, from reads already public.
- A finished match's « Board » tab: one clock moves the pitch, the win probability, the xG, the figures and the events. Open to all.
- Plus: on the board, the ball action after action and each goal from the first touch (`/advanced/actions`, already Plus).
- Pro: « Passing » in Scouting, every pass of the season (`/api/players/{id}/passes`, new, refused at the edge below Pro). Migration 283 adds the view it reads.
- Two rows on `/offres`. The plans of the two views are our proposal, not a choice of hugo's.

## Checks
- `docs/calculs/05-joueurs/16-scouting-et-tableau-du-match.md` holds the definitions, `docs/COMPTES_SITE.md` P14 and P15 the ways the paid views can fail.
- The public parts were looked at with production data; the paid views with made-up passes, since a session has no paid account.
- A visitor and a Plus page never ask for a player's passes.

## Next
- Deploy with the API and the migration: until then the Pro view says the read failed.

# Text files asked for with their version (28 December 2026, `claude/text-files-version`)

- Seen by hugo an hour after #934: `scout.xxxx` on every card of the new Scouting tab. His browser held a text file from before the tab.
- Cause: until #708 (25 December) these files were sent with a day of cache and seven more of `stale-while-revalidate`. A copy kept then is still served once, whatever the header says today. Reproduced on the live site by giving the page the file of the day before.
- The address of each text file now carries a mark of what the files hold (`src/i18n/text-file.js`, `NEXT_PUBLIC_TEXTS_VERSION`): it changes with the texts, so an older copy is never read. `tests/text-file-version.test.mjs`.

# The Opta import stopped after three leagues were joined (28 December 2026, `claude/league-merge-recorded`)

- Seen on a run by hand at 14:50 UTC: the import wrote nothing. Iceland, Ireland and the United Arab Emirates had been joined in the night, and nothing told the import's identity check where their Opta keys went.
- The repair now records it, migration 284 records these three (CP-9), and a round's list of matches no longer keeps a match its source withdrew.

# What an iPhone showed (28 December 2026, `claude/iphone-defects`)

- The live site was tried in the iPhone simulator of Apple (iOS 27.2): report in the project's files, `tests-iphone-28dec/report.md`. Hugo: « Fix all of them ».
- Safari gives a tapped button no focus: `<main>` or a tab's panel has it. A dialog must never give the focus back to one of those (`services/dialog-opener.js`), or the page stays framed in blue.
- Safari brings a page back from Google as it was left, busy: `useAfterReturn` in the sign-in form too.
- When Safari offers the saved passwords, it leaves the page where it is and the keyboard covers the field just tapped, on a bare page too: `hooks/useFieldInSight.js` moves the page in the sign-in and new password forms.
- Hugo, on his iPhone: « remove the animations its not good ». Under 820 px `/connexion` plays no match above the form and reads no match file; a phone held sideways draws the finished match, still (docs/COMPTES_SITE.md, V8).
- A tab chosen from a stuck bar opens at its start (`services/tab-start.js`), on the match, player, club and nation pages. Each of its jumps sends `vega:tab-start`: without it the desktop header took the page going up for a reader going back, returned under the mouse and opened its menu. A match's figures come and go above the bar with « Direct », a player's filters are one row or two: `useTabStart` makes up for both.
- The card of a player opened during his match reads the score, his goals and his assists from the live feed, and only when the feed names as many goals as the score counts (`livePerformance`). Seen on Porto – Nacional: the scorer's card said 1–0 and one goal.
- On the line-up, the marker higher on the screen is in front, and its goals and cards have the pitch's colour behind them.

# Two bars that looked cut on an iPhone (29 December 2026, `claude/signin-phone-bar`)

- Seen by hugo on his iPhone, an hour after #941. Without its match, the block above the sign-in form was an empty framed panel under the status bar: on a phone it has no frame any more, nor the large crest behind a chosen club (docs/COMPTES_SITE.md, V9).
- A tap leaves an iPhone's link « hovered »: the cross came back blue. The colour of a hovered link is now only for a real pointer.
- The fade fixed under the phone's menu ended where Safari's floating bar begins, and Safari shows the page below it: a dark band, then a bright strip. The fade is gone (`tests/phone-bars.test.mjs`). Anything fixed to `bottom: 0` with a colour of its own will show the same edge.
- Looked at on his iPhone once online: the band was lighter but still there, drawn by the menu's own shadow, cut at the same edge, 14 px under it. The shadows of the menu and of the consent bar on a phone now end before that edge.

# What hugo saw while deleting a test account (29 December 2026, `claude/offres-sans-trait`)

- `/offres`: « remove this line », the one under the table's titles. The titles that stay in view while scrolling have no line either.
- `/compte`, « Supprimer mon compte » opened: « c'est degeulasse comme design », the prompt stuck to its field in a red frame. No frame, no label: the field says what to type, the two answers are beside it (under it on a phone), and the red comes once the word is typed.
- « wtf is this page remove it and automatialy redirect to home page »: the page « Votre compte est supprimé. » is gone, a deleted account lands on the home page.

# The bookmakers' odds are read for the site (29 December 2026, `claude/free-odds-on-site`)

- hugo: « pq on a pas de cote ». Nothing had ever set `V2_ODDS_SHOWN`, and the key was not in SSM: no reading was ever made, the private trial's neither. He chose the free plan over $30 a month.
- 500 free credits do not pay for the trial (448) and a daily reading for the site (420). The trial's answer already has Betclic, Winamax, Unibet and PMU: one reading now serves both, every other night, and three competitions are read beside it for the site alone. 31 credits a night, 496 a month at most, so the key must serve nothing else.
- MLS and Brazil are no longer read: no room for them. League One, League Two, LaLiga2, Serie B and the 2. Bundesliga come with the trial.
- The site's reading matched clubs by one name inside the other and lost 21 matches of 108, Lens – PSG among them. It now uses the trial's `designated`: 254 of 254 on the provider's list and the site's public names, 29 December.

# The old name leaves AWS (29 December 2026, `claude/statarena-aws`)

- Hugo: « il faut changer dans aws tout les statarena, c'est plus possible ». Nothing in service carried it: two labels, the AWS profile of the Mac, and five files of the backend.
- The profile is now `agonetic`, in every command of the docs and in `scripts/agent/read-source`. The calculation runs written before keep the old mark in `agg.calc_runs`.
- Left as they are: the history in `infra/aws/README.md` (names of deleted resources), the audits, and the site's own keys in the browser (`statarena.theme`…), where a plain rename would lose what visitors chose.

# The Ballon d'Or race leaves the friendlies out (30 December 2026, `claude/amicaux-ballon-dor`)

- The method said « matchs amicaux exclus »; only the trophies did it. A friendly between national teams counted as an ordinary match in the individual part, and its minutes and cards in the fair play. `award.friendlies` now names these competitions, by their family, and the three parts leave them out.
- Unchanged: Score Agonetic, the match grades, the qualifiers, the Nations League and the super cups. The minutes bar is the Score's and still counts a friendly's minutes: six ranked players pass it only with them, none in the first 800.
- Version `vega-award-v3.1`, or the finished years, 2025/2026 first of all since 2026/2027 is placed on it, would have kept their friendlies. Every year is ranked again, the oldest first, in the night after the Deploy (01:00–05:00 UTC); the page serves the races of before until then.
- Measured by running this code on the site's own public figures, with and without the change (11 friendlies graded in 2025/2026, 4 in 2026/2027). The replay follows the published individual part at 0.94, so the places are close, not exact. The first ten of both seasons do not move. 2025/2026: Salah 64th to about 55th, Quintero 84th to 77th, Mané 107th to 138th, Amad Diallo 202nd to 251st. 2026/2027: Cavan Sullivan 62nd to about 156th, the only one of the first 100 with a friendly.
- Deployed that night at 01:08 (Paris); the six years were ranked again from 02:39 to 02:55. The places came as measured. 2025/2026: the first hundred are all within three places of the estimate, Salah 56th, Quintero 77th, Mané 136th, Amad Diallo 258th. 2026/2027: Cavan Sullivan 145th.
- Missed before the Deploy: the players' ranking compares the day's race with the one saved on 14 December only under the same version. v3.1 therefore hid the choice of date and the places and points gained since. None of the thirty saved players had played a friendly, so their rows hold and the file now carries v3.1. A test stops a later version from hiding them unnoticed.

# The players' lists no longer wait for the disk (30 December 2026, `claude/warm-lists`)

- After a quiet hour the first list of players took 1 to 3 s, the next ones 0.2 to 1.5: the base had to fetch the season from its disk again. Its worker now reads those rows every five minutes, for the two latest seasons. Same answers, no copy, no older figure shown.
- « S'il signe là » needed nothing more: its example takes 0.25 s since the short list kept on 29 December, 2.8 s before.
- Left out: longer copies of a list (older figures, and the « rechargez la première page » error lasts as long as the copy), and rewriting the big groups' reads (less than half of their time).
- To put online: a Deploy of the worker, which stops the live scores for some minutes. Not during matches.

# The plugins sign in with the account (31 December 2026, `claude/connexion-plugins`)

- « Mon compte » lists the applications the account let in, each with « Déconnecter ». The list decides: a token of an application that is not on it opens nothing, since Neon keeps a refresh token good after its agreement is erased.
- Five questions ready to pick in Claude, « Prépare-moi le match de ce soir » first, and the site's chart shown inside Claude and ChatGPT. Their rules allow it. The chart travels beside the figures, so the model reads no more than before.
- The private beta stands behind Vercel's sign-in, which no application passes: there the server is reached at its function's own address, and the Deploy now accepts it.
- To put online: a Deploy (one empty table, everything still off for the public), then the beta's site, then Neon's OAuth server, which touches the live sign-in: hugo's agreement first.

# Prices in roubles for visitors in Russia (31 December 2026, `claude/offre-russie`)

- hugo: « les prix doivent être en rouble », then « met en rouble, on va trouver une solution ». Plus 599 ₽ a month, 5 990 ₽ a year; Pro 1 790 ₽ and 17 900 ₽: the euro's prices at the Bank of Russia's rate of the day (88.50), rounded. They live in `src/services/visitor-offer.js`, shown and never charged: nothing changed in Stripe.
- Nothing is sold there: Stripe says a card issued in Russia will not pass and does not take Mir, and the Union forbids its companies to connect to Mir or SBP since 25 January 2026 (Regulation 833/2014, article 5ac). The buttons say « Pas encore en vente », the trial and the terms of a sale leave; a free account and an own subscription stay.
- The pages are one file for every country: the proxy sends Russia to a page of its own for `/offres`, and a session cookie (`vega.country`) tells the browser for the price on a lock. The terms of sale keep their euros as long as nothing is sold in roubles.

# Every chart follows the one art direction (1 January 2027, `claude/graphiques-une-regle`, on the beta first)

- hugo chose, on an image of five real screens: « La couleur du club, le reste en gris ». `docs/DESIGN.md` holds the rule; this branch applies it to the home page, the page of a match before and after it, the pages of a player and a club, the competitions, the calendar, the rankings and the comparison of two players.
- Shared now instead of redrawn per page: `--club` (ink when no club is set), `--chart-other`, `--chart-rest`, `--win` beside `--danger`, `--pitch` and `--pitch-line`. Some ten greens and reds written by hand are gone.
- `useCrestColours(club)` with one argument gives `--club`; with two it still gives both sides, so a second club not loaded yet must be passed as `null`.
- A yellow crest gives its next colour (`clubColour`): yellow cannot be read on paper and looks like a card.
- Left for later, named in `docs/DESIGN.md`: the thin bars of a match's statistics, some tracks, the nations.

# The last charts of the one art direction (2 January 2027, `claude/graphiques-derniers`, on the beta first)

- The clubs' wheel was missed the day before: each wedge now has the colour of its level, as on a player's page, and the three phases are named around it instead of by colour. `services/percentile-tone.js` holds that scale, its five colours are in `theme.css`.
- A match's statistics: 8 px bars. With room, a row is one line (value, bar, name, bar, value), as on the home; on a phone the bars stay under the name.
- No grey track behind a bar any more: percentiles, players' list, squad, rankings, Ballon d'Or, comparison, chances of a result.
- Nations: the Elo line in ink, the record as plain figures, a title as the filled tile. Gold, silver and bronze are gone; « 2 titres, 2 fois finaliste » says it in words.
- Absent players in ink and greys: orange is the scale's low level, and being injured is not one.
- `percentile-tone.js` stays out of `shared-modules.js`: named there, it puts 90 bytes on the page that shows nothing, which has 50 left.
