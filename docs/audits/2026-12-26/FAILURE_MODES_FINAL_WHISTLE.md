# Failure modes: the end of a match on its open page

Written before the tests and the code (26 December 2026). Tests: `backend/api/test/matches.test.mjs`, `tests/match-final.test.mjs` and `tests/match-final-page.test.mjs` (the numbers in the names).

What happens at the end of a match: the live feed says "finished"; one to several minutes later the base has the score, then the events and the statistics, each in its own transaction (statistics after the score: half within 20 s, 9 in 10 within 3.5 min, 95 in 100 within 7.5 min). The page read the summary again as soon as the base had the score, saw a finished match, closed its live subscription and drew the final page: no statistics, no timeline, and nothing left to ask for them.

**The rule.** A match is over for its page when the base has its details, not when it has its score (`services/match-final.js`). Until then the live blocks stay with the base's score and "Terminé", and the summary is read again (`hooks/useFinalRead.js`): at once, after 16 s, 21 s and 48 s, then every minute, 18 times in all (about 15 minutes). Then the final page takes over, whatever the base has.

| # | What could go wrong | What must happen |
|---|---|---|
| FW1 | The score is in the base before the rest | the live blocks stay; "Terminé", the base's score; the final page comes by itself with the statistics |
| FW2 | The statistics are there before the events | the live blocks stay until the events are in the base: the feed says so, or `/events` answers when asked with each summary that has the statistics |
| FW3 | The base has all at once | the final page at the first read, as before |
| FW4 | The base never has the statistics (small leagues) | 18 reads at most, then the final page; the subscription and the reads end |
| FW5 | The feed had nothing that the base lacks | the final page at once, as before; the summary is read again, with the same limit |
| FW6 | The page is opened between the score and the statistics | the live blocks if the feed has them, and the same reads |
| FW7 | The feed still says "in play" when the base has the result | the base's result: a late feed never replaces it |
| FW8 | The match is abandoned, postponed, awarded | as before: its details are not awaited, only the result; the same 18 reads at most |
| FW9 | The tab is hidden | no read; one as soon as it is seen again |
| FW10 | The connection is cut | no read while the browser is offline, one when it is back; a failed read counts among the 18 |
| FW11 | A detail was asked before it was in the base, and its 404 is remembered for the visit | forgotten when the match is over, and asked again by the blocks on screen (FW15) |
| FW12 | Four and a half hours after the kick-off (end of the live window) | the final page, whatever the base has |
| FW13 | The edge keeps a summary read between the score and the statistics (120 s, then up to 600 s) | 15 s for the six hours after the kick-off; with an API not deployed yet, the page's reads outlast the 120 s |
| FW14 | The base corrects the score while the live blocks stay; the feed, told of the first one, learns it up to ten minutes later | the base's score, at the next read; a feed told of another score has the base asked at once |
| FW15 | The final page takes over from the live one while the visitor has a dialog open, types in a field, reads a tab or plays a video | nothing closes: the page is not drawn afresh, what it asked too early (a 404, an empty list, the short list of statistics) is read again on screen and forgotten elsewhere; once more after 75 s, when the edge has forgotten its 404s and the last families (heat maps, pass networks) are there |
| FW16 | A match over, its result read, is played again (a whistle taken back, a match resumed) | live again as soon as the feed says so, once; the result read before is dropped, the next one is awaited; a base that repeats its result wins over the feed (FW7) |
