# Comptes, côté site (VI-38)

> Résumé : la connexion (Neon Auth, `@neon/auth`), l'état connecté, la route `/api/account/*` qui relaie
> l'API de compte, l'adaptateur de synchronisation des préférences, les pages `/connexion` et `/compte` et
> l'entrée de l'en-tête. Ce document fixe les modes de défaillance et le résultat attendu de chacun ; les
> tests (`tests/account-*.test.mjs`, `tests/e2e/accounts/`) ont été écrits d'après lui, avant le code.

Contract and seam: [PREFERENCES_UTILISATEUR.md](PREFERENCES_UTILISATEUR.md). Account API:
`backend/account/src/front.mjs`, `backend/account/FAILURE_MODES.md` sections 8 and 9.

## Pieces

| Piece | File | Role |
| --- | --- | --- |
| Switch | `src/services/account-switch.js` | `accountFeatures(env)`: `{ auth, sync, assistant, mcp }` from the environment; `accountsOn()`, `accountSyncOn()`, `assistantOn()`, `mcpOn()`: the same, frozen into the bundle at build time by `next.config.mjs`. |
| Neon server | `src/server/neon-auth.js` | `createNeonAuth` once, or null when the switch is off. |
| Auth route | `app/api/auth/[...path]/route.js` | Neon's handler (`auth.handler()`); 404 when off. |
| Account route | `app/api/account/[[...path]]/route.js`, `src/server/account-proxy.js` | Same-origin relay of the account routes (section 2), the Neon JWT added server-side. |
| Merge | `src/services/account-merge.js` | First sign-in merge, three-way merge after a 409. |
| Adapter | `src/services/account-sync.js` | `{ load, save, report }` for `setPreferencesSync`, the client of `/api/account`, the first-merge marker. |
| State | `src/services/account-state.js`, `src/hooks/useAccount.js` | The signed-in state, read anywhere (no provider needed), and the sync status. |
| Screens | `src/views/SignInPage.jsx` (`src/components/SignInScene.jsx`, `ClubChoice.jsx`), `src/views/AccountPage.jsx` (`src/components/AccountLetter.jsx`, `AccountParts.jsx`, `src/components/account/`, `src/services/account-page.js`, `followed.js`), `src/components/AccountEntry.jsx`, `src/components/AccountSync.jsx` | `/connexion`, `/compte`, the header entry and its menu, the adapter's mounting point (beside `PreferencesSync`). |

