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
- Known, not changed: the broadcast strip (42 px, drawn when its code arrives; which match has a broadcaster is in a table loaded on demand) and, on a phone, the ranking line under the teams' names (15 px) still move the page, about 0.015 each; widths of 641 to 760 px, where the strip takes several rows, were not measured; a finished match without the summary's xG asks its shots once the probabilities have answered; past the 4 s limit a late block pushes the page as before. A local build has no visitor country, which hides the video block: the measures give it one (`COUNTRY=FR`).
- Evidence (scripts and results): `/home/romai/Agents/claude-runs/vega-improvements-20261215/match-cls/`.
- Linear: not consulted (the user's rule for this folder).
- Next action: the user's go to push the branch and open the pull request; after the deploy, the same six pages measured in production.
