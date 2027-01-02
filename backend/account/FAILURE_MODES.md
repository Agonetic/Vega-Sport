# Accounts, stage 1: failure modes, edge cases and expected outcomes

> Résumé : pour le socle des comptes (VI-38), ce document fixe, **avant les tests et avant le
> code**, ce qui peut se tromper, les cas limites et le résultat attendu. Les tests cités en
> découlent. Rien ici ne crée de ressource Neon, AWS ou Stripe.

- **Status:** written on 23 Nov 2026, before the tests it names and before the code they cover.
  S12 to S14 were added on 24 Nov 2026, before their tests and before the change of the SQL file, when the
  preference contract was agreed with the home page work (VI-48).
  S15, S16 and sections 4 to 9 (stage 2a: the account API) were written on 24 Nov 2026, before
  their tests and before the code they cover; nothing of stage 2a is deployed or applied.
  Later on 24 Nov 2026, when the site's contract landed (branch `claude/accueil-importance-pays`,
  ac08d79), the preferences became one document per account (coordinator's decision): S8 to S15
  and the old sections 5 and 6 were withdrawn, S17 and the new section 5 written, sections 7 to 9
  amended, all before their tests and code changed.
  Section 10 (the deployment wiring: `deploy.sh`, the shared templates, the run of `sql/` by
  `migrate.py`) was written on 24 Nov 2026, before its tests and before the shared files changed.
- **Scope of stage 1:** the access levels, the signed pass that carries a level, the decision
  taken on a request before the cache, and the account tables with their database role. The
  sign-in itself (Neon Auth), the account API's HTTP routes, Stripe and every screen come later
  and get their own section here before their tests.
- **Language:** English, because this is the test contract shared with reviewers.

## 0. Terms

| Term | Meaning |
|---|---|
| Level | 0 visitor, 1 free account, 2 Plus, 3 Pro. Hierarchical: a level holds every right of the levels below. |
| Pass | A short-lived signed token issued by the account API. It carries an account id and a level, nothing else about the person. |
| Minimum level of a read | The lowest level allowed to receive it. A read that names none is public (0). |
| Gate | The decision taken on every request at the entry of the CDN, before the shared cache is consulted. |
| Reserved read | A read whose minimum level is 2 or 3. Its answer is the same for every allowed account, so it is cached once and shared. |
| Personal read | An answer that depends on one account (its lists, its plan). It is never stored in a shared cache. |

## 1. The pass (`src/pass.mjs`, `test/pass.test.mjs`)

The pass is a compact JWS (`header.payload.signature`, base64url, HMAC-SHA256). The header names
the key (`kid`); the payload is `{ sub, lvl, iat, exp }`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| P1 | A payload is altered after signing (level raised from 1 to 3). | Verification fails: `signature`. |
| P2 | A pass signed with a key the verifier does not hold. | Fails: `key`. |
| P3 | A pass whose header announces another algorithm (`none`, `HS512`, `RS256`), with or without a signature. | Fails: `header`. The algorithm is fixed by the verifier, never read from the token. |
| P4 | A pass past its expiry. | Fails: `expired`. The expiry second itself is already expired. |
| P5 | A pass whose `iat` is in the future beyond the tolerated clock difference (60 s). | Fails: `not-yet`. |
| P6 | A pass whose lifetime (`exp - iat`) exceeds the maximum (900 s), even correctly signed. | Fails: `lifetime`. A leaked signing call cannot mint a long-lived pass. |
| P7 | A level that is not an integer from 1 to 4 (0, 5, "3", 2.5, missing). | Signing refuses it; verification fails: `claims`. A visitor never holds a pass. |
| P8 | A missing, empty or malformed account id (not `[A-Za-z0-9_-]{1,64}`). | Signing refuses it; verification fails: `claims`. |
| P9 | Not three segments, a segment that is not base64url, a payload that is not a JSON object, a token longer than 1024 characters. | Fails: `format`, before any signature is computed. |
| P10 | Key rotation: two keys are held, the pass is signed with the older one. | Verifies. Signing always uses the key named current. |
| P11 | A signing key shorter than 32 bytes. | Signing and verification refuse to start. |
| P12 | Signature comparison leaks timing. | Signatures are compared in constant time. |
| P13 | Extra claims in the payload (an e-mail, a name). | Signing only writes `sub`, `lvl`, `iat`, `exp`; verification returns only these. |
| P14 | One subscriber copies everything the plan opens, from as many addresses as they like. | An account at one level holds one and the same pass for ten minutes (`passTimes`: valid 15 minutes from the window's start, 5 at least), so `infra/aws/waf.yaml` counts its reads by the pass and answers 429 past the limit of `vega-v2-api-per-pass`. Spelled with a blank, it is no pass (G12). Part of the web ACL (SSM `/vega/v2/waf-deploy`). |

## 2. The gate (`src/gate.mjs`, `test/gate.test.mjs`)

The gate takes a request (method, path, `X-Vega-Pass` header), the table of minimum levels, the
keys and the time. It answers one of: let through, refuse `401` (no valid pass where one is
required), refuse `403` (valid pass, level too low), or answer a CORS preflight.

| # | What can go wrong | Expected outcome |
|---|---|---|
| G1 | A public read asked without a pass. | Let through unchanged. Today's site keeps working. |
| G2 | A public read asked with an invalid, expired or forged pass. | Let through as a visitor: a stale pass in a browser must not break public pages. The pass is not forwarded. |
| G3 | A reserved read asked without a pass. | `401`, code `PASS_REQUIRED`, with the minimum level, `no-store`. The origin is not called. |
| G4 | A reserved read asked with an expired pass. | `401`, code `PASS_EXPIRED`: the site renews the pass and asks again. |
| G5 | A reserved read asked with any other invalid pass. | `401`, code `PASS_INVALID`. The reason of the failure is not disclosed. |
| G6 | A level-2 read asked with a level-1 pass. | `403`, code `LEVEL_REQUIRED`, with the minimum level. |
| G7 | A level-2 read asked with a level-3 pass. | Let through (hierarchy). |
| G8 | The pass reaches the origin or the cache key. | The pass travels in its own header, `X-Vega-Pass`, which is in no cache key and in no origin request policy. `Authorization` is never used: the CDN signs its requests to the origin with it. Pinned at deployment (stage 3), not by the gate's own tests. |
| G9 | A reserved path reached through a variant spelling: trailing slash, doubled slash, percent-encoded letters, upper case, `/./` or `/../` segments. | The path is normalised before the lookup (case, encoded letters, empty segments). A path with a dot segment, an encoded slash, backslash or percent sign, a control character or an invalid escape is refused `400`, as the origin refuses it. No variant of a reserved path is ever treated as public. |
| G10 | A new reserved read is forgotten in the table. | Not detectable by the gate: the table is the single list, and `test/gate.test.mjs` fails when a rule names a path prefix twice or with an unknown level. The route audit (VI-38) lists what must be in it. |
| G11 | A prefix rule and a longer, more specific rule both match. | The longest matching prefix decides. A rule matches whole path segments only (`/api/read/player` does not match `/api/read/players`). |
| G17 | A rule names a path with an id in the middle (`/api/players/*/physical`). | `*` stands for exactly one segment; it is refused first, last or twice in a row, where it could open or close more than the rule says. |
| G18 | One path serves two features, told apart by a parameter (`/similar`: neighbours; with `limit`, the search). | A rule may name parameters: it applies when one of them is present, whatever its case or its encoding. A name that cannot be decoded counts as present. |
| G19 | A rule lifted for a while (`free`, in the grid) is lifted for good, or by a missing clock. | It is lifted until that second only; without the time, it holds. A value that is not a whole second is refused when the rules are read. |
| G12 | The header does not hold exactly one token (empty, two tokens, a list, a blank around it), or the pass is sent in `Authorization`. | Treated as no pass. |
| G13 | A preflight (`OPTIONS`), which a browser sends before any read that carries a pass. | Answered by the gate for every path: `204`, allowed methods and headers (including `X-Vega-Pass`), `Access-Control-Max-Age`. No pass is required for a preflight and the origin is not called. |
| G14 | A refusal is stored by a shared cache and served to an entitled account. | Every refusal says `Cache-Control: no-store`. |
| G15 | A refusal cannot be read by the site because CORS headers are missing. | Every answer of the gate carries the API's CORS headers. |
| G16 | A method other than GET, HEAD or OPTIONS on a reserved read. | Let through to the origin, which refuses it (`405`) as today; the gate never widens what the origin accepts. A reserved read is never served to it because the level check applies to every method. |

## 3. The account tables (`sql/001_accounts.sql`, `test/schema.test.mjs`)

Identity lives at Neon Auth. The AWS database keeps, per Neon user id: the plan, the preferences,
the followed competitions and the lists. No e-mail, no name, no password, no IP address.

| # | What can go wrong | Expected outcome |
|---|---|---|
| S1 | The read API's role reads an account table. | `vega_read`, `vega_collect` and `vega_calc` have no privilege on schema `account`. |
| S2 | The account role reads or writes football data. | `vega_account` has no privilege on `core`, `agg`, `ops` or `api`. |
| S3 | An account is deleted (right to erasure). | Deleting the row of `account.accounts` removes every row that names it (cascade), in every account table. |
| S4 | A level outside 2 or 3 is stored for a subscription. | Refused by a check. An account without a live subscription is level 1, by absence. |
| S5 | A subscription whose period has ended still gives its level. | `account.level_of(account, at)` returns the highest level among subscriptions that are `active`, `trialing` or `past_due` and whose period ends after `at`; otherwise 1. An unknown account is 0. |
| S6 | Stripe sends the same event twice, or an older event after a newer one. | Each event only makes the account read the subscription again at Stripe (K2): a repeated one changes nothing. No event id is recorded, `account.stripe_events` is not written. A subscription row is only replaced by a reading at least as recent as the one that wrote it. |
| S7 | Two accounts claim the same Stripe customer or subscription. | Refused by a unique constraint. |
| S8 | ~~The same entity is added twice to a list, or followed twice.~~ | **Withdrawn 24 Nov 2026**: the typed tables of preferences, follows and lists are replaced by one document per account (S17). |
| S9 | ~~An identifier that is not a public Vega id (`p_`, `t_`, `m_`, `l_` followed by the id) is stored.~~ | **Withdrawn 24 Nov 2026**: the typed tables of preferences, follows and lists are replaced by one document per account (S17); the ids inside the document are the site's to check. |
| S10 | ~~Unbounded growth: thousands of lists or entries for one account.~~ | **Withdrawn 24 Nov 2026**: bounded now by the size of the document (S17) and by the site's own bounds. |
| S11 | ~~Preferences that the site does not know (free text, JSON).~~ | **Withdrawn 24 Nov 2026**: the preferences are the person's own document, written and validated by the site on every load; the rule « typed tables only » (README) is about source data. The base guarantees the owner, the version, the size and the atomicity of a write (S17); every other column stays typed and checked. |
| S12 | ~~The chosen country is kept in another form than the site's (ISO-2 here, the base's three-letter code in the browser), so a synchronised choice is lost or names another country.~~ | **Withdrawn 24 Nov 2026**: the country is a key of the document, checked by the site (`user-preferences.js`). |
| S13 | ~~The home priority (« privilégier la localisation ou l'importance du match ») holds a value the site does not know.~~ | **Withdrawn 24 Nov 2026**: the home priority is a key of the document, checked by the site. |
| S14 | ~~Favourite clubs and players are kept twice (as follows and as list entries) and drift apart.~~ | **Withdrawn 24 Nov 2026**: follows and lists are gone; the favourites are derived by the site from the document's lists (`favouritesOf`). |

| S15 | ~~The order of the followed competitions is lost: `follows` has no position, so a contract written as `[l_b, l_a]` is read back `[l_a, l_b]`.~~ | **Withdrawn 24 Nov 2026**: `account.follows` is gone; the order of `leagues` is the document's. |
| S16 | An erased account is brought back: a Neon session stays valid up to 15 minutes after the person is deleted at Neon, and verification is offline, so a second device's next save would create the account again and store preferences after the erasure. | `account.erasures` keeps the erased account id (and the instant), nothing else, and has no foreign key: it outlives the account row. Every store command refuses an erased id (`ACCOUNT_ERASED`), except the erasure itself, which can be repeated. |

| S17 | The preferences are lost, mixed between two writes, stored for no account, in another version, or grow without bound. | `account.preferences` holds one row per account: `document jsonb` (the site's contract as sent), `revision bigint` (1 at the first write, +1 at each), `updated_at`; it hangs from the account (cascade). Checks: the document is a JSON object, its `v` is 1, its text form is 3 MiB at most (a backstop: the API's bound is 2 MiB of compact JSON, and the text form of `jsonb` is at most 1.5 times longer); the revision is 1 or more. |
| S18 | A level is given by hand (a founder, a tester) and either stays after the account is deleted, is written by the account API, or comes from Stripe above Pro. | `account.grants` (`003_granted_levels.sql`) holds at most one level per account (2, 3 or 4), a reason, the instant; it hangs from the account (cascade). `account.level_of` takes the highest of 1, the live subscriptions (S5) and the grant. The account API holds SELECT only on it: only the owner of the base writes a grant (a migration). A subscription stays 2 or 3 (S4): level 4 (Fondateur) never comes from Stripe. |
| S19 | A level above Pro is closed by a reserved read. | A rule names a minimum of 2 or 3 only (`gate.mjs`), so level 4 opens every reserved read, including any rule added later. The pass carries 1 to 4 (P7); the site names 4 « Fondateur ». Granted on 25 Nov 2026 to the two founders (hugo, Romain), by their Neon user id. |
| S20 | New accounts need a one-time onboarding regardless of sign-in method or plan, while existing accounts must not see it again, and `is_onboarded` / `onboarded_at` must never disagree. | `004_onboarding.sql` adds `is_onboarded boolean NOT NULL DEFAULT false` and `onboarded_at timestamptz NULL` on `account.accounts`, backfills existing rows (including the two founders from `003`) to `is_onboarded = true, onboarded_at = now()`, and enforces `accounts_onboarding_consistent` (`(is_onboarded AND onboarded_at IS NOT NULL) OR (NOT is_onboarded AND onboarded_at IS NULL)`). Every account row inserted afterward defaults to `false` / `NULL`. `vega_account` reads and updates both; no other role holds any privilege on `account.accounts`. |
| S21 | A renewal whose news is late closes a plan that is paid; a change planned for later is unknown. | `005_late_renewals_and_changes.sql` adds nullable columns to `account.subscriptions`: `access_until` (the level lasts until the later of it and the period's end), the price paid and the change to come. Rows written before it read as before. |

The files of `sql/` are applied in the order of their names, each once (`DEPLOYMENT.md`); a file
that was applied somewhere is never edited again. On 24 Nov 2026 none was applied anywhere.

## 4. The Neon session (`src/session.mjs`, `test/session.test.mjs`)

The site sends the person's Neon Auth token in the header `X-Vega-Session`: a JWT signed by
Neon (EdDSA, Ed25519), 15 minutes long, no custom claim. The front verifies it offline with
`jose`; Neon is asked only for its key set (`<auth URL>/.well-known/jwks.json`). `iss` and `aud`
are both the origin of the auth URL. The account id is the token's `sub`, nothing else is read
from it (no e-mail, no name). Times are whole seconds; the clock is injected.

| # | What can go wrong | Expected outcome |
|---|---|---|
| N1 | No `X-Vega-Session` header, or an empty one. | `missing`. The front answers `401 SESSION_REQUIRED`. |
| N2 | Not a compact JWS (not three base64url segments, a comma from two joined headers, a `Bearer ` prefix), or longer than 8192 characters. | `format`, before any key is looked up. |
| N3 | A header that announces another algorithm (`none`, `HS256` signed with the public key as secret, `RS256`, `ES256`). | `header`. Only `EdDSA` is accepted, fixed by the verifier. |
| N4 | A header without `kid`. | `header`: the key is never guessed. (Better Auth names its key; unverified against a real Neon token.) |
| N5 | A token signed by a key Neon does not publish. | `key` after one refetch of the key set; `signature` when the `kid` is Neon's but the signature is not. |
| N6 | A payload altered after signing (another `sub`). | `signature`. |
| N7 | `iss` or `aud` is another origin (another Neon branch, preview auth, a path or a trailing slash added). | `claims`. Exact origin comparison; `aud` may be a list that holds the origin. |
| N8 | Expired token (`exp` at or before now, beyond the tolerated clock difference of 60 s). | `expired`. The front answers `401 SESSION_EXPIRED`: the site asks Neon for a fresh token and tries again. |
| N9 | `iat` or `nbf` in the future beyond 60 s. | `not-yet`. |
| N10 | Missing `sub`, `exp` or `iat`, or a `sub` outside `[A-Za-z0-9_-]{1,64}` (the shape `account.accounts` accepts). | `claims`. Neon's id format (uuid) is not documented; a uuid fits. |
| N11 | Neon rotates its key: a token names a `kid` that the copy has not seen. | The key set is fetched again at once and the token verifies. The key is never pinned in the deployment. |
| N12 | A flood of tokens with random `kid`s makes the front fetch the key set at each request. | At most one fetch per 30 s per copy for unknown `kid`s; within that time an unknown `kid` is `key`. Concurrent requests share one fetch in flight. |
| N13 | A key Neon removed from its set stays accepted. | The set is kept 10 minutes, then fetched again on the next verification; a removed key is refused from then on. |
| N14 | Neon's key set cannot be fetched (network, timeout of 3 s, not 200, not JSON, more than 64 KiB, no `keys` list). | With a known `kid` in a set fetched less than one hour ago: the stale set is used and the fetch is tried again after 30 s. Otherwise `unavailable`: the front answers `503 AUTH_UNAVAILABLE` with `Retry-After`, never a 401, so the site does not sign the person out. |
| N15 | A key in the set that is not an Ed25519 signing key (RSA, P-256, `use: enc`, `alg` other than EdDSA, no `kid`). | Ignored; the other keys are used. |
| N16 | The verifier returns claims the account API should not keep (e-mail, name, image). | It returns `{ accountId, expiresAt }` only. |
| N17 | The auth URL is not https, has a query or a fragment. | The verifier refuses to start. |

## 5. The preference document (`src/contract.mjs`, `test/contract.test.mjs`)

The site owns the shape of its contract (`dashboard/frontend/src/services/user-preferences.js`,
branch `claude/accueil-importance-pays`, ac08d79: `v, focus, theme, leagues, country, homePriority,
defaultSeason, onboarded, competition, lists, activeList, views, templates, comparison,
researchSettings`, with nested objects the research page owns). Its header says the account API
"stores it and returns it as-is". A second validator here would drift from the site's and refuse,
silently, what the site emits; so the server checks only what it must to store it safely.

| # | What can go wrong | Expected outcome |
|---|---|---|
| C1 | The body is not a JSON object (an array, `null`, a string, a number). | Refused, `400 CONTRACT_INVALID`. |
| C2 | `v` missing or not the number 1 (0, 2, `"1"`). | Refused, `422 CONTRACT_VERSION`. A version 2 is never stored as if it were 1. |
| C3 | The document, as compact JSON, is over 2 MiB. | Refused, `413 CONTRACT_LIMIT`, before the store is called. With the 4 MiB bound on the body (H7), every store call and every answer stays under the 6 MB of a Lambda payload. |
| C4 | Any other key, value or nesting (unknown keys, `nations` entries, `scope`, `settings`, `index`, empty strings, `null`s, unicode). | Accepted and stored as sent: no key list, no check per field. |
| C5 | A string the base cannot store in `jsonb` (`\u0000`, a lone surrogate escape such as `\ud800`): PostgreSQL would refuse it and the write would fail as a 500. | Refused, `400 CONTRACT_INVALID`, before the store; the store also maps the base's refusal (22P05) to the same code. |
| C6 | What is read back is not what was written. | Deep-equal after PUT then GET through the whole path (the site's complete example, nested objects, unicode names, empty strings, `null`s). Key order is not kept (`jsonb` orders keys) and does not matter; a key repeated in the body keeps its last value, as `JSON.parse` does. |

## 6. The merge at the first sign-in

**Withdrawn 24 Nov 2026** (M1 to M11): the merge of the browser's preferences with the account's
moves to the site's adapter (`{ load, save }`, VI-38 site side), which knows the contract. The
server stores what it is sent; `If-Match` (D14) lets the adapter merge without losing a write.

## 7. The store (`src/store.mjs`, `test/store.test.mjs`)

The only code with a database connection (login `vega_v2_account`, group `vega_account`, one
connection per copy). It takes typed commands, `{ command, accountId, ... }`, and answers
`{ ok: true, value }` or `{ ok: false, code, message }`. The front reaches it through one seam,
`createStoreClient(invoke)`: in production `invoke` is the Lambda Invoke API, in tests an
in-process call of the same store handler; both carry the command as JSON text, so everything
above the seam runs the same code. Commands: `session`, `getPreferences`, `putPreferences`
(`preferences`, optional `ifMatch`), `export`, `erase`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| D1 | A command the store does not know, a missing or malformed `accountId`, extra fields, an `ifMatch` that is not a whole number of 1 or more. | `{ ok: false, code: "INVALID_COMMAND" }`; no statement runs. |
| D2 | A document that fails C1 to C3 or C5 reaches the store (the front is the only caller, but the store is the last check before the base). | Refused with the same code as the front's; nothing written. |
| D3 | First session of an account. | The row is created (`created: true`); `last_seen_on` is today; the level is `account.level_of`, 1 for a new account. |
| D4 | Later session the same day, or on a later day. | No new row; `last_seen_on` moves to today only when it was earlier (one write a day at most). |
| D5 | `getPreferences` for an account that never saved, or that does not exist. | `{ contract: null, revision: null }`. No row is created by a read. |
| D6 | `putPreferences` fails halfway. | One transaction: the account row and the document are written together or not at all. |
| D7 | The revision. | 1 at the first write, then +1 at each write, whatever the document; `updated_at` moves. |
| D8 | `putPreferences` before any session. | The account row is created first: a write never fails on the foreign key. |
| D9 | Two writes for one account at the same time (two devices). | Serialised by a transaction lock on the account: each gets its own revision, the last one's document is stored whole. |
| D10 | A command for an erased account (S16), including a session. | `ACCOUNT_ERASED`; nothing is created or written. |
| D11 | The store's payload, either way, exceeds the 6 MB of a synchronous invoke. | The store client refuses to send (`PAYLOAD_TOO_LARGE`) or to read beyond it, in both transports; C3 keeps a valid document far below. |
| D12 | The store fails (an exception, a lost connection, Lambda throttles it at its reserved 8 copies). | The store client raises `StoreUnavailable`; the front answers `503 STORE_UNAVAILABLE` with `Retry-After`, no detail of the error. |
| D13 | The store runs with more than its role allows. | Tests run it as `vega_account` (`role` option of the pool), the production login's group: a statement that needs more fails in the tests. |
| D14 | A write based on an old read overwrites a newer one (the site's adapter merges, another device saved meanwhile). | `ifMatch: n`: the document is written only if the stored revision is `n`, in one statement; otherwise `STALE` with the current revision (`null` when the account never saved) and nothing changes. `createOnly: true` only inserts the first document. If it already exists, the store returns `STALE` with its revision. An unconditional write still replaces the document. |
| D15 | `session` needs to tell the site whether onboarding is done without adding a write on repeat sign-ins the same day. | `session` returns `{ created, level, isOnboarded }`: `false` for a newly created account, `true` for a backfilled or completed account. A second `session` on the same day still performs no row write (D4 `xmin` unchanged). |
| D16 | `completeOnboarding` is called before any `session`, repeated twice, called for an erased account, or sent with extra fields. | Creates the account row with `is_onboarded = true, onboarded_at = now()` if absent, else flips `is_onboarded = true, onboarded_at = coalesce(onboarded_at, now())` and returns `{ isOnboarded: true, onboardedAt }`. A second call when already onboarded writes nothing (`xmin` and `onboarded_at` unchanged). Erased account: `ACCOUNT_ERASED` (S16, D10). Extra fields or bad id: `INVALID_COMMAND` (D1). |

## 8. The front's HTTP behaviour (`src/front.mjs`, `test/front.test.mjs`)

A Lambda Function URL (payload 2.0) outside the VPC. Routes, all under `/account/`, all requiring
a valid Neon session except the preflight:

| Route | Answer |
|---|---|
| `POST /account/session` | `{ accountId, level, created, isOnboarded, weekly, pass, passExpiresAt }`: the account row is ensured, `last_seen_on` updated, `isOnboarded` read from `account.accounts`, the pass (`src/pass.mjs`, 600 s) carries `account.level_of`. |
| `POST /account/onboarding` | `{ isOnboarded, onboardedAt }`: marks the account onboarded (`completeOnboarding`); idempotent, `no-store`, refuses erased accounts (`410 ACCOUNT_ERASED`). |
| `POST /account/match` | Body `{ match }`: the match a free account opens this week (section 17). `{ accountId, level, weekly, pass, passExpiresAt }`, or `409 WEEKLY_USED` with `until`. |
| `GET /account/preferences` | `{ contract, revision }`: the stored document as it was sent and its revision, both `null` when the account never saved. |
| `PUT /account/preferences` | Stores the body's document (section 5); answers `{ revision }`. Use `If-None-Match: *` for the first save or `If-Match: <revision>` to edit it. A failed condition returns `409 STALE` with the current `revision` (D14). |
| `GET /account/export` | Everything the AWS side holds about the account (section 9). |
| `DELETE /account` | Section 9. |

| # | What can go wrong | Expected outcome |
|---|---|---|
| H1 | An event that is not a Function URL 2.0 event. | `400 INVALID_REQUEST`. |
| H2 | A path no route claims (`/account/`, `/account/preferences/`, `/account//session`, `/ACCOUNT/session`, `/account/preferences/merge` (withdrawn with section 6), `/api/read/x`). | `404 NOT_FOUND`. Exact paths only; no normalisation that could make two spellings of one route. |
| H3 | A known path with another method (`GET /account/session`, `POST /account/preferences`, `HEAD`). | `405 METHOD_NOT_ALLOWED` with `Allow`. |
| H4 | A query string. | `400 INVALID_REQUEST`: no route takes one. |
| H5 | Session failures (section 4). | `401 SESSION_REQUIRED`, `401 SESSION_EXPIRED`, `401 SESSION_INVALID` (the reason is logged, not told), `503 AUTH_UNAVAILABLE` with `Retry-After: 5`. The store is not called. |
| H6 | `PUT` with another content type than `application/json` (a charset parameter allowed). | `415 UNSUPPORTED_MEDIA_TYPE`, checked after the session (an anonymous caller gets the 401 first and learns nothing of the routes' bodies); the store is not called. |
| H7 | A body over 4 MiB (after base64 decoding when the event says so; a Function URL takes 6 MB, and 4 MiB in base64 is 5.6 MB), or a body that is not UTF-8 JSON. | `413 BODY_TOO_LARGE`, `400 INVALID_JSON`. The bound is checked before parsing. |
| H8 | A document refused by section 5. | `400 CONTRACT_INVALID`, `422 CONTRACT_VERSION`, `413 CONTRACT_LIMIT`. The store is not called. |
| H17 | `If-Match` that is not a revision (`*`, `abc`, `0`, two values). | `400 INVALID_REQUEST`; the store is not called. `3` and `"3"` (an entity tag's quotes) are both the revision 3. `If-None-Match` accepts only `*` and cannot accompany `If-Match`. |
| H18 | `POST /account/onboarding` is called without a session, with another method, with a query string, from a disallowed origin, or for an erased account. | Same guards as `POST /account/session`: 401 without/expired/invalid session, 405 (`Allow: POST, OPTIONS`) on other methods, 400 on query string, 403 on disallowed `Origin`, 204 on preflight, 410 `ACCOUNT_ERASED` on an erased account, `Cache-Control: no-store`. On success: `200 { isOnboarded: true, onboardedAt }`. |
| H9 | A request from a browser on another site. | CORS is never `*`. The allowed origins are an exact list from the environment (`VEGA_SITE_ORIGINS`); an answer to an allowed `Origin` carries `Access-Control-Allow-Origin: <that origin>` and `Vary: Origin`; a request whose `Origin` is not in the list is refused `403 ORIGIN_REFUSED` before the session is read. A request without `Origin` (a script, a server) is served: the token is its proof. |
| H10 | A preflight (`OPTIONS`) from an allowed origin. | `204`, `Access-Control-Allow-Methods: GET, PUT, POST, DELETE`, `Access-Control-Allow-Headers: X-Vega-Session, Content-Type`, `Access-Control-Max-Age: 600`, no session needed, the store not called. From any other origin, or without `Origin`: `403`, no CORS header. |
| H11 | A personal answer kept by a cache (a browser, a proxy, a future CDN behaviour). | Every answer, errors and preflights included, says `Cache-Control: no-store`. |
| H12 | An answer read as something else than JSON. | `Content-Type: application/json; charset=utf-8` and `X-Content-Type-Options: nosniff` on every answer with a body. |
| H13 | An error leaks internals (a SQL message, a stack, the store's error). | Errors are `{ ok: false, error: { code, message, retry } }` with the API's own codes; a store or code failure is `503 STORE_UNAVAILABLE` / `500 INTERNAL`, nothing more. |
| H14 | The log keeps personal data. | One line per request: method, route, status, duration, the refusal's reason. Never the token, the account id, an IP or a body. |
| H15 | The front is deployed without its configuration (auth URL, origins, pass keys, store). | Every request is answered `503 NOT_CONFIGURED` (no-store) and the cold start logs which setting is missing; nothing is half served. A `*` in the origins, an http origin other than localhost, or a pass key under 32 bytes is a configuration error. |
| H16 | An erased account (S16) calls any route. | `410 ACCOUNT_ERASED`, except `DELETE /account`, which can be repeated. |

## 9. Export and deletion (`test/account-api.e2e.test.mjs`)

| # | What can go wrong | Expected outcome |
|---|---|---|
| X1 | The export misses something the AWS side holds. | `GET /account/export` answers `{ format: "vega-account-export", v: 1, exportedAt, account: { accountId, createdAt, lastSeenOn, isOnboarded, onboardedAt, level, grant: { level, reason, grantedAt } or null }, preferences: { contract, revision, updatedAt } or null, stripe: { customer, subscriptions } }` and `Content-Disposition: attachment`. The end-to-end test compares it with every row of every account table for that id. Identity (e-mail, name) is held by Neon and is not in it; the answer says so (`identity`). |
| X2 | Export of an account the base does not hold yet. | `account: null`, `preferences: null`, no subscription: the person sees that nothing is held. |
| X3 | Deletion is asked with no Neon API key configured (the case until the owner creates it). | `503 DELETION_UNAVAILABLE`, **nothing erased**: the AWS rows stay whole, so the person can try again once deletion works. Failing closed beats an erasure that cannot finish. |
| X4 | The order of the two erasures. | AWS first (one transaction: tombstone, then the account row and its cascade), Neon second. The other order would leave rows that no one can ever erase again: once the Neon user is gone the person can no longer sign in to ask. |
| X5 | Neon refuses or fails after the AWS rows are gone (timeout of 5 s, 5xx, 423, 429, a wrong key). | `502 IDENTITY_DELETE_FAILED` with `erased: true` and `retry` (true for timeouts, 423, 429 and 5xx). The person can still sign in at Neon and repeat `DELETE /account`: the AWS step finds nothing and succeeds, the Neon call is made again. Meanwhile every other route answers `410` (S16). |
| X6 | Neon answers 404 on a retry (the first call deleted the user but its answer was lost). | Success: the user is gone. |
| X7 | A live subscription (active, trialing or past due, period not ended) exists. | `409 SUBSCRIPTION_ACTIVE`, nothing erased: deleting the rows would leave a person billed by Stripe with no account to cancel from. Cancelling first is the person's step (Stripe's portal, a later stage). One that waits for a payment is stopped by the deletion itself (K11). |
| X8 | After a deletion, something of the account remains on AWS. | Zero rows for the id in every account table except `erasures`, which holds the id and the instant only. |
| X9 | A second device, with a still valid token, saves after the deletion. | `410 ACCOUNT_ERASED`, nothing stored (S16). |
| X10 | The whole path, as the site will drive it: sign in, read `null`, write the site's complete example, read it back deep-equal, a second device writes with a stale `If-Match` and is refused, then with the current one, export, delete, everything gone. | `test/account-api.e2e.test.mjs` runs it with Function URL events through the real front, the real store and a local PostgreSQL, a token signed by a key made in the test and served through an injected key-set fetcher, and a recorded Neon client. It writes `evidence.json` (setup, inputs, exact rerun command, expected and actual results, the front's log lines, the row counts before and after) to `VEGA_ACCOUNT_E2E_EVIDENCE` or, by default, `<tmp>/vega-account-e2e/<run>/`. |

## 10. The deployment wiring (`infra/aws/deploy.sh`, `backend/vega/migrate.py`)

Tests: `backend/tests/test_account_deploy.py` (the real `deploy.sh` and `ci/secrets.sh`, run
offline with a stand-in `aws`, `npm` and `python3` on `PATH`, in every state below),
`backend/tests/test_account_migrations.py` (the real `python -m vega.migrate` on a local
PostgreSQL, `VEGA_V2_ACCOUNT_MIGRATE_TEST_DSN`), `backend/tests/test_account_capacity.py`; the
package checks run in CI (`ci.yml`, job « Read API package »).

The Deploy workflow is run several times a day by two people for other work, and the owner's
manual steps (`DEPLOYMENT.md`, section 3) come in his own time. One switch decides everything:
the SSM parameter **`/vega/v2/account-deploy`** (String), which the owner creates last, with
the value `on`. It is a parameter of its own rather than `/vega/v2/neon-auth-url`: the auth URL is
the first value the owner holds, and once the switch is on a missing prerequisite fails every
Deploy (W5); with a switch of its own the values can be written in any order, checked, and the
account turned on in one last step, or paused (`off`) without losing them.

| # | What can go wrong | Expected outcome |
|---|---|---|
| W1 | The switch is absent (the case until the owner's last step). | The Deploy does exactly what it did before this change: the same stacks with the same parameter overrides, the same task, the same uploads, the same SSM parameters written (none of the account's). One line says so: `account: off (no SSM parameter /vega/v2/account-deploy): the account API is not deployed (backend/account/DEPLOYMENT.md, section 3)`. |
| W2 | The switch is `off`. | As W1, the line saying `off`. Resources an earlier `on` Deploy made stay as they are (W11): the database's security group, the migrate task's password, the account stack (not updated), the base's account tables. Turning off never deletes. |
| W3 | The switch holds another value (`On`, `true`, a typo). | The preflight fails naming the parameter and the two values allowed. Nothing is changed. |
| W4 | The switch is `on` and the stack `vega-v2-deploy-roles` was not updated from the Mac (its output `AccountGrants` is not `2`: absent, or `1`, the grants of 24 Nov that lack W14's). | The preflight fails naming the stack and the command of `DEPLOYMENT.md`, section 3. Nothing is changed. (Without the check: the security group and the migrate task change, then the upload to `releases/v2-account/` is refused to the deploy role, or the account stack's creation is refused to the CloudFormation role and rolls back.) |
| W5 | The switch is `on` and a value the owner writes is missing or malformed: `/vega/v2/neon-auth-url`, `/vega/v2/neon-project-id`, `/vega/v2/neon-branch-id`, `/vega/v2/site-origins` (String each; the patterns are `account.yaml`'s `AllowedPattern`, whole-value). | The preflight fails and names every one that is wrong in the same run. Nothing is changed. |
| W6 | `/vega/v2/neon-api-key` (SecureString) is absent. | Not an error: the stack gets an empty `NeonApiKey` and one line says that `DELETE /account` answers 503 `DELETION_UNAVAILABLE` (X3). Present but not 16 to 512 bytes, each a printable ASCII character but the space (`LC_ALL=C`): the preflight fails naming it, never printing it. Checked as a length and a class (`[[:graph:]]+`): macOS's bash 3.2 does not compile a repeat above 255, so `{16,512}` refused every key there (review of 26 Nov 2026, 07 h 09; test `test_w6_the_neon_api_key_is_16_to_512_printable_bytes`, w12). |
| W7 | The generated secrets are absent: `/vega/v2/password-account`, `/vega/v2/account-database-url`, `/vega/v2/pass-key/k1`. | Created by step 2 (`ci/secrets.sh`) when the switch is `on`, never when it is not; values through mode-0600 files, as the other secrets. The pass key is 32 random bytes in base64url (43 characters). Present but malformed (the URL not of `account.yaml`'s pattern, a pass key that is not 43 or more base64url characters): the preflight fails naming it. |
| W8 | The stack `vega-v2-account` is in a state CloudFormation cannot update: `ROLLBACK_COMPLETE` (a first creation that failed), any `*_FAILED`, any `*_IN_PROGRESS`. | The preflight fails naming the state and the recovery: the deploy role cannot delete a stack, so the owner deletes it from the Mac (`ROLLBACK_COMPLETE`), or runs `continue-update-rollback` (`UPDATE_ROLLBACK_FAILED`). Nothing is changed. |
| W9 | A preflight failure blocks the colleague's Deploy too. | Every preflight message ends with how to deploy without the account: set `/vega/v2/account-deploy` to `off`. |
| W10 | The steps run in the wrong order. | With the switch `on`: the database stack (security group `AccountSG`) at step 1; the secrets at step 2; the worker stack at step 3, whose migrate task then names `/vega/v2/password-account` (it exists since step 2: a task naming a missing parameter does not start); the migrate task at step 5 (the account SQL, then the login); the account stack last, at step 11, after the alerts: it imports the security group and its store connects as the login, and its failure leaves everything else deployed (the run still fails: no `done`). |
| W11 | A shared template's new resource or secret exists before the switch. | `database.yaml` (security group, its two rules, its export), `worker.yaml` (the migrate task's `V2_ACCOUNT_PASSWORD`) and `alerts.yaml` (the connections threshold counts the account's 18) take a parameter `Account`, `false` by default. `deploy.sh` passes `Account=true` when `on`, and nothing otherwise, so a stack keeps its previous value: a later `off` Deploy never removes the security group the account stack imports (the database stack's update would fail: an export in use) nor the migrate task's password. |
| W12 | A secret reaches a log, a command line or CloudFormation's events. | Never printed by `deploy.sh` or `secrets.sh`. The database URL, the pass key and the Neon key reach the stack as `NoEcho` parameters on the command line, as the read API's URL does (`api.yaml`): visible to `ps` on the runner only, masked in the workflow's log with `::add-mask::`, `****` in CloudFormation's events. The password reaches the migrate task as an ECS secret. |
| W13 | A package is built from the wrong entry, or the store's without its CA. | The offline check of each kind fails the build: `account-front` answers a request `503 NOT_CONFIGURED` (not 404: without settings it serves nothing), `account-store` answers a command `{ ok: false, code: 'NOT_CONFIGURED' }` and holds `rds-ca.pem`; `api` and `live` keep their 404 check. |
| W14 | The CloudFormation role may not create the account's security group. EC2 authorizes `ec2:CreateSecurityGroup` on two resources, the group and the VPC, and sets the condition key `ec2:Vpc` for neither: the statement `SecurityGroups` (any resource, `ec2:Vpc` equal to the VPC) allows neither, `SecurityGroupCreate` allowed the group alone. Seen on Deploy 132 (24 Nov 2026), the first with the switch `on`: `AccountSG` `CREATE_FAILED`, « not authorized to perform: ec2:CreateSecurityGroup on resource: …:vpc/vpc-08e400afa07fc1812 », the database stack rolled back to its state (`UPDATE_ROLLBACK_COMPLETE`) and the Deploy stopped at step 1, nothing else changed. | `deploy-roles.yaml`'s `SecurityGroupCreate` names both resources: `security-group/*` and the VPC of `database.yaml`'s groups (one VPC id in both files). The output `AccountGrants` becomes `2` and the preflight asks for `2` (W4): a roles stack that holds the first grants only is refused before step 1, with the owner's command, instead of failing every Deploy at step 1. |
| M1 | The runner of `sql/` runs where it should not (any football suite, today's migrate task). | It runs only when `V2_ACCOUNT_PASSWORD` is set, the only way the login is asked for (it joins the group `vega_account` that `001` creates). Without it nothing of `account` or `account_admin` is read or touched, and the output line is as before (`migrations applied=… total=… logins=…`). |
| M2 | The files are applied partly, twice, or out of order. | After the football `migrate()`, before `ensure_logins()`: the files `NNN_name.sql` of `sql/`, by name; each one not recorded runs in its own transaction with the insert of its record (`account_admin.applied`: name, sha256 of its bytes, instant). The line gains `account applied=N total=M`. |
| M3 | A second run changes something. | `account applied=0`, the records unchanged; the login's password and limit set again (`ALTER ROLE`). |
| M4 | A file applied once is edited. | The run stops with an error naming the file (`ACCOUNT_SQL_CHANGED 001_accounts.sql`); no later file runs; the task exits non-zero, which stops the Deploy at step 5 before the account stack. |
| M5 | A file fails midway. | Its transaction rolls back: nothing of it and no record; the files before it stay recorded; exit non-zero. Once fixed, the next run applies it. |
| M6 | Two migrate tasks run at once. | Each transaction takes `pg_advisory_xact_lock(hashtext('vega-account-migrations'))` before it reads the record: each file is applied once, the other run finds it recorded. |
| M7 | The password is set but the image holds no `account/sql` (or an empty one). | The task fails before any migration, naming the directory. |
| M8 | The record is read or changed by a login. | `account_admin` belongs to the owner, is not in schema `account`, and grants nothing to anyone (`PUBLIC`, `vega_account`, `vega_read`, `vega_collect`, `vega_calc`). |
| M9 | A football suite's rebuild (`DROP SCHEMA … api,ops,agg,core CASCADE`, then the migrations) takes a person's data with it. | `account` and `account_admin` and their rows survive it; no football schema depends on them; no Python suite drops either schema. |
| M10 | The store's copies hold more connections than the login allows, or the logins more than the instance. | `vega_v2_account` has the limit 2 × 8 + 2 = 18 (8 copies of the store, `ReservedConcurrentExecutions` in `account.yaml`, one connection each, `max: 1` in `lambda/store-index.mjs`; two generations during a deploy; a margin of 2), and a copy gives its idle connection back within 2 minutes. The four logins together hold 96, under 200. |

## 11. Not covered yet

- A real Neon token: the claims and header Neon sets (`kid`, the `sub` format) are taken from
  Neon's documentation and Better Auth's source, not from a token (no Neon project exists yet).
- The Lambda Invoke API itself: the production transport is tested with a stand-in for the SDK's
  `send`; the SDK, IAM and throttling are only exercised once deployed.
- PostgreSQL 18 (production): the suites run on 16 locally; CI runs 18.
- A real Deploy with the switch on: section 10 is exercised offline (a stand-in `aws`) and on a
  local PostgreSQL, never against AWS.
- The meaning of the document's keys: the site's (`user-preferences.js`, `validateContract`), on every load.
- The merge at the first sign-in: the site's adapter (section 6).
- Rate limits: a Function URL takes no web ACL; the front's reserved concurrency bounds it.
- Stripe itself: the checkout and portal routes answer `503 PAYMENTS_UNAVAILABLE` until a provider is given
  (section 13); the webhook does not exist yet.
- `EdgeGate` on AWS: it ran in Node.js and in njs (the engine CloudFront's runtime is built on), never in CloudFront.

## 12. The paywall at the edge (`infra/aws/api.yaml` EdgeGate, `test/edge-gate.test.mjs`, `backend/tests/test_account_deploy.py`)

Written on 24 Dec 2026, before the function. The grid is `dashboard/shared/plan-access.js`. One switch, SSM
`/vega/v2/paywall`, read by the Deploy: absent or `off`, every read stays public.

| # | What can go wrong | Expected outcome |
|---|---|---|
| E1 | The grid changes and the function keeps the old list (its runtime imports nothing). | The test fails and prints the list to paste. |
| E2 | The function and `gate.mjs` disagree on a path, a parameter, a pass or a method. | The same decision, status, headers and body on every combination of the test (more than 20,000 requests: variant spellings, forged and expired passes, unknown keys). |
| E3 | A reserved read is open to the level below, or closed to its own. | Refused one level below, open at its level and for a founder. |
| E4 | The access logs lose the family, or the cache key changes, once the gate replaces `EdgeFamily`. | Same first half in both functions (held equal); a refusal is logged under its family too. |
| E5 | The function outgrows CloudFront's 10 KB, for instance with two keys during a rotation. | The test measures it with two keys. |
| E6 | Off, something of the paywall still reaches production. | No key, no function: the default behaviour keeps `EdgeFamily`. |
| E7 | A reserved read is served by another behaviour, which the gate does not see. | None of the other path patterns matches a reserved read. |
| E8 | A browser's preflight refuses `X-Vega-Pass` while the gate is off and the site already sends it. | The origin allows the header too. |
| E9 | The pass splits the cache or reaches the origin. | In no cache policy and no origin request policy. |
| E10 | The switch is absent or off while a key exists. | The stack gets an empty `PassKeys`. |
| E11 | The gate verifies with another key than the one that signs. | Both stacks get `/vega/v2/pass-key/k1`; the value is masked in the log. |
| E12 | On without a key (every subscriber refused), or a third value. | The Deploy stops before changing anything. A Deploy of the worker or the alerts alone does not read the switch. |
| E13 | The switch cannot be read (a refused right, a throttled call): taken as absent, the Deploy would open the reserved reads. | The Deploy stops before changing anything; only a parameter that does not exist reads as off. |
| E14 | A read that groups others is reserved when they are not, or open when one of them is reserved. | `/api/nations/lines` asks what the reads it stands for ask: nothing. |
| E15 | A read open to all for a while stays open after its last second, or opens another with it. | The function looks at its own clock at each request: no Deploy closes it. Before, no pass is asked; after, its plan's. |

Turning it on takes effect for the answers already cached too: the gate runs before the cache. Browsers keep what
they already hold.

## 13. Checkout and customer portal (`src/front.mjs`, `test/billing.test.mjs`)

Written on 24 Dec 2026, before the routes. `createFront` takes a `billing` provider: Stripe (section 14), or `null` until it is configured.

| # | What can go wrong | Expected outcome |
|---|---|---|
| B1 | A person presses a plan before payments are connected. | `503 PAYMENTS_UNAVAILABLE`, no retry: the site says that payments open soon. Nothing is written. |
| B2 | The body names an unknown plan or interval, a price, or anything else. | `400 INVALID_REQUEST`. Only `{ plan: plus or pro, interval: month or year, locale, terms: eu, uk, us or intl }`: the price is chosen by the server, never by the browser. |
| B3 | An account with a live subscription buys a second one. | `409 ALREADY_SUBSCRIBED`, before the provider is called: a change of plan goes through the portal. |
| B4 | The portal is asked by an account that never paid. | `409 NO_CUSTOMER`. |
| B5 | The provider fails, or answers something else than an https address. | `502 PAYMENTS_FAILED`, retry allowed. The provider's error is not disclosed. |
| B6 | A founder or a granted account buys a plan. | Allowed: a grant is not a subscription. |
| B7 | `GET /account/billing` says that a portal exists while there is none. | `portalAvailable` is true only with a provider and a customer. `checkoutAvailable` says whether a plan can be bought. |
| B8 | The portal is asked for a change: an unknown plan or interval, or anything else in the body. | `400 INVALID_REQUEST`. Without a body, the portal opens on its first page. |

## 14. Stripe (`src/stripe.mjs`, `src/mails.mjs`, `scripts/stripe-setup.mjs`, `test/stripe.test.mjs`)

Written on 24 Dec 2026. Stripe itself is a stand-in in the tests (`test/stripe-stand-in.mjs`): the real one is met in its
test mode (`DEPLOYMENT.md`, section 7).

| # | What can go wrong | Expected outcome |
|---|---|---|
| K1 | The payment page sells something else than the site: price, trial, terms, no box to tick. | Price by lookup key, 7 days for Plus only, the terms of the buyer's region in their language, consent required. |
| K2 | Events arrive twice, late or out of order. | Each one reads the subscription at Stripe again: the last state wins. |
| K3 | Somebody else than Stripe sends an event. | `400`, nothing written: signature of the raw body, 5 minutes of tolerance. |
| K4 | A second subscription: the base missed the first, a page is paid while another is asked for, two are asked for at the same moment. | The open pages are closed, then Stripe is asked too, before a payment page is given: one paid meanwhile is seen. Of two made at the same moment, the last one stays. Check subscriptions again after creation and close that page too if the earlier order was paid. |
| K5 | A trial taken again, on another plan, after a cancellation, or under another account of the same address. | One per account and per e-mail address, ever. The answer says whether the trial was given (`hasTrial`), so the site never announces free days that Stripe will not give. An address that cannot be looked up does not cost the purchase. |
| K6 | The price at Stripe is not the one shown. | No payment page. |
| K7 | A change of plan, or a cancellation. | Up: at once. Down or cancelled: at the end of what is paid. |
| K8 | Stripe or the base does not answer. | The event gets a 5xx and is sent again; the buyer is told to try again; no key or message of Stripe's in the answer. |
| K9 | The Stripe account sells something else. | Ignored. One of our prices without a known plan is an error, never a free pass. |
| K10 | From test mode to live. | New customers are made; what a test card bought ends a day after the purchase, however often it is read again. |
| K11 | The account is deleted. | The open payment pages are closed, then Stripe is asked. Refused while a subscription still renews, as Stripe says it and not only the base; allowed once cancelled. One that waits for a payment (refused, given up, paused) is stopped, cancelled or not. What was read is written, should an event be late. What goes on all the same, paid or taken up again after the deletion, is stopped, with an alert in the log; a period begun within the days of a withdrawal is refunded, an older one is not. |
| K12 | Half of the configuration. | The payments alone stay closed, and the log names what is missing. |
| K13 | Half of the parameters, or a wrong value, at the Deploy. | It stops before any change. Resend's two alone are allowed (S14). |
| K14 | Stripe renews, and says so an hour late or not at all. | The plan stays open two days past its term; the daily run reads what was missed. Not for a subscription that ends. |
| K15 | « Mon compte » shows a state older than Stripe's. | `POST /account/billing` reads Stripe again, including active contracts behind newer cancellations, then answers as `GET`. Stripe silent: the last state known. |
| K16 | The portal does not take the change asked for (a payment late, a change already planned). | It opens on its first page. |
| K17 | Two orders at the same instant, which do not see each other. | The open pages are listed again once made: the last one stays, the others are closed. |
| K18 | A subscription stops before its term, and the event is lost. | The daily run asks for the cancelled ones too, until their period is over: the plan closes, and the e-mail that tells the end goes if it had failed (for three days). |
| K19 | The customer is deleted in Stripe's Dashboard. | Stripe stops its subscriptions and keeps its id alone: the account is read on the subscription, by the event and by the daily run. The plan closes; the person can buy again, or delete the account. |
| R1, R2 | A withdrawal that stops halfway, or asked twice. | Refunded once, for the days not used; the trial costs nothing. |
| R3 | A withdrawal after 14 days. | Nothing stopped, nothing refunded, « late »: a person answers. 3 days of margin (weekends, holidays). |
| R4 | The unused part after a change of plan. | Line by line, never more than was paid. |
| R5 | A withdrawal after a change of plan, planned or made, or after a refund made by hand in Stripe. | The planned change is dropped, the unused days are given back once, less what was already refunded. |
| R5 | Switching from annual Plus to monthly Pro leaves money on the next invoice. | Refund the unused time and the remaining credit from that subscription to the card, capped at the original payments. Offset the matching credit once after success. Keep unrelated credit intact. Flag uncertain adjustments and unsuccessful refunds for review. |
| R5 | An older credit of the customer paid for days not used: left by an earlier subscription, or given by support. | The card gets back what it paid, never more; the rest goes back to the balance, once, and only what its ledger shows it paid: a discount or a credit note is no credit. When it cannot be put back, or when a bill that the card never settled keeps some of it, the answer is never « done »: the subscription stops, and a person sees to it. An error of Stripe's own on this credit counts as a refusal: it is repeated for a day under the same key, and the subscription does not wait for it. |
| R6 | A contract of the United Kingdom, from 1 January 2027. | The 14 days run again after a trial and at each yearly renewal (DMCC Act 2024). Earlier periods cannot fund this refund or reduce it. Credit spent on renewal goes back to the balance. |
| R7 | A person holds two subscriptions by accident, and withdraws. | Both are left: the statement does not say which one. A checkout debit belongs only to the initial invoice of the subscription that page sold. One that cannot be settled yet does not hold the other. When one is past its 14 days, that one goes on and the answer is « late », with what the other gave back: a person answers. |
| R8 | A first try stops halfway, and Stripe bills the subscription again before the statement is sent again: the end of the free days, a renewal, a change of plan, a card that pays at last. | The sums of the first try no longer hold. The subscription stops, nothing more goes out by itself, and a person gives back what was taken since. |
| R8 | The money is given back and the subscription stopped, then Stripe, the base or the last answer fails. | « Done » all the same: a cancellation is read again at Stripe before it is called a failure, and the event or the daily run writes the base. |
| R9 | Stripe refuses the refund (a payment disputed at the bank), or the bank sends it back after accepting it, before the subscription has stopped. | The subscription stops all the same, and a person sees to the money, however often the statement is sent. An answer that only asks for another try (409, 424, 429) is no refusal: nothing stops before the refund is made. |
| M1, M2 | An e-mail sent twice, or never. | Each is stamped on the subscription; one that failed goes with the daily run (08:00 UTC). It never stops a plan from opening. |
| M3 | A reminder the law asks for is missed, or goes to somebody who left. | Trial 3 days before, year 35 days before, month every half year. |
| M4 | A text missing in a language. | Checked for the 8. |
| M5 | A page can change before delivery, and a link alone is not a durable medium (CJEU, C-49/11). | Checkout saves the public text in `account.sale_terms` and records its edition on the subscription. Confirmations and retries carry that text in full. An order predating the archive has only its regional address, so retries use the first available copy. |
| M6 | Checkout could not read the page, or the edition is unavailable. | If the archive is unavailable, the page can supply only an exact match to the recorded edition. Without a verified copy, the confirmation waits for the next daily runs with an alert in the log. After two days it goes with the address alone. |
| M7, M8 | A change of plan, made or planned, or a cancellation taken back, is not told. | One e-mail each. A subscription sold before these mails existed is noted in silence. |
| M9 | A payment is refused and nobody says so. | One e-mail per period, and one when Stripe gives up. None when the person had cancelled. |
| M10 | The reminder names the price of today when a change is planned. | It names the plan and the price it renews into. |
| M11 | A confirmation sent after a cancellation announces a payment. | It says when the access ends. Dates as each country writes them. |
| M12 | The person changed the site's language since the order. | The e-mails follow the language kept on the account; that of the order without one. |
| M13 | An account is deleted, and its subscription cannot be stopped yet. | No e-mail goes to it. The next daily run stops it. |
| P1 | The setup script run twice. | Nothing twice. |
| P2 | Run with the live key while the file of the test mode's secret is still there, or towards a folder that does not exist: the webhook was created and its secret, given once, was lost. | Refused before Stripe is asked for anything; the older file is untouched. |

Known limits: a withdrawal more than 14 days after the subscription began is « late », also when the person moved up to Pro
since: a person decides whether the difference is owed. An address changed in the portal is the invoices', not the account's.

## 15. The sign-in e-mails (`src/auth-mails.mjs`, `src/auth-texts.mjs`, `test/auth-mails.test.mjs`)

Written on 28 December 2026. Neon Auth makes the codes (address confirmation, forgotten password) and the reset link, and
asks `POST /account/auth-mail` to send them: once its webhook holds `send.otp` and `send.magic_link`, Neon sends nothing
itself. For a code or a reset link it tells the person « sent » whatever we answer, so only our own log and alarm know of
a loss. Neon tries three times at once, 15 seconds in all, after a 5xx, a 408 or a 429; never after another 4xx
([Neon's webhooks](https://neon.com/docs/auth/guides/webhooks), read on 28 December 2026).

| # | What can go wrong | Expected outcome |
|---|---|---|
| S1 | Somebody else than Neon posts to the route, changes the body, or sends a captured call again later. | `400 SIGNATURE_INVALID`, no e-mail: signature of the raw body and its time by a key of Neon's set (section 4), 5 minutes of tolerance. |
| S2 | Neon changes its signature or its keys, and every code is refused. | A call that carries Neon's headers and fails is counted as a lost code. One without them is a stranger's, and is not. |
| S3 | The key set cannot be read. | `503`: Neon asks again. |
| S4 | Neon asks twice for the same e-mail (its first try was too long). | One e-mail: the event's id is Resend's idempotency key, and the text is the same at each try (the minutes left are counted from the event, not from now). |
| S5 | Resend does not answer, or fails. | `503`, and Neon asks again. The last try, or one with no time left for another, is counted as lost. |
| S6 | More than ten requests a second reach Resend. | One more try after the wait it names, a second at most, inside the same call. |
| S7 | The 100 e-mails of the day (or the month's) are used up, or the key or the domain is refused. | `422`, so that Neon does not insist, and counted as lost at once. |
| S8 | The day's limit comes near. | From 80 e-mails, each one leaves a line, and an alarm says so before anybody is refused. A paid plan sends no such figure: no line. |
| S9 | The address cannot receive mail (Resend answers 422). | `422`, a line, not counted: nothing for us to repair. |
| S10 | The e-mail comes in another language than the site's. | The site adds the language to the browser's name it forwards; English when there is none, or an unknown one. |
| S11 | Neon asks for something this code does not know: a new kind of code, a text message, another event. | A new kind of code leaves with a neutral sentence. A text message or another event: `200`, nothing leaves, and the log says « ignored ». |
| S12 | A signed event has no address, no code, or a link that is not https. | `422`, nothing leaves, counted as lost. |
| S13 | A code, a link or an address reaches a log. | Never: a line holds the kind, the reason and Resend's status. |
| S14 | Payments are closed, or their settings are wrong. | The codes go on: they need Resend's two settings only. |
| S15 | Resend's settings are missing or wrong while Neon counts on us. | `503`, counted as lost. The rest of the account API goes on. |

Not covered: a call that never reaches us (the ten copies busy, the function's address deleted) leaves no line of ours, and
Neon keeps no log of its deliveries. To give the e-mails back to Neon's own sender: `DEPLOYMENT.md`, section 8.

## 16. The look of the e-mails (`dashboard/shared/mail-page.js`, `tests/mail-page.test.mjs`)

Written on 29 December 2026. One page for the codes, the subscription and the receipt of a withdrawal (the site's).

| # | What can go wrong | Expected outcome |
|---|---|---|
| E1 | A person answers, and nobody reads it. | Every e-mail says not to reply and gives the contact, in the 8 languages. A subscriber's answer reaches the contact all the same (`Reply-To`): a cancellation or a withdrawal may be written that way. An answer to a code goes nowhere. |
| E2 | The pictures are refused, or the symbol's file leaves the site. | « Agonetic » is text and stays, and the e-mail says the same. The file's address never changes: the e-mails already sent read it. |
| E3 | A name typed in the withdrawal form holds a tag. | It is written as text. |
| E4 | The reader's app is dark. | Apple Mail takes our dark colours. An app that turns the colours round (Gmail) leaves the symbol whole: its night is in the picture. |
| E5 | The page is over 102 KB and Gmail cuts it. | About 28 KB with the terms of sale in full. |
| E6 | The code is copied with spaces in it. | One word: the space between its figures is drawn. |
| E7 | A box or a rounded corner comes back. | A test refuses it: the owner turned the first design down for that. |

## 17. The match of the week (`src/store.mjs`, `src/front.mjs`, `src/pass.mjs`, `src/gate.mjs`, `sql/009_weekly_match.sql`)

Written on 29 December 2026. A free account opens the whole analysis of one match a week, of its choice. Tests: `store`, `front`, `pass`, `gate` and `edge-gate`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| W1 | The same match is asked twice (two tabs, a double click). | The same answer, and the week still starts at the first choice. |
| W2 | A second match before seven days are over. | `409 WEEKLY_USED` with the end of the week; the first one stays open. |
| W3 | Two choices at the same time. | One row an account: the first wins, the other gets the 409. |
| W4 | A subscriber spends a choice, or the choice stays after the account. | Nothing is written for a plan, which opens them all. The choice is in the person's export and goes with the account. |
| W5 | The pass names something that is not a match. | It is not signed, and not read. |
| W6 | The pass opens another match, or Pro. | At the edge as in `gate.mjs`: what is under `/api/matches/{id}/`, at level 2, for that id alone. |
| W7 | The pass outlives the week. | It ends with the week when that comes first. |
| W8 | The pass of a subscriber names a match and is read as a free account's. | It names none. |

## 18. The assistant's questions and the MCP server's keys (`src/assistant-store.mjs`, `src/keys.mjs`, `test/assistant.test.mjs`)

Written on 25 Dec 2026, changed on 30 Dec (the assistant for paid plans alone, the MCP server for every account) and on 31 Dec (the assistant's
week, counted in what the model costs). The quotas are `dashboard/shared/assistant-plans.js`. The two functions that spend them are
`backend/assistant` (its own `FAILURE_MODES.md`).

| # | What can go wrong | Expected outcome |
|---|---|---|
| Q1 | A free account asks the assistant. | Refused with the plan that opens it; nothing is written. |
| Q2 | The week's cost is passed, by short questions or by long ones. | Refused before the model is called, with the Monday it opens again (UTC). The last question may go over: its cost is known at its end. |
| Q3 | Questions sent together all pass before any has cost anything. | Each open one holds an ordinary question's cost (`QUESTION_HELD`), counted in one transaction under the account's lock. |
| Q4 | The model or the network fails: the question is lost. | Given back. Its tokens stay counted, its cost does not. |
| Q7 | Questions made to fail, one after the other, spend our money for free. | Those that cost something are given back five times a day at most. |
| Q5 | A lost reply is sent again, or one account closes another's question. | One receipt a question: only its own account closes it, and only the first result counts. |
| Q6 | One account reads another's count. | The account is the session's, never a field of the request. The answer is a share, never an amount. |
| Q9 | The question carries the account's thousands of favourites, or a list that the site would not write stops it. | Five clubs, three national teams and ten players at most, each checked; what does not read is left out. |
| P1 | A key leaks from the base, the list, the export or a log. | Only its SHA-256 is held, and it is never given out. The text is shown once. |
| P2 | Keys made by the hundred, or with a name that hides something. | Every account may make one, five at most, a visible name. |
| P3 | A revoked key still opens; a key revoked by somebody else. | It stops at the next call; only its own account revokes it. |
| P4 | A key's public half guessed. | The same refusal as a key that never was; compared in constant time. |
| P5 | Calls beyond the hour or the month. | Refused and not counted. |
| P6 | The plan ends. | The keys stay, at the level and the limits the account has now. |
| P7 | The account is deleted. | Counts and keys go with it. |
| P8 | A malformed command. | Refused before any statement. |
| P9 | The data is copied through the MCP server, within the calls allowed. | The day's different records are counted (`sql/017`), each once; at the plan's limit the next answer is refused, and so is the next call. |
| P10 | Answers asked together all pass before any is counted. | Checked and counted under the account's lock: the limit, and the one answer that reaches it. |
| P11 | A month's copy made of small days. | The month counts its days together, a record read on two days once. Earlier months are deleted at the next count. |
| P12 | 4,096 places for up to 20,000 records: the count is wrong. | It allows for the places shared; within 5 % at every limit. A plan that opens the server without a line in `MCP_RECORDS` is given nothing, and a test says so. |

A reservation and its daily counters commit together. The account's own receipt (`sql/008`) holds the day and the
outcome, with no question or answer text. A lost settlement reply can be retried with that receipt without
repeating a credit or token charge. A function killed before sending any settlement leaves the question
open: it keeps an ordinary question's cost, and its tokens are unknown.

## 19. The assistant's conversations (`src/conversation-store.mjs`, `sql/011_assistant_conversations.sql`, `test/conversations.test.mjs`)

Written on 31 December 2026: a person finds a conversation again and goes on with it (the owner's request). Until then
nothing of what was asked or answered was kept. The assistant writes a turn once its answer has ended; the page lists,
opens and deletes. The question's receipt (`sql/008`) names the turn and still holds no text.

| # | What can go wrong | Expected outcome |
|---|---|---|
| V1 | Somebody reads, continues or deletes another account's conversation by its name. | The account is the session's, and every statement carries it: the same `404 CONVERSATION_GONE` as for a name that never was. Two accounts may choose the same name. |
| V2 | A lost reply is sent again: the turn is there twice. | Its receipt is its key: kept once, and said kept. |
| V3 | A conversation deleted in one window comes back because it goes on in another. | Only a first question makes a conversation; a later one whose conversation is gone is answered and not kept. |
| V4 | The base grows without end; an export passes what a function may answer (6 MB). | 200 conversations and 3 MB an account: past either, the one left alone the longest goes first, never the one in use. |
| V5 | The plan ends, and the person can no longer read or erase what they wrote. | Reading and deleting ask no plan. |
| V6 | The conversations stay after the account, or are missing from its export. | They go with it, and the export holds them whole. |
| V7 | A malformed command, half of an emoji, a NUL the base refuses. | Refused before any statement. |
| V8 | A title of a thousand characters or of several lines. | The first question on one line, 80 characters, cut between two. |
| V9 | A log keeps a title, a question or a conversation's name. | Never: the route and the status, as everywhere. |

## 20. The applications an account let in (`src/apps.mjs`, `sql/012_connected_applications.sql`, `test/apps.test.mjs`)

Written on 31 December 2026: a person sees which AI reads with their account, and ends it (the owner's request). Neon Auth's
OAuth server cannot do it: its agreement erased, it goes on renewing the application's tokens. So the account holds its
own list, written when the person accepts on `/autoriser`, and the MCP server refuses a token whose application is not in it.

| # | What can go wrong | Expected outcome |
|---|---|---|
| A1 | A token made by the sign-in server opens the data although its person never accepted here. | Refused (`APP_UNKNOWN`) until the application is in the list. |
| A2 | Disconnected, an application goes on reading with the token it holds, or with one it renews. | Refused at its next request, whatever the token, until the person accepts it again. The keys and the other applications go on. |
| A3 | Somebody disconnects another account's application. | The account is the session's, never a field of the request. |
| A4 | The list does not say which is which. | Its name, the site it sends back to (none for an application of the device), the day it was let in, the last day used. Accepted twice, it is there once. |
| A5 | Applications by the thousand. | 30 an account, and the person is told before anything is agreed to. |
| A6 | A name that hides something, a field too long, missing or unknown. | Refused before any statement. |
| A7 | The account is deleted, or exported. | They go with it; the export holds them; a deleted account lets nothing in. |
| A8 | A log keeps an application, its site or an account. | Never. |

What stays at Neon after « Déconnecter »: the application's own right to renew its token, which opens nothing here. The site
also erases Neon's agreement, so that an application that comes back asks again (`forgetOthers`,
`dashboard/frontend/src/services/authorize.js`).

## 21. The match dossiers (`src/dossier-store.mjs`, `sql/013_match_dossiers.sql`, `test/dossiers.test.mjs`)

Written on 31 December 2026: Agon writes the dossier of a match to come, and its page is shared by its link (the owner's
request). It is the one thing of this schema that anyone may read: it belongs to nobody.

| # | What can go wrong | Expected outcome |
|---|---|---|
| D1 | A shared dossier says who asked for it, or what they typed. | Neither is ever sent to the store: the row holds a match, a language, a hash of the figures and the page's content. An erased account leaves nothing here to erase. |
| D2 | Somebody finds the dossiers one after the other. | The link is a random UUID, and no command lists them. |
| D3 | A lost reply is sent again: two dossiers, or a shared one that changes under its readers. | The identifier is the assistant's own: the first row stays, never replaced. |
| D4 | The same match is written, and paid, for each person who asks. | The same match, language and figures within 24 hours give the dossier already there. |
| D5 | A malformed command, an account's name slipped in, half of an emoji, a NUL, a content without end. | Refused before any statement; 80,000 characters at most. |
| D6 | A link that never was. | `DOSSIER_GONE`, the same for every one. |
| D7 | The base grows without end. | Each new one costs its reader's week of AI (about 15 KB kept for 2 cents spent): the quota bounds it. |

## 22. The alerts a person asks Agon for (`src/alert-*.mjs`, `sql/014_alerts.sql`, `sql/015_alert_deliveries.sql`, `test/alerts.test.mjs`, `test/alert-growth.test.mjs`, `test/alert-watch.test.mjs`, `test/alert-story.test.mjs`, `tests/alert-poster.test.mjs`)

Written on 31 December 2026: « préviens-moi quand un jeune explose en Ligue 2 » (the owner's request). Agon makes the alert in
the conversation; every hour the account API reads the public data with a pass at the account's own level, and writes to the
person when somebody new meets the condition. No model reads or writes anything here: an alert costs nothing of the week.
The rules it can hold are `src/alert-rules.mjs`; the numbers that say « explose » and « s'impose » are `RISE` and `STARTER`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| L1 | The base leaks, and with it the addresses the alerts write to. | The address is sealed with the pass key, which the base never sees, and for its account alone: moved to another row, it does not open. It goes with the last alert. |
| L2 | A free account, or one with too many, makes one more. | Refused with the plan that opens it, or with the most it may hold (5, 20, 50). The same alert asked twice is there once. |
| L3 | Somebody reads or stops another account's alert. | The account is the session's, and every statement carries it: the same answer as for one that never was. |
| L4 | The same news twice, or everybody who was there already on the first day. | A find is written once a player and season, or once a match. Those true when the alert is made are kept as known and never sent. |
| L5 | A busy evening spends the hundred e-mails a day that the sign-in codes share. | One e-mail per account per hour, three per rolling day, thirty for all. Count from confirmation, including a late retry. Deleting an alert keeps its count. Account erasure removes the account link. The hourly run clears counts after 24 hours. |
| L6 | The plan ends, and the e-mails go on; it comes back, and the alerts are gone. | They sleep, listed and erasable, and wake with the plan. |
| L7 | They stay after the account, or are missing from its export. | They go with it; the export holds them, and the address they write to. |
| L8 | A player back from an injury, or good for years, « explodes ». | High enough now, and higher by enough than before, on real minutes. |
| L9 | A player of unknown age passes for a youngster. | Never. The person is told how many could not be judged. Without an age condition the check reads no profiles. The e-mail uses ages available for the named players while it prepares the picture and checks the address. |
| L10 | A league that follows the calendar year is read in the wrong season. | Each is read in the season it is in. |
| L11 | An e-mail about a match whose figures are not there, or of a month ago. | Finished, its figures arrived, ten days old at most. |
| L12 | A language lacks a line, or calls a statistic otherwise than the site. | A test compares the eight languages with the site's own words. |
| L13 | An account with five alerts gets five e-mails; a check cut in the middle sends twice. | The oldest 1,000 finds at most share a reserved delivery. A retry uses its saved key and surviving finds. New arrivals wait for another e-mail. |
| L14 | The sender refuses. | A definite first refusal releases the place and the finds remain owed. A refused retry cannot rule out an earlier success. An address no key opens any more is counted, left, and written again at the person's next visit. |
| L15 | The read API is down, slow, or half answers. | A growing rule follows qualifying players across pages of the same publication. A partial read records nothing and the queue advances. Slow reads stop before the mail phase. |
| L16 | Anybody starts the check from the web, or one schedule starts the work of the other. | Only the event of its own AWS rule starts it. |
| L17 | The check breaks for days in silence. | It says so in one line that the « left undone » alarm counts. The line holds counts, never an address, an account or a title. |
| L18 | Agon is closed where the reader is (Russia), or their plan ended, and the e-mails cannot be stopped. | The alerts are listed and deleted in « Mon compte », Assistants IA, where the e-mails lead, whatever the country and the plan. |
| L19 | The e-mail says little of the player: a name and two figures (the owner's word for it, « trop basique »). | It opens on whoever of the first alert gained the most: his face in dots behind his ten last matches, his club's colour on those that count, his two halves, what changed the most in his play. The others come under him. |
| L20 | The site cannot draw the picture, is slow, or a read fails. | The e-mail leaves without it and says nothing of columns that are not there. Reads and picture have 8 s together. The hour's line counts those (`plain`). |
| L21 | An e-mail left, the base did not hear it, and its picture changed since: Resend refuses the second text under the same key. | That refusal means that the first one left: it counts as sent, and is not asked again. |
| L22 | Somebody writes an address of the picture of their own, to have us say something of a player or to make the site work. | The address holds file names and ten numbers: no name, no text. One spelling a picture, any other refused before anything is read, so the CDN keeps one copy. |
| L23 | A dark-skinned player turned white or could not be read, in one ink or on a night background; a yellow club's figure cannot be read on the paper. | Each dot keeps the photo's own colour, on paper, in dark mode too. The club's colour has a contrast of 3 at least; a yellow gives way to the crest's next colour, or to the ink. |
| L24 | A title or a name with a tag in it, a very long name, a player without a photo. | Text, always. A long name is drawn smaller. Without a photo, the columns alone; without ten matches, the photo alone; without both, no picture. |
| L25 | A person deletes an alert, changes address or loses their plan as the poster is drawn. | Check the recipient, plan and batch again just before dispatch. |
| L26 | The sender may have accepted an e-mail and its key is about to expire. | Leave one full invocation before the 24-hour limit. If still unknown at expiry, stop retries, count unresolved deliveries in the alarm and flag the finds in the export without claiming a mailing date. A message that never left may then be missed. Keep a place for a day from the last possible attempt. |
| L27 | The previous store records a send after the migration snapshot. | Count each newly acknowledged batch once, even if its alert is then deleted. The previous runner saved no key before sending. If its acknowledgement was lost, there is no record to distinguish an accepted e-mail from an unsent one across the upgrade. |

**What it does not do.** It knows no transfer, injury, club or coming match. A condition is looked at every hour, so a
player who meets it and loses it within the hour is not seen. The link « Gérer mes alertes » (`ALERTS_PAGE`,
`src/alert-mails.mjs`) opens the private beta until Agon is public (`backend/assistant/DEPLOYMENT.md`).
The picture is read from the public site (`/api/alert-image`), never from the beta, which asks an e-mail program to sign in.
