# The welcome window no longer asks for clubs already chosen (24 December 2026)

Failure modes B11, B12 and B13 of `docs/COMPTES_SITE.md`, section 11.

| Check | Before (`adc05f77`) | After |
|---|---|---|
| Sign up with Paris Saint-Germain, then the third step | « Vos équipes », clubs asked for again | « Nations » only; the club is kept, once |
| National teams listed | none, on every page (also seen in production) | the ranked list, 24 at first; France found by search |
| The same account in another browser | not run | no clubs asked for: the club comes from the account |
| A new account without a club | clubs and nations | unchanged |

Commands, on a build with accounts on (made-up account server, no real account):

- `node tests/e2e/accounts-redesign.e2e.mjs http://127.0.0.1:3308`: Chromium 1440 (fr, ru), 1100; WebKit 1440, 390 (fr, de), 320. All pass.
  Against the former build, the same step fails with « B11 no clubs ».
- `node --test tests/*.test.mjs`: 1,488 pass. B11 and B12 were written first and seen failing.
- CI bundle budgets: JavaScript 1,440,062 of 1,441,792 bytes; CSS 162,673 of 163,840.

Limits:

- B13 (the window opening before the catalogue) was seen once, as a page error, and not again in 17 further openings. The missing
  check is visible in the code and is now there; the fix itself has no reproduction.
- The German home raised React error 418 (a text differing between server and browser) at random on the local servers, the
  former build included; 0 of 15 loads in production. It failed the first German run; the second passed. Cause not found.
- `consent.e2e.mjs`: cut at 112 s, same result on both builds. E18 fails because the pointer stays on the link from one
  page to the next. E14 did not run (no sign-in form found).
- No physical iPhone; no real account created.
