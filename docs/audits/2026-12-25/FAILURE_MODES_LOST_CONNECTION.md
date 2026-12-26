# Failure modes: the connection is lost while a page loads

Written with the code (25 December 2026). Tests: `tests/code-retry.test.mjs` (LC-1 to LC-8), `tests/public-api-fetch.test.mjs` (LC-9 to LC-13),
`tests/resource-subscription-react.test.mjs` (LC-13).

A page is some seventy files of code and a few reads. The connection cut for one second during the first load (a tunnel, a lift, Wi-Fi that
hands over to 4G) lost some of them, and nobody asked again: the page showed its server-rendered text and never answered a tap, or the site's
error screen took its place. Measured on a phone at 150 ms and 1.6 Mb/s, a cut of 1 s at twelve instants on four pages: 8 views of 48 whole.

**The rule.** A small script, the first of the page's head, hears that a file of ours failed and asks for it again
(`dashboard/frontend/src/services/code-retry.js`). A read of the API that the connection cut waits for the line and is sent again
(`dashboard/frontend/src/services/public-api-fetch.js`). In both, an answer is final: only silence is asked again.

## A. The page's own files

- **LC-1.** A file comes back twice, and its code runs twice. A lost file has one tag at a time: the new one takes the place of the one that
  failed, and what waited for the old one hears that it came. The browser already holds the file by then: one download.
- **LC-2.** Seventy files lost, a thousand visitors, and a site that comes back: a storm. One request at a time asks for all the files, after
  0.2, 0.5, 1, 2, 3, 5, 5 then 10 s, twenty at most, each pause drawn at ±25 %. The others are asked when that one has been answered.
  A site in trouble may answer that one and refuse the crowd behind it: a page of seventy files then sent some 2,500 requests. Each crowd refused
  makes the next one half as large (316 requests, and the page still comes).
- **LC-3.** The file no longer exists: the page is older than the deployment. A 4xx is final and told at once to the bundler, whose own single
  retry passes through, then the site's error screen comes, with its button that loads the page again (CN-7, `docs/FAILURE_MODES_TOOLS.md`).
  Nothing reloads by itself, so nothing can loop. A file the page starts with has no such screen: the page stays without answer, as before.
  Seen on 26 December 2026: the hosting still serves the files of older deployments, and answers a missing one with a 404 to be kept for a year.
  So the site itself is asked, not the browser's memory: a 404 of one moment no longer leaves the page dead at every visit.
- **LC-4.** The site answers 5xx: LC-2's count, not seventy files at each turn.
- **LC-5.** The file failed before the script ran: an inline script waits for the styles above it. The script looks at what the browser recorded
  (a request that ended with status 0; a style without rules, which Chromium says by an exception), then once more when the page has ended
  loading, for Safari records only the files that came. Its record of a file held in its cache has neither status nor size: that is not a loss.
  Firefox set against fingerprinting (Tor, LibreWolf) records nothing, not even the page: every file that came before the script looked lost, was
  asked again and ran twice. Nothing is concluded from the silence of such a browser; what is heard failing is still asked again.
- **LC-6.** A tool's code does not come and the tap waits for ever. After five tries, some seven seconds, one question to the site
  (`/robots.txt`): if it answers, the bundler is told and the error screen comes, as it did at once. If nothing answers, the line is down: the
  page stays readable, for two minutes.
  A file lost later starts the pauses from the first one. Before, it went on where the last trouble had stopped: told after two minutes instead
  of seven seconds, or, once the pauses were used up, neither asked again nor told: the tool turned for ever.
- **LC-7.** The file comes and the browser refuses it as code (a proxy's page in its place). Four times, then it is told.
- **LC-8.** The browser says it is offline, or the tab sleeps: timers run out for nothing. The return of the connection and of the tab start the
  count again, at once.

## B. The reads of the API

- **LC-9.** A read cut, or whose answer stops half-way, fails its block for good. It is sent again once the line is back.
- **LC-10.** Fifteen reads wait and each asks five times. One `HEAD` asks for all of them, five times at most in some seven seconds; then they all
  fail and the page says so. A tool that reads its five leagues a second time as soon as they have failed waited twice, 15 s: a line found
  down is not asked again for 5 s, and what is cut in that time fails at once.
- **LC-11.** An API in trouble gets more reads than before. An answer, 4xx or 5xx, is never sent again by this rule. A refusal without the headers
  that let the page read it looks like a cut: five `HEAD` more a turn. A read cut again and again is sent three times in all, and `again()` does
  not multiply that.
- **LC-12.** The visitor has left the page: a read given up is not sent again.
- **LC-13.** The wait outlasts the cut. The browser's word that it is online ends it, and a block that had already failed is read again.
- A server's read fails at once, as before: a page waits for it.

## C. What still fails

- **The cut comes before the page's first bytes, or in the middle of its HTML**: the browser shows its own error page, or stops reading a page
  that has no script yet. No code of ours is there to ask again.
- **A connection that is silent, not cut**: nothing fails until the browser gives up, and nothing here decides for it.
- **A navigation during a cut**: Next loads the whole page, and the browser shows its error page. `experimental.useOffline` (Next 16.4) waits
  instead, for 0.8 KB on every page. Refused: it takes any failure for a lost line and starts its pauses again whenever the site answers a `HEAD`.
  A navigation whose answer is always cut while the line is up was asked some ninety times in 15 s, and the page never opened; today it opens.
