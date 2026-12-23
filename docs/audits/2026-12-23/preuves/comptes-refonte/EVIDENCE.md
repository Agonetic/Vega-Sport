# Cookie bar, sign-in and account pages: evidence

Observed on 2026-12-23 on a local production build reading the public API, before the merge. Rules:
`docs/COMPTES_SITE.md`, sections 12 and 13.

## Checks

| Check | Result |
|---|---|
| `node --test tests/*.test.mjs` | 1,486 of 1,486 |
| `tests/e2e/accounts-redesign.e2e.mjs` | passes on Chromium 1440 (French, Russian) and 1100, WebKit 1440, simulated iPhones 390 (French, German) and 320 |
| `tests/e2e/consent.e2e.mjs` | 29 of 29 |
| `match-turns`, `match-own-goals`, `analysis-tabs` (pages that colour their clubs) | pass |
| Club colours, home page and one match | the same values as production |
| JavaScript, gzipped, as CI builds it | 1,439,922 of 1,441,792 bytes |
| CSS, gzipped | 162,673 of 163,840 bytes |

## Found by these checks and fixed

- On a short page the bar climbed off the screen with the footer.
- Marseille showed 27 points, the sum of its results; the official table says 26.
- Michael Olise read as absent for an injury the source never closed; he has played three times since.
- At the code step the address covered the title.
- When the scene's code could not be read, the whole sign-in page gave way to the error page: nobody could sign in. The
  scene and the account's tabs now fail alone.

## Not covered

- No real account: `/api/auth` and `/api/account` were answered by a stand-in. `tests/e2e/accounts/` was adapted to
  the new page and not run, for want of a local PostgreSQL.
- Google's sign-in.
- No physical iPhone.
