# Tools and a connection that drops, 24 December 2026

Failure modes: `docs/FAILURE_MODES_TOOLS.md`, section 12. Tests: `tests/tool-retry.test.mjs` and `tests/e2e/tool-retry.e2e.mjs`, both written before the code.

## Before, in production

Two loads out of about eighty never showed their tool (« Comparer », « Précision »), on a bad connection. 48 loads on a good one: none stuck. Cutting one request at a time gave:

| What failed | Once | Twice |
|---|---|---|
| Data of « Précision », of « Comparer » | stuck | stuck |
| Texts of « Pépites », « Précision », « Styles de jeu » | opens in English | stuck on « Chargement… » |
| Lists of « Pépites », « Styles de jeu » | opens | opens |

That the two loads were stuck for this reason is likely, not proven.

## After, on the local build

`tool-retry.e2e.mjs`: 27 cuts on six tools (texts, data, the tool's own code), in Chromium at 1440 px and WebKit at 390 px. One cut: the tool opens, in French, without a message. A cut that lasts: « Chargement impossible » and « Réessayer », which opens the tool once the connection is back, without reloading the page. When the tool's own code does not come, the site's error page reloads the page.

`analysis-tools` (tools and ways, Chromium 1440 and WebKit 390), `tool-speed` and `layout-gaps` (tools, 1440 px) pass.

## Limits

- « Recruter » is on the Pro plan and the API refuses its simulator without an account: the journeys use made-up answers for that read (`tests/e2e/support/swap-stand-in.mjs`).
- Only the tools ask again by themselves. The rest of the site keeps its rule: a cut read is not repeated (`tests/public-api-fetch.test.mjs`).
- No physical iPhone.