Environment, server side only: `NEON_AUTH_BASE_URL`, `NEON_AUTH_COOKIE_SECRET` (32 characters or more),
`ACCOUNT_API_ORIGIN` (the account front's Function URL origin, no path), and for section 16 `ASSISTANT_API_ORIGIN` and
`VEGA_MCP_ORIGIN`. The browser never sees them; it gets one boolean for each at build time.

## 1. The switch (`tests/account-switch.test.mjs`)

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| W1 | The site deploys to production with no Neon settings and shows a broken sign-in. | `NEON_AUTH_BASE_URL` or `NEON_AUTH_COOKIE_SECRET` absent, empty, not a URL, not https (http is accepted for 127.0.0.1 / localhost only), with a query or fragment, or a secret under 32 characters: `auth` is false. No « Se connecter » entry, `/connexion` and `/compte` answer the 404 page (not in `routeExists`, `notFound()`), `/api/auth/*` and `/api/account/*` answer 404, and the client bundle never requests `/api/auth` (the Neon client is imported lazily behind the build-time flag). |
| W2 | Neon is set but the account API is not deployed yet. | `auth` true, `sync` false: sign-in works; `/api/account/*` answers `503 SYNC_UNAVAILABLE` without calling anything; no adapter is set, so preferences stay in the browser exactly as today; `/compte` says « Synchronisation : indisponible ». Signing out does not empty the stores (they were never the account's). |
| W3 | `ACCOUNT_API_ORIGIN` is a URL with a path, a query, credentials, plain http on a public host, or garbage. | `sync` false (the same as absent), never a request to a half-understood address. A trailing slash is accepted (the stack's `FrontUrl` ends with one). |
| W4 | The flags of the bundle and the server disagree (a variable changed without a rebuild). | The server checks again on every request: a page that believes sync is on gets `503 SYNC_UNAVAILABLE` and shows « indisponible »; nothing errors. |
| W5 | A public page becomes dynamic or reads cookies because of accounts. | No session read in a layout or a page; `/connexion` and `/compte` are static; the state is fetched in the browser after hydration. The home page is untouched. |
| W6 | Every visitor, signed in or not, costs a request to `/api/auth` (a server call relayed to Neon) on every page load. | The session is read at page load only when the browser holds the hint `vega.account.hint.v1` (localStorage, the value `1`, nothing about the person). Without it the state is « signed out » at once and no request leaves. The hint is written when a read finds a session and just before leaving for Google; it is removed when a read answers « no session » (kept when Neon is out of reach). `/connexion` always reads (a browser whose storage was emptied but whose cookie lives is recognised there). Storage out of reach: no hint, so the read happens only on `/connexion`. `tests/account-hint.test.mjs`. |

## 2. The account route (`tests/account-proxy.test.mjs`)

Forwarding: `POST /api/account/session`, `POST /api/account/onboarding`, `POST /api/account/match`, `GET|POST /api/account/billing`,
`POST /api/account/checkout`, `POST /api/account/portal`, `POST /api/account/withdrawal`, `GET|PUT /api/account/preferences`,
`GET /api/account/export`, `DELETE /api/account` → the same path without `/api` on `ACCOUNT_API_ORIGIN`, header `X-Vega-Session: <Neon JWT>`.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| P1 | Another path is relayed (`/api/account/preferences/x`, `/api/account//session`, `/api/account/SESSION`, `/api/account/merge`). | `404 NOT_FOUND`, nothing forwarded. The catch-all `app/api/[...path]` keeps every other `/api/*` URL. |
| P2 | A known path with another method. | `405 METHOD_NOT_ALLOWED` with `Allow`. |
| P3 | A query string. | `400 INVALID_REQUEST` (no route takes one; never forwarded). |
| P4 | A cross-site page makes the browser write (CSRF: a form or `fetch` with the visitor's cookies). | Every POST, PUT and DELETE needs `Sec-Fetch-Site: same-origin` when the header is present, else an `Origin` equal to the site's own origin (built from `X-Forwarded-Host` or `Host` and `X-Forwarded-Proto`, since `next start` gives the handler a `localhost` URL whatever the address asked), and `Content-Type: application/json` (which a cross-site form cannot send without a preflight the route never answers). Otherwise `403 ORIGIN_REFUSED` or `415 UNSUPPORTED_MEDIA_TYPE`, and the session is not read. GET and its answer stay same-origin (no CORS header is ever set). |
| P5 | No Neon session, or an expired one. | `401 SESSION_REQUIRED` in the API's envelope; nothing forwarded. Neon out of reach: `503 AUTH_UNAVAILABLE`, `retry: true`. |
| P6 | The JWT reaches the browser, a log or a URL. | It is fetched server-side (`auth.token()`), put in `X-Vega-Session` only, never in an answer, a header back, a log line or an error. The browser's `Cookie`, `Origin` and other headers are not forwarded upstream. |
| P7 | A personal answer is cached (Vercel, a browser). | Every answer of the route, errors included, says `Cache-Control: no-store`; `dynamic = "force-dynamic"`. |
| P8 | The account API is down, slow or answers something else than JSON. | `502 ACCOUNT_UNREACHABLE` (`retry: true`) after 8 s at most (25 s for what asks Stripe, P8b), or on a non-JSON answer; no upstream text is shown. |
| P9 | The status or body of the API is altered (a 409's `revision`, a 503's code). | Status and JSON body passed through as they are, `If-Match` forwarded when it is a revision or `If-None-Match` when it is `*`, `Content-Disposition` kept for the export. |
| P10 | A huge body. | Over 4 MiB: `413 BODY_TOO_LARGE`, nothing forwarded (the API's own bound). |
| P11 | A preview, or beta.agonetic.com, opens a real payment page, changes a plan or stops a subscription: it shares the real accounts and the real Stripe. | `checkout`, `portal` and `withdrawal` answer `503 PAYMENTS_UNAVAILABLE` on every preview, before the session is read; the other routes work. |

## 3. First sign-in merge (`tests/account-merge.test.mjs`)

`mergeFirstSignIn(account, browser)`, both version-1 contracts.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| M1 | The browser's choices are lost when the account already has some, or the account's are overwritten. | Per key: the account's value at its « not chosen » value takes the browser's; any other value of the account wins (`focus`, `theme`, `leagues`, `country`, `homePriority`, `defaultSeason`, `competition`, `comparison`, `researchSettings`). |
| M2 | Onboarding is asked again. | `onboarded` is true if either is. |
| M3 | Favourites added before signing in are lost, or duplicated. | `lists` united by id, the account's first; inside a list of the same id, entries united by kind + id, the account's first (its version of a shared entry kept). An untouched default list (« Ma sélection », empty) of either side is not a choice: it does not add a list. Bounds kept: 100 lists, 5000 entries. |
| M4 | Saved searches and indices are lost or doubled. | `views` and `templates` united by id, the account's first, 50 each at most. |
| M5 | `activeList` names a list that no longer exists. | The account's when its lists are not the untouched default, else the browser's; always one of the merged lists. |
| M6 | The merge yields something the site's contract would change or refuse. | The result is checked with `validateContract`; if it throws or alters the result, the account's contract is kept unchanged and the problem goes to `report`. |

## 4. Merge after a 409 (`tests/account-merge.test.mjs`)

`mergeThreeWay(base, local, remote)`: `base` is the last contract loaded or saved by this browser.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| T1 | A change made on the other device is overwritten, or this one is. | Per top-level key: changed here since the base → this browser's value; otherwise the other device's. |
| T2 | Two devices add favourites at the same time and one set is lost. | `lists` per list id, entries by kind + id; `views` and `templates` by id: additions from both sides kept (the remote's order first). |
| T3 | An entry deleted on one device comes back. | An item present in the base and missing on either side is gone from the result. |
| T4 | The same item edited on both sides. | This browser's edit wins when it changed since the base, else the remote's (a list's name the same way). |
| T5 | `activeList` names a deleted list; every list is deleted. | It falls back to the first list; no list at all gives the default list. |

## 5. The adapter (`tests/account-sync.test.mjs`)

`createAccountAdapter({ api, accountId, readLocal, opened, storage, onStatus })` gives
`{ load, save, merge, keep, rebase, report, flush }`. A change of the stores is kept in `vega.account.unsent.v1` (localStorage: the
account as last known, the browser's contract, a save not answered yet and the first one before it that never was) until
the account holds it. `createWaitingAdapter`, in the same file, only keeps (A19).

A save of 20,000 characters or more (about 65 favourites) goes as what changed in the lists
(`src/services/account-changes.js`, type `application/vnd.vega.changes+json`): the account route reads the account's
document, puts the whole one back together, checks its fingerprint and saves it with the same `If-Match`. The account
API sees the same `PUT` as before. Failure modes C1 to C8:
[FAILURE_MODES_LONG_LIST_SAVES.md](audits/2026-12-27/FAILURE_MODES_LONG_LIST_SAVES.md).

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| A1 | First sign-in on a new account loses the browser's data. | `GET` gives `contract: null`: the browser sends its contract with `If-None-Match: *`. If another device saved first, the browser rereads the account on `409 STALE` and merges as in A2. It records the marker only after success. |
| A2 | First sign-in on this browser for an account that has data. | Merge (section 3); `PUT` with `If-Match: <revision>` only when the merge differs from the account's; the merged contract returned; the marker recorded only after the account holds it. |
| A3 | Signing in again on a browser that already merged re-adds what another device deleted. | Marker present for that account id: the account's contract is returned as it is, nothing written. The marker is per account id (`vega.account.merged.v1` in localStorage). |
| A4 | The browser's stores are not loaded yet when `load` runs (the merge would see empty stores). | `load` rejects (a failed load, tried again on the next change); nothing is written. `AccountSync` sets the adapter only once both stores are ready. |
| A5 | The account holds a contract of another version (a newer site). | Returned unmerged and unwritten: the seam stops the sync and reports it; the account is never overwritten. |
| A6 | `save` gets `409 STALE`. | Reload, three-way merge against the base (section 4), `PUT` with the new revision; up to 3 rounds, then a failed save (tried on the next change). When the merge could not be written, the next save starts from the old revision again, so that it merges too. The merged contract is returned so the seam re-applies it. |
| A7 | Two saves of the adapter overlap (the seam's and the sign-out's last save). | The adapter runs one request at a time; each uses the revision the previous one left. |
| A8 | The session expires mid-session (401) or the account is erased elsewhere (410). | 401: a failed save, the state module re-reads the session and, when it is gone, removes the adapter (stores kept; the marker stays, so the account wins at the next sign-in, but for the changes it had not received: A13, A19). 410: `report`, sync stopped. |
| A9 | The account API is unavailable (5xx, network). | A failed load or save; status « en échec, nouvel essai au prochain changement »; the UI never blocks. |
| A10 | `/compte` cannot say what the sync is doing. | `onStatus`: `syncing` (load or save running), `synced`, `failed` (with the reason, retried), `stopped` (with `report`'s reason); `/compte` shows « à jour », « en cours », « en échec », « arrêtée : <raison> », or « indisponible » (W2). |
| A11 | A body the server refuses (413 CONTRACT_LIMIT, 400 CONTRACT_INVALID, 422). | `report` with the API's message (sync stopped for that state); retried only after another change. |
| A12 | A star chosen while the account is still being read (a slow connection, the session not known yet) is overwritten by the answer. | The seam gives the loaded contract to `rebase`: what changed since the page opened is merged onto it (section 4, the page's opening as the base) and saved. |
| A13 | A change that could not be sent (offline, the API down) is lost at the next page: the account's older contract replaces it. | It is still in `vega.account.unsent.v1`: merged onto the account's contract at the next load, then saved. A star taken off stays off. |
| A14 | The page goes while its save is on the way: nobody knows whether it arrived, and putting the change back could undo what another device did since. | The save is kept with the revision it was made on. The account holds exactly it: it arrived. The same revision, or one write since that is another's: it did not, the change is merged. More writes since: the account is nearer to what the save held than to what was there before, over what the save changed: it arrived; back to what was there before: it arrived and was undone elsewhere; else it was refused (a page open since before those writes), and the change is merged. |
| A15 | The kept change outlives the account's stay on the browser, or a full storage leaves an old one. | Removed at sign-out and erasure, never written for an account whose marker is gone (a save answered after the sign-out), read for its own account only, removed when a newer one cannot be written. The late answer of an account that left removes its own only. |
| A16 | The account refuses the change for good (`FINAL`: over 2 MiB, invalid): kept, it is sent again at every page and no later change passes. | Not kept: at the next page the account's contract is back, and the sync goes on. |
| A17 | A second star, while the save of the first meets another device's (three exchanges): written back whole, this browser's lists erase what the other device added. | The seam takes the adapter's `merge` (section 4), star by star, for what changed here since the save left. |
| A18 | The answer of a save is lost and the page stays, or the next page opens before that save arrives: a star taken off afterwards, here or on another device, comes back. | A save without an answer is remembered until another one is answered, on the page and on the next, with the first unanswered one before it: A14's rule tells which of them the account holds. |
| A19 | Signed out without having asked to (the session ended by itself, Neon out of reach), the browser still shows the account's lists; a star given then is lost at the next sign-in, where the account wins (A3). | `createWaitingAdapter` keeps it in `vega.account.unsent.v1` for the one account whose marker is there (several: nobody knows whose it is, nothing is kept). The session ended: only what is added joins, nothing leaves the account, whoever was there. Neon out of reach: both, and the session is read again at the next change. Once the person is signed in on another tab, that one saves (`tests/account-tabs.test.mjs`, T8). |

## 6. Sign-out, sign-in, screens (E2E, `tests/e2e/accounts/`)

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| O1 | The last changes are lost at sign-out. | « Se déconnecter » first saves the current contract through the adapter (`flush`); only when it succeeded: `setPreferencesSync(null)`, `clearPreferences()`, the marker of that account removed (the stores no longer hold its data, so the next sign-in merges only what is added meanwhile), Neon's `signOut()`. |
| O2 | That last save fails. | The person is told (« Vos derniers changements n'ont pas pu être enregistrés sur le compte. ») and chooses « Se déconnecter quand même » or « Annuler »; cancelling changes nothing. |
| O3 | The next person on the browser inherits or merges the account's data. | After sign-out the stores hold « nothing chosen » (the theme kept, a device setting). |
| O4 | `?next=` sends the person to another site (open redirect) or to a script URL. | Only a same-origin path: starts with one `/`, not `//` or `/\`, no scheme, no control characters, at most 512 characters, and not `/connexion` itself; anything else gives `/`. |
| O5 | Sign-in errors are cryptic. | Plain French: wrong address or password, account already exists, password too short (8), invalid address, too many attempts, service unreachable. Never the address in a URL or a log. |
| O6 | The header jumps when the state arrives. | The entry has a fixed size from the first paint (an empty slot of the same size while unknown). |
| O7 | Google sign-in breaks. | `signIn.social({ provider: "google", callbackURL, errorCallbackURL })` with same-origin URLs; an error is shown in plain words (the return: section 9). Against the local stand-in Google is not configured: only the error path is exercised here. |
| O8 | Export or deletion fails silently. | « Exporter mes données » downloads `agonetic-account-export.json` from `GET /account/export`. « Supprimer mon compte » asks to type « SUPPRIMER »; `503 DELETION_UNAVAILABLE` and `409 SUBSCRIPTION_ACTIVE` are told in plain words, nothing is signed out; after the second the level is read again, so the page shows where to cancel a subscription it did not know; an end nobody knows (no answer, `STORE_UNAVAILABLE`, `INTERNAL`) is never told as « rien n'a été effacé ». Success signs out, empties the stores and goes to the home page. |
| O9 | An address, a token or an account id ends in analytics, logs, URLs or error reports. | None in a URL (`/compte` takes no parameter, `?next=` only a path), no `console` line carries them, the adapter's errors carry the API's code and message only. Vercel Analytics sees URLs only. |
| O10 | The CSP blocks the flow. | Everything is same-origin (`/api/auth`, `/api/account`); Google's sign-in is a top-level navigation, which `connect-src` does not govern. No CSP change. |
| O11 | The site is open in two tabs: signing out in one empties the stores they share, and the other, still signed in, saves them empty over the account (when Neon is slow to end the session, or does not). | The hint that this browser holds a session is removed before the stores are emptied. The other tabs hear it, or read it before their next load or save, their own « Se déconnecter » and the end of the welcome included: signed out there too, nothing written (`tests/account-tabs.test.mjs`). |

## 7. The screens' look (`tests/account-summary.test.mjs`, E2E)

Second design of `/connexion`, `/compte` and the header entry (24 November 2026; the first one was refused as too
bare). `/compte` and the header's menu were redrawn since: sections 10 and 12. `/connexion` is a screen of its own, without the
site's header; its panel is the scene of section 13 since 24 December 2026. `/compte` shows who is signed in, what the account keeps and the state of the sync.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| S1 | The monogram shows a wrong or empty letter. | `accountInitial(user)`: the first letter or digit of the name, else of the address before « @ », as a capital (« é » gives « É »); nothing readable gives `""` and the tile stays empty. Never more than one character of the address. |
| S2 | `/compte` opens before the stores are loaded (`currentContract()` is null) or with a damaged value. | `accountSummary(null)` gives zero counts; it never throws. |
| S3 | A club saved in two lists is counted twice. | Counts are per kind of distinct ids over every list: clubs, nations, players, matches; an entry of another kind or without an id is ignored. |
| S6 | Changing between « Se connecter » and « Créer un compte » loses the address typed, or keeps a stale error. | The address stays, the password and the error are cleared, the browser's password manager gets `current-password` / `new-password`. |
| S7 | The password cannot be checked before sending. | An eye button shows or hides it (`aria-pressed`), without changing the value. |
| S9 | The screen without the site's header leaves no way back. | The wordmark links to `/`, and « Fermer » goes back to `?next=` (same rule as O4). |
| S10 | The header entry changes width between its states. | Since 1 December 2026 its width follows its label, in each language, from 1024 px up; below, a round of one size in every state. |

## 8. Forgotten password and address confirmation (`tests/account-code.test.mjs`, E2E phase `verify`)

Both use a six-digit code sent by Neon Auth's Email OTP plugin,
as steps of `/connexion`: « Confirmer l'adresse », « Mot de passe oublié », « Nouveau mot de passe ». Neon's
settings these steps are written for: verification required, by code, a code sent at sign-up, none at sign-in
(the site asks for it), auto sign-in after verification. The site also works with verification off, as before.

Since 28 December 2026 Neon makes the codes and our account API sends them, from our own sender and in the site's language
(`backend/account/DEPLOYMENT.md`, section 8). `src/server/auth-language.js` adds the language to the browser's name that
`/api/auth` forwards, for the requests that send an e-mail (`tests/auth-language.test.mjs`).

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| R1 | Sign-up with verification required leaves the person on the form, with no session and no word. | A sign-up answer without a session token opens « Confirmer l'adresse »: the address (on the screen only, never in a URL) and the code field. With a token (verification off) the person is signed in as before. |
| R2 | Sign-in with an address never confirmed ends on an error with no way on. | `EMAIL_NOT_VERIFIED`: the same step opens and the site asks for one code (`emailOtp.sendVerificationOtp`, type `email-verification`). |
| R3 | The code is pasted with spaces or text around it, or is incomplete. | `cleanCode(text)` keeps the digits, six at most. With fewer than six nothing is sent and the field takes the focus. The field is `inputMode="numeric"`, `autoComplete="one-time-code"`. |
| R4 | A wrong, expired or used-up code. | `INVALID_OTP`: « Code incorrect. » · `OTP_EXPIRED`: « Ce code a expiré. Demandez-en un nouveau. » · `TOO_MANY_ATTEMPTS`: « Trop d'essais. Demandez un nouveau code. » The code field is emptied and focused; the address and the passwords typed are kept. Neon forgets a code after the last two and calls anything typed next « wrong »: their message stays until another code is sent, which is offered at once. |
| R5 | The e-mail does not arrive, or « Renvoyer le code » is hammered. | « Renvoyer le code » asks for a new code, then is disabled for 30 s; its failure reads as O5. |
| R6 | The address is confirmed but Neon opens no session (auto sign-in off). | After `emailOtp.verifyEmail` the session is read; without one the site signs in with the password still in memory from the previous step. |
| R7 | « Mot de passe oublié ? » tells who has an account. | The answer and the screen are the same whether the address has an account or not: the code step opens. An empty address sends nothing (focus on the field). |
| R8 | Neon's server knows only one of Better Auth's two request routes. | `emailOtp.requestPasswordReset`; a 404 falls back to `forgetPassword.emailOtp` (the route Neon documents). |
| R9 | A wrong code or a short password sends the person back to the start. | « Nouveau mot de passe » holds the code and the new password (8 characters at least, the eye button, `new-password`) on one screen; an error keeps the step, and all but a wrong code. |
| R10 | After the reset the new password must be typed again. | A successful `emailOtp.resetPassword` is followed by `signIn.email` with the address and the new password, then `?next=`. If that sign-in fails: « Connexion », the address filled, « Mot de passe modifié. Connectez-vous. » |
| R11 | A step loses the address, or keeps a password longer than needed. | « Retour » gives « Connexion » with the address kept. The password survives only from sign-up or sign-in to the confirmation that follows (R6); codes and passwords are cleared on every other change of step and after success. |
| R12 | A phone reloads the page on the way back from the e-mail, and the code has nowhere to go. | A step that waits for a code is kept in the tab (`vega.signin-step`: the step and the address, never a password nor a code) and opens again at the same address. Leaving the page, « Retour » or an accepted code forgets it. The other steps live in memory; only `?mode=creer` and `?mode=oubli` open one. |
| R13 | A step has no title, no focus, or says nothing to a screen reader. | Each step has its `h1` and focuses its first empty field (« Créer un compte » on a phone, its title: the clubs come first, and a field opened the keyboard over the form); errors are `role="alert"`, « Code envoyé » is `role="status"`. Google's button and « ou » show only on « Connexion » and « Créer un compte ». |

### Password changes from Security

The settings flow uses a [Neon Auth reset link](https://neon.com/docs/auth/guides/password-reset).
The account API sends the e-mail, and Neon's link returns the browser to `/api/recuperation`. That handler redirects to
`/connexion?mode=reinitialisation` and passes the token in the URL fragment. The recovery component removes
the fragment immediately and keeps the token in memory. It accepts a new password with or without a signed-in
session and calls `resetPassword` once per submission. Missing, invalid and used links lead back to Security
or to the signed-out recovery flow. The managed setting **Revoke sessions on password reset** controls session
revocation. A successful reset prompts the user to sign in again.

## 9. The return from Google (`tests/account-return.test.mjs`, E2E phase `on`)

Google's sign-in leaves the site: the browser goes to Neon, then Google, then Neon's callback, which sends it back
to the site. A refusal on the way (Neon or Google) used to end on Neon's own error page, and a return whose session
could not be opened showed the page signed out without a word (24 November 2026, the owner's report).

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| G1 | Neon or Google refuses the sign-in and the person lands on Neon's error page, off the site. | `signIn.social` gets `errorCallbackURL`: the site's absolute `/connexion` with the same `next` (Neon resolves a relative path against its own host). `callbackURL` is unchanged (the site's origin + `next`). |
| G2 | `/connexion?error=<code>` shows nothing, or shows the raw code alone. | One plain French sentence in the usual error place (`role="alert"`): `account_not_linked` says the address already has an account with a password never confirmed: sign in with it and confirm the address first; `access_denied` says the Google step was cancelled or refused; any other code gets the generic sentence followed by the code in parentheses, so it can be reported. The address and password fields are not marked as wrong: the error is not theirs. |
| G3 | The code in the address carries text meant to be shown (an address, a script, a long string). | Only a code of letters, digits, `_` and `-`, 64 characters at most, is ever shown; anything else reads as the generic sentence alone. `error_description` is never shown. |
| G4 | The error stays in the address: a reload or a shared link shows it again. | Read once on arrival, then `error` and `error_description` are removed from the address; `next` and every other parameter are kept. |
| G5 | The return carries `neon_auth_session_verifier` but the session cannot be opened (Neon answers 400, or no user): the page shows « Se connecter » without a word. | The session read finds no user while the verifier is in the address: the person is sent to `/connexion?error=<the code get-session answered, else session_not_opened>&next=<the page, without the verifier>` (the address replaced, not pushed). |
| G6 | A return with a verifier is never read because this browser holds no hint (W6). | The verifier in the address counts as a reason to read the session, like a forced read; without a verifier the hint rule is unchanged (no read without the hint, nothing more read). |
| G7 | G5 throws, loops or leaves the site. | `refreshSession()` still never throws; `next` follows O4 (a path of this site, never `/connexion`); `/connexion` carries no verifier, so it cannot send itself again. |

What the stand-in cannot show: Neon's real refusals on the way back (its codes are Better Auth's: `account_not_linked`,
`state_mismatch`, `please_restart_the_process`…) and a real verifier. The E2E opens `/connexion?error=…` as Neon would
send it, and returns with a verifier the stand-in does not know (it answers no session, as Neon's 400 does).

## 10. The account page « Lettre » and the header menu (`tests/account-page.test.mjs`, E2E phase `on`)

The page was redrawn on 24 December 2026 (section 12). The rules below that name the menu, the anchors, the password,
the sync and the deletion still hold.

The owner's choice of 24 November 2026, after two refused passes: `/compte` holds the account and the settings in one
narrow column read down the page. « Mon compte. » in the logo's letters, the address, the plan and « Se déconnecter »;
then Favoris (clubs, players, nations, and the competitions the home page follows, with « Modifier » opening the home
page's picker: they are no longer a setting of their own), Paramètres (`#parametres`: theme, « Français » as a quiet
row, the home country with « Automatique ») and Sécurité (`#securite`). No tab, no frame, no count. The default season
and the home priority stay in the contract and are synced, but have no control: the home page applies the home
priority, no page opens on the default season yet. The signed-in
header entry opens a menu: who is signed in, « Mon compte » (`/compte`), « Paramètres » (`/compte#parametres`),
« Se déconnecter ». The pure rules are in `src/services/account-page.js`.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| C1 | « Paramètres » opens the page at the top, or the anchor is lost on the way. | `/compte#parametres` lands on the settings once the session is read (their top under the header, within 80 px of it), and the address keeps `#parametres`: the season sync (`FootballContext.updateQuery`) rewrites the query, never the hash. « Mon compte » opens `/compte` at the top. Already on `/compte`, both still move the page (Next changes the address without a `hashchange`: the menu tells the page). |
| C2 | A Google-only account is offered a password reset. | Only show the e-mail action if Better Auth's `listAccounts()` returns a `credential` provider. Hide the action while loading and after a lookup failure. |
| C2-link | Account settings collect passwords, confirm an unsuccessful send or resend immediately. | « Recevoir un lien par e-mail » calls Managed Better Auth's `requestPasswordReset` with the signed-in address. Allow an immediate retry after failure. After success, show the destination and pause resends for 30 seconds. |
| C3 | The page talks about the sync when it works, or says nothing when it does not. | `localizeSyncNote(sync, syncOn, t)`: `null` for `idle`, `syncing`, `synced` and any unknown state; « Synchronisation en échec » (detail: the reason, then « Nouvel essai au prochain changement. »), « Synchronisation arrêtée » (detail: the reason) or « Synchronisation indisponible » otherwise, and always « indisponible » when the switch has no sync (W2). The block `.account-syncblock` is always there with `data-state`, empty when all is well. |
| C6 | The menu cannot be opened or closed without a mouse, or traps the person. | The entry is a `button` with `aria-label="Mon compte"`, `aria-expanded`, `aria-controls` while open. A mouse opens it on hover and closes it 180 ms after leaving; a click on a hovered entry keeps it open; a tap toggles it. Keyboard focus (`:focus-visible`) opens it and Tab goes into its links; Escape closes it and puts the focus back on the button without opening it again; a pointer down outside and a change of page close it. Signed out, the entry stays the link « Se connecter » (no menu, no `aria-expanded`). Its width follows its label (S10). |
| C7 | « Se déconnecter » from the page or the menu loses the last changes. | Both go through the same `signOut` (O1 to O3): a failed last save is told (« Vos derniers changements n’ont pas pu être enregistrés sur le compte. ») with « Annuler » and « Se déconnecter quand même ». From `/compte` the person then lands on `/`. |
| C8 | Deletion becomes one click, or export stops working. | Unchanged contracts: « Supprimer mon compte » asks to type « SUPPRIMER » before « Supprimer définitivement » is enabled, and its refusals read as O8; « Exporter mes données » downloads `agonetic-account-export.json`. Both only with the account API (W2). |

## 11. Account onboarding (`tests/account-onboarding.test.mjs`, E2E `tests/e2e/accounts-redesign.e2e.mjs`)

Approved direction (29 Nov 2026, GitHub #294 / Linear VI-178): a calm popup card over the site (centered 540 px card on desktop, bottom sheet on mobile ≤ 640 px, dark and light themes) opened once for every newly created account regardless of authentication method (Email+Password, Google OAuth) or plan, controlled by `account.accounts.is_onboarded` on AWS RDS (independent of `preferences.onboarded` / `onboardingComplete`). Existing accounts are backfilled to `is_onboarded = true` by `004_onboarding.sql`. Four steps (*Bienvenue.*, *Vos compétitions.*, *Vos équipes : Clubs & Sélections.*, *Vos joueurs.*); no country selector (remains automatic, editable in `/compte#parametres`).

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| B1 | The popup flashes for signed-out visitors, when accounts or sync are off, while `isOnboarded` is unknown, or on `/connexion`, `/compte` or static legal pages. | `shouldShowOnboarding({ pathname, status, isOnboarded, syncOn })` returns `true` only when `syncOn === true`, `status === "signed-in"`, `isOnboarded === false`, and `pathname` is not `/connexion`, `/compte` or a static legal page. The dialog component is lazy-loaded only when `true`. |
| B2 | A new account signs up with Email+Password or Google OAuth and lands on Vue d’ensemble (or another content page). | `POST /api/account/session` returns `isOnboarded: false`; the popup opens in context over the page. |
| B3 | An existing account created before `004_onboarding.sql` signs in. | `POST /api/account/session` returns `isOnboarded: true`; the popup never opens. |
| B4 | Finishing (« Terminer ») drops favourites added before sign-up, duplicates entries, or leaves preferences unsaved on reload. | `mergeOnboardingEntries` appends selected clubs, nations and players to the active list (`Ma sélection`) deduplicated by `kind:id` without removing existing entries. Selected competitions update `favoriteLeagueIds` and `focus` only if the user interacted with the competitions step. The preferences adapter flushes `PUT /api/account/preferences` first, then `POST /api/account/onboarding` marks `is_onboarded = true`; reloading never opens the popup again. |
| B5 | Skipping (« Passer » or `Escape`) overwrites preferences or traps the user on reload. | Does not touch local preferences or lists; calls `POST /api/account/onboarding`, closes on success, and never reappears on reload. |
| B6 | `POST /api/account/onboarding` fails (5xx, network). | Popup stays open, shows a plain French error (`role="alert"`), preserves selections, and lets the user retry cleanly. |
| B7 | Public suggestion or search endpoints fail or return empty. | The step degrades gracefully (manifest competitions remain selectable; teams/players show a quiet empty message), never throws and never blocks « Passer » or « Terminer ». |
| B8 | A country picker sneaks into onboarding. | No country control is rendered (stays automatic, editable in `/compte#parametres`). |
| B9 | Accessibility or mobile layout breaks. | `role="dialog"`, `aria-modal="true"`, focus enters the dialog, `Escape` triggers skip when idle, 4 thin progress indicators, single « Passer » control, centered 540 px card on desktop and bottom sheet on ≤ 640 px with zero horizontal overflow, dark and light themes, `prefers-reduced-motion` respected. |
| B10 | `account.accounts.is_onboarded` interferes with `preferences.onboarded` (`onboardingComplete`). | Kept separate: skipping onboarding does not change `preferences.onboardingComplete`, and browser preference merges do not alter `account.accounts.is_onboarded`. |
| B11 | The popup asks for clubs again right after one was chosen on the sign-up screen (section 13). | `followsClub(research)`: with a club in any list, the third step offers the national teams only, under their own title; without one, clubs and national teams as before. Decided when « Bienvenue » is left, so that finishing, or a failed save (B6), does not change the steps under the person. The club already followed is kept, once (B4). |
| B12 | The national teams never show: « Aucune sélection ne correspond ». `/api/nations` answers `{ data: { nations } }`, unlike the rankings. | `normalizeSuggestedNations` reads both shapes. |
| B13 | The popup opens before the competitions catalogue has arrived. | The list is read as empty, then fills in; the page never falls over. |

## 12. What the person follows (`tests/followed.test.mjs`, `tests/account-page.test.mjs`, E2E `tests/e2e/accounts-redesign.e2e.mjs`)

Third design of `/compte` (24 December 2026, approved on an interactive desktop and mobile mockup). Three tabs take
the place of six: « Suivi » opens the page (the next matches of the followed clubs, their season as the model
projects it, the last grades of the followed players), « Fantasy », and « Réglages » holds everything else on one
page. The former addresses still lead to their content. Pure rules: `src/services/followed.js`. No new API route: the
matches come from `/api/read/home-favourites`, a season from its fixtures, its official table and `/api/forecasts/season`, a player from
`/api/read/player`.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| F1 | A club kept in two lists shows twice, or stays followed after its star is taken off. | One row per kind and id over every list; taking it off removes it from every list; « Annuler » puts it back at its place in each of them, and keeps what was starred since. |
| F2 | A match between two followed clubs is listed twice, or the match of a followed player's club reads as « yours ». | One row per match, both clubs marked. Only a followed club or nation makes a match. |
| F3 | A club outside the projected leagues shows 0 %, or an empty chart. | Its row keeps the crest and the name, the figures are « – », no chart. |
| F4 | One slow or failed read blanks the page. | Each part waits and fails alone: the names and stars never depend on a read. |
| F5 | A match without a forecast shows 0 % or a flat bar. | No bar. |
| F6 | A player who did not play, or played under 20 minutes, gets a grade of 0. | The last six matches played; one under 20 minutes has a mark without height. The figure is his last known grade, « – » without one. |
| F7 | An old injury reads as current, or a rest reads as an injury. | Only an injury, an illness or a suspension that covers today. The source sometimes never closes one: without an end date it is over once he has played after its first day. |
| F8 | The three figures of the top invent something. | Each shows only when its data is there: a match between two followed clubs, else the next one; the best title chance of 1 % or more; the best grade of the matches shown. |
| F9 | A long selection floods the page. | Seven matches, six clubs and six players, then « Afficher les N autres ». |
| F10 | Nothing followed leaves a blank page. | Each part says so, with « Ajouter ». |
| F11 | An address from before (`#securite`, `#abonnement`, `#notifications`, `#assistants`, `#favoris`, `#parametres`) opens the wrong place. | The same content, in « Réglages » or « Suivi », its top under the header. |
| F12 | The search adds something already followed, or adds in silence. | It is marked as followed; choosing it again takes it off. |
| F13 | The points shown are the sum of the results, while the league took some away (Marseille: 27 won, 26 official). | The rank and the points of the official table; without one, neither is shown. |
| F14 | « Afficher les N autres » reads three answers for every player at once: 264 for 100 players, the end of the list after 6 s, and past some 90 players the browser's queue is full, so the rest shows « – » for good. | The first six rows, which the three figures of the top need, are read at once; a further row is read when it comes near the screen (200 px), its grades first, and gives its place up when it is scrolled past. What it read stays. The best grade of the top is then that of the rows seen. |

## 13. The sign-in screen (`tests/replay-scene.test.mjs`, E2E `tests/e2e/accounts-redesign.e2e.mjs`)

Same date and approval. The form keeps every rule of sections 6, 8 and 9. The photograph gives way to a scene: a real
match played again minute by minute with the chances of the site's live model; on « Créer un compte », the choice of a
club and what its season looks like. The matches are facts of the past, kept in `public/branding/vega/replays.json`
(`dashboard/scripts/build-replays.mjs` writes it from the public API).

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| V1 | The scene delays or breaks the form. | It loads after the form, apart. Without its data, with a damaged file, or when its own code cannot be read, its panel stays empty and the form works. On `/compte` a tab that cannot load says so; the other tabs and « Se déconnecter » still work. |
| V2 | The movement cannot be stopped. | « Mettre en pause » is always there; nothing moves under `prefers-reduced-motion` (the finished match is drawn) or while the tab is hidden. |
| V3 | The score, the curve and the result disagree. | The score is the goals up to that minute; the chances step at a goal and end at 100 or 0 % on the real result. A file where they disagree is not played. |
| V4 | A club is followed by someone who only looked, twice, or is lost on the way. | The choice stays on the screen until « Créer le compte » or « Continuer avec Google » is pressed, then joins the browser's favourites once; the first sign-in merge (M3) carries it to the account. |
| V5 | A club outside the projected leagues breaks the panel. | Its name and crest, and its next matches when there are any. |
| V6 | The suggested clubs do not load. | The search and the form still work. |
| V7 | What is typed, filled in by the browser or refused puts lines or coloured blocks around the fields. | A field is one plain fill: lighter while typed in, red when refused, the same under the browser's own filling. Its name moves up once it holds something. No border, no ring; an outline shows only in the high-contrast modes. |
| V8 | The match played above the form moves on a phone (hugo on his iPhone, 28 December 2026: « remove the animations its not good »). | Under 820 px no match is played nor read: the logo, then the form. « Créer un compte » keeps its clubs, without the fade. A phone held sideways has the computer's two columns and the finished match, still. |
| V9 | What stands above the form on a phone looks cut (hugo on his iPhone, 29 December 2026: « ugly »): an empty framed panel under the status bar, a cross that turned blue. | Under 820 px the logo, the cross and the clubs stand on the page itself, with no frame and no large crest behind the chosen club. A tap never colours a link (`a:hover` only with a real pointer). |

To look at these screens without any account server: `node tests/e2e/support/account-preview.mjs <site> <port>` serves
the site with a made-up person signed in.

## 14. The plans: locked blocks and `/offres` (`tests/plan-access.test.mjs`, `tests/plans-page.test.mjs`, E2E phase `paywall`)

What each plan opens is one grid, `dashboard/shared/plan-access.js`, read by the site and by the gate in front of the
data (`backend/account/src/access-rules.mjs`). `VEGA_PAYWALL` says what the site does with it:

| `VEGA_PAYWALL` | The site |
| --- | --- |
| `off` or absent | As before: everything open, `/offres` is a 404. On a Vercel preview, absent means `preview`; in production the word has to be written (P13). |
| `preview` | Plays a plan without an account: `/?plan=visitor`, `free`, `plus`, `pro` or `founder`, kept for the tab. The data are not protected. Refused in production. |
| `on` | The level is the account's. To be set with the switch at the edge, in the order of `backend/account/DEPLOYMENT.md` section 6. |

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| P1 | The paywall changes the site while it is off. | Every block is open; a reserved read goes as before, without a pass. |
| P13 | In production, `VEGA_PAYWALL` is missing or mistyped, or is `on` while a setting of the accounts is missing: the switch reads as off, and the three analyses answer everyone. | The build stops and names the setting (`paywallProblem`, called by `next.config.mjs`); the site already online stays. |
| P2 | The wrong level. | Visitor 0, free 1, Plus 2, Pro 3, founder 4; while the account loads or cannot be read, unknown. |
| P3 | A person who paid is sold what they have, because the level is not known yet. | An unknown level waits; an account out of reach shows the failure and « Réessayer », never a price. |
| P4 | A locked block still asks for its data. | The read is not sent. |
| P5 | The pass leaks to the public reads, and splits the cache. | It goes with the reserved reads only. |
| P6 | The pass ends (10 minutes) while the person reads. | Renewed once, the read asked again once. |
| P7 | The plan ends while the page is open. | The refusal locks the block; nothing is asked in a loop. |
| P8 | The preview opens the paid blocks in production. | Refused there. The server and the browser draw the same first page. |
| P9 | The site and the gate disagree on a block's plan. | Same grid, checked. |
| P10 | A paid block that fails, or has nothing, leaves a hole: the subscriber thinks the plan is not open. | `Missing` (`UI.jsx`): nothing while it loads, « Chargement impossible » with « Réessayer » when the read failed, « Aucune donnée disponible. » when there is none (404). |
| P11 | A lock sells a block the player cannot have (too few minutes). | `none` on `PlanGate`: the block says there is none, no price. |
| P12 | The accounts are out of reach when the CSV is asked. | The button says so and reads the plan again on the next click; a refusal (401, 403) reads it again too. |
| P14 | The lock of the pass maps or of the ball sells a view the player or the match does not have. | A locked player map says coverage is unknown. Only an authorized view reads the player's season passes and reports known gaps. The ball uses the match's public `/territory` to check availability. Actions that do not fit the match's shots are not drawn. See `tests/player-scouting-coverage.test.mjs`, `tests/player-passes.test.mjs`, `tests/ball-track.test.mjs`. |
| P15 | A player's passes are read without Pro, through another address or a page of the site. | `/api/players/{id}/passes` is refused at the edge below level 3 (`edge-gate.test.mjs`); a visitor's or a Plus page never asks for it. |
| O1, O3 | The table under the plans promises a feature that does not exist, or a language lacks one. | The ticks are read from the grid, the rows name every feature of it and nothing else in each language, and each feature is locked somewhere on the site. |
| O5 | A row cannot be found on the site, or free and paid rows are mixed up. | A row that stands for one block bears that block's own title in the 8 languages; on each page the rows go from Free to Pro. |
| O6 | A lock names a block without saying what it holds, or in other words than `/offres`. | Each lock carries the sentence of its row (`says`, `lock.*` of the tools packs), checked in the 8 languages; a visitor also reads the free days before the price. |
| O2 | A price is missing, or the year costs more than twelve months. | Checked for each paid plan. |
| O4 | The page's texts in 8 languages weigh on every visitor. | They stay on the server. |

End to end (`paywall.e2e.mjs`), W1 to W13, with the real Stripe code in front of a stand-in of Stripe: a visitor and a free account are locked and nothing is asked; signing in from
a lock comes back to the page; the order says its conditions, then names the account, the plan and the period; paid, the page says so and the blocks open; Plus does not
open Pro, whose CSV is refused to it and saved once on Pro; a subscriber changes plan in the portal; accounts out of reach sell nothing; the online withdrawal
stops the subscription, and a plan that has ended locks again.

What is refused, and by whom. A lock drawn by the site protects nothing, so each paid figure is refused by a server:

- **At the edge** (EdgeGate, before the cache): the reads the grid names, with everything under them. A match's
  `/advanced` is reserved whole; the three figures its summary shows to everyone (field tilt, box entries, xT) have
  their own public read, `/territory`.
- **On the site's server** (`POST /api/analyses/{kind}`, `src/server/reserved-analyses.js`): the match plan and the
  similar profiles, worked out from public facts, and the CSV export (Pro), whose file is made there. The level comes from the account API, never from the browser.

| # | What can go wrong (`tests/reserved-analyses.test.mjs`) | Expected outcome |
| --- | --- | --- |
| R1 | A visitor or a lower plan asks for an analysis. | 401 or 403 with the level it takes, and nothing of the answer. |
| R2 | The accounts do not answer. | 503: nothing opens by accident. |
| R3 | The paywall is off, or it is a preview. | Everyone is answered, no account is asked. |
| R4 | The browser sends a level. | It counts for nothing. |
| R5 | The question is malformed or too large. | 400 or 413, never an exception. |
| R6 | The calculation is shipped to the browser again. | Checked: no file outside `src/server` holds it. |
| R7 | The similar profiles change with the move. | Same order, same rules as before. |
| R10 | A player is compared with everybody of the position in all competitions (7,274 defenders in 2025/2026): the question is over the limits, and the list is empty without a word. | `similar-profiles` takes 15,000 rows and 2 MB; the other kinds keep 512 KB. |
| R8 | A CSV is made without the plan, or by the browser. | 401 or 403 and no file; checked: only `ExportButton` saves a CSV, and it asks the server. |
| R9 | A spreadsheet shows the CSV in one column, garbled, or runs a name as a formula. | UTF-8 mark; « ; » and a decimal comma where the language writes one; quotes doubled, leading `=+-@` dropped. |

A player's halves in one match are reserved like the season's.

Two limits, by nature. The export refuses the file, not the table on screen, which stays free. And public facts stay public (shots, line-ups, minutes, birth dates): someone may work something out of them,
without our result or our method.

## 15. Buying and withdrawing (`tests/withdrawal.test.mjs`, E2E phase `paywall`)

« Passer à Plus » opens the order (`PlanOrder.jsx`) before Stripe's page. It says what the law asks to be said next to
the button: the price with taxes and its period, the date of the first payment after a trial (offered only to somebody
who never subscribed: if Stripe knows the address already, the order says that the payment is today and waits for a new click), the renewal, how to cancel, the 14 days, the reminders, and the terms of the visitor's region
(`content/legal-regions.js`). The button says that it commits to pay. A subscriber changes plan in Stripe's portal, open on
the plan and the period chosen, which gives its own price.

Back from the payment (`/offres?paiement=ok`), `awaitPlan` (`services/account-state.js`) reads the account's level until the plan opens,
about 40 seconds, on whatever page the person walks to meanwhile. Nothing is sold until then, and the address keeps `paiement=ok`, so a
reload waits again. Once open, the page gives the date of the first payment and the way back to the page whose lock led here.

« Mon compte » reads the subscription apart from the level: while it is read, or when it could not be, no plan and no date is shown,
and « Réessayer » reads it again. After the portal it is read again at Stripe until its word is in. The part « Offre » gives the price
paid and the change to come; a past subscriber finds the invoices there, and one whose payments all failed, the card to change.

| # | What can go wrong (`tests/purchase-path.test.mjs`) | Expected outcome |
| --- | --- | --- |
| A1 | A state of the subscription shows the name of its key, because a language lacks its text. | Every state the view can give is read in the 8 languages. |
| A2 | The plan and the period chosen signed out are lost while the account is made. | Both are in the address the sign-in comes back to, tab included. |
| A3 | The browser refuses its storage. | The way back is not offered; nothing else changes. |
| A1b | A date that is no longer true: a renewal whose news is late, a subscription stopped before its term. | No date is given; the plan open is the one the server says. |
| P8b | A deletion or a payment page takes Stripe longer than the relay waits, and « failed » is said of what goes on. | 25 seconds for what asks Stripe, 8 for the rest (`tests/account-proxy.test.mjs`). |

`/retractation` is the online withdrawal the EU asks for since 19 June 2026. It exists whatever `VEGA_PAYWALL` says, without
signing in, and is linked from the footer, « Mon compte », the confirmation e-mail and the terms.
The statement is the form: one sentence (`letter` in `i18n/subscription-server.js`) whose two blanks are typed in place.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| L1 | A person withdraws, signed in. | Stopped and refunded at once; a receipt by e-mail with the time; the team is told. |
| L2 | Somebody types another person's address. | Nothing of that person is stopped: without that account's session, the team checks and does it. The team reads the address of the session as the account API gives it, never as the page claims. |
| L3 | The accounts or Stripe do not answer. | The statement still counts: it goes to the team, told to look in Stripe first, for it may be done already. |
| L4 | Too late, or no subscription. | Said as it is; no subscription, before the click already. |
| L4b | Sent twice, or during the free days. | « Already stopped », and « nothing was charged » in place of a refund. |
| L5 | Neither done nor told to anyone. | An error: to be sent again. |
| L6 | The form is used to send messages to others. | The receipt carries a name (no link, no telephone number) and addresses, nothing else; 5 per address (IP) in 10 minutes. |
| L7 | A language lacks a text. | Checked for the 8. |
| L8 | The terms' page changes shape, and the confirmation e-mail no longer finds their text. | Its marks are checked. |
| L9 | The form is sent with something missing, or the receipt goes to a mistyped address. | Nothing leaves: each missing blank turns red in its place. The receipt follows the subscription's address until another one is typed (E2E `tests/e2e/accounts-redesign.e2e.mjs`). |
| L10 | The receipt cannot be sent. | The page says so, with the time of the statement, to be kept. |
| L11 | « Confirm » is tapped before the page's code is there (4 to 7 s on a slow phone). | Nothing happens and what is typed stays: the visitor taps again. The browser no longer sends the form itself, to this page, with the name and the e-mails in its address. |

The e-mails of the site (withdrawal) use the variables of the feedback form (`RESEND_API_KEY`, `FEEDBACK_TO_EMAILS`,
`FEEDBACK_FROM_EMAIL`); those of a subscription are sent by the account API.

## 16. The plans of 29 December 2026: what is free, and the rest (`tests/public-half.test.mjs`, `tests/list-limits.test.mjs`, `tests/plan-count.test.mjs`, `backend/api/test/depth.test.mjs`)

Before, a visitor opened 56 of the 60 tabs and a free account nothing more. The owner chose the split of xG Stat on 29 December 2026: the season's
figures are free, digging is paid.

| Plan | Opens |
| --- | --- |
| Visitor | Scores, tables, archives, rankings. A match: summary, line-ups, shot map, chances of winning. A player or a club: the season's main figures, percentiles; a player's shot map and zones of the season. The likeliest final place. One example of each tool that finds players. |
| Free account | Favourites, 3 lists of 10 players, « Suivi », one match's whole analysis a week. |
| Plus | Every analysis of a match, every figure with its distribution, periods and levels, « Terrain » (his shots in the goal, his chances, his matches one by one), physical, similar players; a club's style and trends; exact scores, the chance of each final place; 100 lists of 30. |
| Pro | « Pépites », a replacement, « S'il signe là », « Recruter », match plan, simulations, passes on the pitch, exports. |

**Open to all for a while.** A feature of the grid may carry `free`, the second until which everyone has it, without an account; then its plan alone
opens it again, by itself. « S'il signe là » has it to the end of 1 February 2027, for the January window.

**One read, two halves.** `/api/read/players`, `/api/read/player`, `/api/read/club`, `/api/forecasts/match`, `/api/forecasts/season` and
`/api/matches/{id}/preview` answer everyone with the public half. `depth=full` adds the rest, and the gate refuses the parameter below Plus. The
figures everyone reads are one list, `dashboard/shared/core-stats.js`. The API says that it knows the parameter (`capabilities.depth` of its
manifest): until it is deployed, the site takes the reserved parts out of the answer itself (`services/public-half.js`). So the site goes online
first, then the API; until the API does, those parts are hidden, not refused.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| D1, D5 | A figure added to the records leaks to everyone. | It is reserved until `core-stats.js` names it. |
| D2, D4 | The public half says something else than the whole. | It is the whole less the reserved figures, for a page, a profile and each match of a season. |
| D3 | The reserved figures are guessed by filters or by the order of a list. | A period, a context, a condition or an order on one of them asks for the depth. |
| D6 | The two halves share a cache entry. | Two addresses, two ETags. |
| D7 | The styles of a coming match are in the public answer. | Without the depth it has neither the zones, the styles nor the similar sides. |
| F1 | The exact score is worked out from the public forecast. | It has the three chances alone: no expected goals, no grid. |
| F2, F6 | A projection's public half differs from one API to the other, or replaces the whole one in memory. | The points and the likeliest place, from either; two reads, kept apart. |
| F3, F4 | A table empties without the chances. | A cup is sorted by strength, the nations by group and points; the league keeps its column, with the likeliest place. |
| F5 | A main figure of a player is locked, or a reserved one stays. | The list of `core-stats.js`, no other. |
| F7 | A list already over the limit is cut. | It stays whole and can be shortened; only an addition is refused, with the plan that takes it. Clubs, nations and fantasy squads do not count. |
| P16 | The match of the week opens more than its analyses. | The features marked `weekly` in the grid, on that match, for a free account; the exact score stays with Plus. |
| P17 | The pass of a free account reads another match. | Its `mat` claim names one: what is under `/api/matches/{id}/`, below Pro, at the edge as on the site. |
| P18 | A public read asks for a pass, and splits the cache. | Only the read with `depth` is reserved. |
| P19 | A page hides that some of it is paid, or tells a subscriber again. | One line under the tabs counts those that are free and those of each plan; nothing once all is open. |
| P20 | A lock shows before its sentences have come. | One « Se connecter », and no lone separator in the count: a missing sentence keeps its line, empty. |
| P21 | A feature open to all for a while stays open, or closes early. | One second, the same for the site and the gate (E15). Nothing else opens with it. |
| P22 | While it is open, a subscriber is refused by a gate older than the site. | The read goes without a pass; refused, it goes again with the subscriber's. |
| R11, R12 | A list the site keeps (« Pépites », « Styles de jeu ») goes to a lower plan. | 401 or 403 and no row; read with the pass of who asks. Missing: 404. Out of reach: 503. |

**The match of the week.** `POST /account/match` writes the choice (`account.weekly_matches`, one row an account) and gives a pass that names it.
It holds seven days from the choice, and cannot be changed before (W1 to W8, `backend/account/FAILURE_MODES.md`, section 17).

**What stays on screen only.** These are worked out by the browser from public facts, or are in a read that is everyone's: a lock hides them, no
server refuses them.

- « Tournants », « Quand attaquer ? », « Chances », zones and « Modèles » of a match, and « Quand attaquer ? » of a coming one: shots, line-ups and events are public.
- A club's figures over the season, which its public matches add up to; the opponent's card of « Style collectif ».
- The limits of the lists: a list is what a person wrote, not our data.
- The reserved figures of a season, for who adds up a player's matches one by one: a match's own page keeps every figure of that match.

## 17. The assistant and the keys of the MCP server (`tests/assistant-proxy.test.mjs`, `tests/assistant-page.test.mjs`, `tests/mcp-proxy.test.mjs`)

Both live in `backend/assistant` (its README holds the contract). The site adds nothing to them but the session and the words:

- `ASSISTANT_API_ORIGIN`: Agon, the assistant, at `/agon` (`src/views/AssistantPage.jsx`, `src/components/AssistantChat.jsx`), its entry in the
  header, its row on `/offres`, and `POST /api/assistant` (`src/server/assistant-proxy.js`), which adds the Neon JWT and lets
  the answer's events through as they come. `/agon` is a new conversation, `/agon/<its name>` one that the account keeps
  (`src/services/assistant-path.js`, `proxy.js`); `/assistant`, the first address, leads to `/agon`.
- `VEGA_MCP_ORIGIN`: `/mcp` and `/.well-known/oauth-protected-resource` (`/mcp`), relayed to that origin by
  `src/server/mcp-proxy.js`, « Assistants IA » in the settings (`src/components/account/AccountKeys.jsx`) and its row on `/offres`.

Each needs the accounts too. Absent, none of it exists: 404, no entry, no row, and nothing about it in `/confidentialite`. Both
are frozen at build time: a change of either takes a new deployment. The numbers shown are those of
`dashboard/shared/assistant-plans.js`, which the store counts with. The assistant's week is an
amount of money: the site shows its share used, and on `/offres` how many times more a plan has, never the amount.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| R1 | Off, somebody posts to `/api/assistant`. | 404. |
| R2 | Another site posts a question on the person's behalf, with their cookies. | Refused before the session is read: same origin and JSON only, `POST` only, no query. |
| R3 | A huge body, whatever length it declares. | Refused past 128 KB. |
| R4 | Signed out, or Neon out of reach. | `SESSION_REQUIRED`, or `AUTH_UNAVAILABLE`. The JWT goes up to the assistant, never down to the browser. |
| R5 | The answer is held back and comes all at once. | Each event passes as it is written (`no-transform`). |
| R6 | The person leaves or stops, and the answer goes on being written and paid. | The assistant's own request is closed at once. |
| R7 | A refusal loses its reason. | Status and details as given: which limit, and when it opens again. |
| R8 | The assistant is down, or something else answers in its place. | `ASSISTANT_UNREACHABLE`, to be tried again; what answered is never shown. |
| R9 | A long answer is cut by the wait allowed to a refusal. | 20 seconds to accept a question; the answer then takes its time. |
| T1 | An answer carries a link or HTML of somebody else's making. | Only an address starting with a single `/` is a link; the rest is text, never HTML. |
| T3 | Half a link or half a table shows while it is written. | Shown once whole. |
| C1 | The network cuts an event, or a letter, in two. | Put back together. |
| C2 | The answer ends without its last event. | An error, with « Réessayer ». |
| C3 | The conversation told again grows without end. | The last six answered turns, 4,000 characters each. |
| C4 | The week used up is not said, or its date is wrong; the ring says less than was used. | The share the store gave after each answer: a ring beside the field, and its figure with the day it starts again in a bubble (mouse, keyboard or finger). Used up, the day it opens again (Monday, midnight UTC, in the person's time). Held by `tests/e2e/assistant-entry.e2e.mjs`. |
| C5 | The next person on this browser reads the conversation. | The one on the page is held in `sessionStorage` (`vega.assistant`), for this tab, and forgotten at sign-out; the others come from the account, read again for each person. |
| C6 | A conversation is lost once the page is closed, or cannot be found again. | The account keeps it (`backend/account/FAILURE_MODES.md`, section 19). Listed beside the page on a computer, behind « Conversations » on a phone, under the day, week or month it was last used (`src/services/assistant-conversations.js`). |
| C7 | A slow opening replaces the conversation chosen since, or a question just asked. | Only the last one asked for is shown; nothing opens nor is deleted while an answer is being written. |
| C8 | A conversation is deleted by mistake, or shows after its deletion. | Asked twice, in its own line. Refused by the server, it comes back with a message; deleted in another window, it leaves the list when opened. |
| C9 | The list cannot be read. | The page answers as before, without it. |
| C10 | A person without a paid plan any more loses what they asked. | They still read and delete it; only asking takes a plan. |
| C11 | The address says one conversation and the page shows another: after a link, the browser's back button, an answer that comes late. | The address decides. It takes the conversation's name once the account keeps it; what comes for a conversation left since is dropped. |
| C12 | Somebody opens the address of another person's conversation, or of a deleted one. | « Cette conversation n'existe plus. », on a new one: the account answers the same to both. Signed out, it is opened after signing in. |
| C13 | The page of a past conversation shows the examples of a new one before it comes. | Its own page from the server, which waits; what this tab holds is shown at once. A failure is said, with « Réessayer ». |
| S1 | The person waits without knowing what is done, or what an answer comes from. | Each read as it is done, with what it found and its pages; one line once the answer is there, opened by a click (`src/services/assistant-steps.js`). |
| S2 | A read that failed looks like the others. | « Sans résultat ». A turn kept before the reads said what they found shows them alone. |
| M1 | `/mcp` is taken for a page, and redirected to a language. | Passed on untouched while it is on; 404 while it is off. |
| M2 | The site's cookies leave for the MCP server with a client's request. | Only the bearer, the origin and the protocol's headers go up. |
| M3 | A Function URL renames `WWW-Authenticate`: an OAuth client no longer finds where to sign in. | The answer leaves the site with its own name. |
| M4 M5 | The server is off, down or too long, or the body is huge. | 404, 502, 413 at 64 KB, in the protocol's own form. |
| K1 | A key is lost once the page is closed. | Said beside it: readable once. The account keeps its print alone, so another one is made. |
| K2 | A key is revoked by mistake. | Asked twice, with what it changes. |
| L1 L2 | A language lacks a text, or a tool of the assistant has no name. | Checked for the 8. |

## 18. Agonetic in the person's own AI: `/plugins` and `/autoriser` (`tests/authorize.test.mjs`, `tests/plugins.test.mjs`, E2E `tests/e2e/accounts/plugin.e2e.mjs`)

With `VEGA_MCP_ORIGIN` too, and 404 without it. The person picks Agonetic Sport in Claude, ChatGPT or Gemini, the
application opens the site, they sign in, accept, and are back in it. No key, no setting. The plugins themselves and
what each store asks are `plugins/README.md`; the server behind them is `backend/assistant`.

- `/plugins` (`src/views/PluginsPage.jsx`, `dashboard/shared/plugins.js`): one line an application, public, in the 8
  languages. An application whose store lists us sends to its page there (`listing`).
- `/autoriser/connexion`, then `/autoriser` (`src/views/AuthorizePage.jsx`, `src/components/Authorize.jsx`): the login and
  consent pages of Neon Auth's OAuth server. Neon signs the request, checks the answer and gives the token; the site
  holds none of it. Neither page is indexed, and their address goes to nobody (`no-referrer`). « Autoriser » first writes the
  application in the account's own list (`POST /api/account/apps`), which is what opens the MCP server to it.
- « Mon compte », Assistants (`src/components/account/AccountKeys.jsx`): the applications let in, each with
  « Déconnecter » (`/api/account/apps/remove`), which ends its access at its next request.
- `/.well-known/openai-apps-challenge`: the proof that the domain is ours, from `OPENAI_APPS_CHALLENGE`.

| # | What can go wrong | Expected outcome |
| --- | --- | --- |
| R1 | The page is opened without a request, or with an old or unsigned one. | « Cette demande n'est plus valable ». Neon checks the signature again when the person answers. |
| R2 | An application calls itself « Claude » and is not. | The page says the site the person goes back to, read from the request, and to accept only what they just started. |
| R3 | Signing in, creating an account or Google lose the request on the way. | Kept in this tab (`vega.authorize`), read once. |
| R4 | Neon gives a token to an application the account did not let in, or the account lets in one that Neon refused. | The account's list first, then Neon; what Neon refuses is taken back out, unless it was in already. |
| R5 | An application taken out comes back without asking, because Neon remembers the agreement. | Erased there too; when Neon does not answer, erased the next time the settings are read. |
| O2 | The application asks for a name or an e-mail. | It does not by default; one that does has each of them written on the page. |
| O7 O8 | The person refuses. | The application is told, and reads nothing. |
| O10 | The site's own session is sent to the MCP server. | Refused: a token is made for that server alone. |
| O15 O16 | A person wants to know what reads with their account, and to end it. | Listed by name in « Mon compte »; disconnected, it reads nothing from its next request, and coming back asks for the agreement again. |
| O12 | The plugin gives a free account what Plus opens. | Each read is judged at the account's plan of the moment, as on the site. |
| P1 | A language lacks a text. | Checked for the 8. |
| P4 | OpenAI's proof is served empty, or its setting shown elsewhere. | The value alone, as text; 404 without it. |

## Not covered here

- A real Neon token, Neon's cookies and Google: the container cannot reach Neon. The E2E runs against a local
  Better Auth server (Neon Auth is managed Better Auth) with the JWT plugin and the account API's real front and
  store on the local PostgreSQL. To be checked on a Vercel preview: sign-up, sign-in, Google, `iss` / `aud` of
  Neon's JWT against the account front's verifier.
- The real e-mails (Neon's call, Resend, their delay): the E2E reads the codes from the stand-in's outbox (the same
  Better Auth Email OTP plugin), and the account API's tests sign Neon's call themselves. To be checked by a person on
  the public site.
- A session ended in another tab: this tab keeps its stores until its next save answers 401.
