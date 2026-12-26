# Failure modes: a file of the page is late, and React never rests

Written with the code (26 December 2026). Tests: `tests/start-spin.test.mjs` (SP-1 to SP-5).

A page of the site starts with some seventy files of code, 27 of them wanted by every client component of the layout
(`dashboard/frontend/app/(locale)/loc/[lang]/layout.jsx`). While one was late or lost, React started the page again from the top, without a
pause, until the file was there: thousands of times, the main thread full, a phone hot and slow for as long as the connection was cut. An
ordinary returning visit did it too: on the home, 2,521 commits before a tap worked and 450 ms of script, now 18 and 207 ms (n=11).

**Why.** Next's router gives React a deferred value while the page hydrates (`useDeferredValue` with a first value, `app-router` and
`layout-router`). When the same render waits for a file **outside any `<Suspense>`**, React plans the deferred work apart, finds nothing in it,
and that empty commit wakes the render that was waiting. Reported as [react#37682](https://github.com/react/react/issues/37682) and
[next.js#99792](https://github.com/vercel/next.js/issues/99792); corrected in React on 6 November 2026
([#38132](https://github.com/react/react/pull/38132)), which Next carries from 16.5, not in our 16.4.6.

**The rule.** The layout has one more `<Suspense>`, around the `<body>`. A part that waits below a boundary is left alone until its file comes,
and the page's HTML stays as it is meanwhile. Its place matters more than its presence: four were built and compared.

| Where the boundary is | What it did |
| --- | --- |
| In the body, above everything, `fallback={null}` | The body is sent empty: nothing on screen until a script has run, nothing at all without JavaScript |
| The same, with the skeleton as fallback | The skeleton twice in every page, 13 to 27 KB more HTML |
| The existing one, moved above the providers | The consent banner and the audience measurement wait for the whole page to answer |
| **Around the body** | The HTML of before, one marker more; the order of before |

React does not count or hold back a boundary that holds the page's `<body>`, and a server never sends its fallback: it waits for the content
(`boundary.preamble` in React's server).

- **SP-1.** A component added to the layout beside the boundary brings the loop back for every page. None stands outside it, whatever the
  language and the plans' setting (`PlanPreview` exists on previews only).
- **SP-2.** The first screen is lost. React counts the skeleton of an inner boundary (27 KB) as content of the one around it, finds that one too
  large to send at once (12.8 KB), and sends its fallback instead. The skeleton comes once, in sight, before any script.
- **SP-3.** A server that has just started has not loaded its own code yet. It sends nothing before the skeleton, as before.
- **SP-4.** Each of the layout's files late in turn, on React's real hydration: a handful of starts, no error, and the page answers once the
  file is there.
- **SP-5.** The consent bar asks its question before the page is hydrated: it does not wait for `Providers`.

## What stays

- **Next's own router file** (one file, above the layout) waits outside anything we write: late, it still makes React turn. Next 16.5 ends it, and
  the whole loop with it: 0 of 8 files on 16.5.3 with the layout of before.
- Once Next is upgraded the boundary is no longer needed against the loop and can go: `tests/start-spin.test.mjs` then keeps SP-2 to SP-5.
