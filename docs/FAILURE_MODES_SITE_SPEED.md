# Faster pages, and pages that outlive a failure of the API

Written before the code. Measures: production builds of the site before and after, on one machine, with recorded answers of the API.

## Pages kept through a failure (KP)

The pages the server draws (the home, the lists, a match, a club, a player, a competition, a nation) are kept and made again every one to five minutes. An API that answered 503, or too late, used to give a page without data, kept in place of the good one and served to everyone, once more after the API was back. Code: `dashboard/frontend/src/server/page-read.js`. Tests: `tests/page-read.test.mjs`, with Next's own cache.

- **KP-1. An outage.** A 5xx, a cut connection, a cut or unreadable body, or a refusal to be asked again (408, 425, 429) gives back the last answer the API made to that address. The page made again is the one made before. The next making after the API's return is new.
- **KP-2. A recent answer.** While it is younger than its `revalidate`, the API is not asked, as before.
- **KP-3. Nothing kept.** A first visit during an outage, or a build that cannot reach the API, gives the page without data, as before. A failure is never kept.
- **KP-4. A decided answer.** What the API says of an address replaces what was kept: a 404 (a withdrawn match), a 400. A withdrawn match does not come back with the next outage.
- **KP-5. An old answer passed off as new.** The page's `createdAt` becomes the time its oldest kept answer was read. The browser counts the age of what it was sent from there, and reads it again at once. The time the page is drawn with (`now`) stays the real one.
- **KP-6. A player's dates.** The `date` and `age` of an answer are kept with it: the browser's own refresh of a player's values reads them.
- **KP-7. The server's key to the API.** Sent with each read, never in the kept answer nor in its key.
- **KP-8. A slow API.** The reads of a page share one deadline (1.6 or 1.8 s). Once it has passed they stop together, and the page is made with what was kept, within 0.4 s more. Without this shared deadline a second read, which waits for the first one's answer, would start a delay of its own and the page would be given up empty.
- **KP-9. A slow API and nothing kept.** The page is given up at the deadline: it does not wait for the 0.4 s.
- **KP-10. The same for all.** A match, a club, a list and the home are made during an outage exactly as before it.

Not covered: an answer the hosting's cache has dropped while the page itself is still kept.
