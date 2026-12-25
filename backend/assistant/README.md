# The assistant and the MCP server

Two doors on the same twelve reading tools (`src/tools`):

- **the assistant** answers a question in the site. Our key, our model, our cost: Plus and above, three trial questions
  for a free account;
- **the MCP server** gives the tools to the reader's own Claude or other client. No model on our side: Pro and above.

Each is a Lambda of its own (`infra/aws/account-ai.yaml`), beside the site and the account API: if one stops, nothing
else does. Neither holds a database connection nor a payment key. A tool reads the public API through CloudFront with a
pass signed at the reader's level, so the gate that refuses a reserved read to a browser refuses it here too.

| Folder | What it holds |
|---|---|
| `src/tools` | The twelve tools, the API client, the names people use turned into identifiers |
| `src/agent` | The model loop, the prompt, the HTTP handler of the assistant |
| `src/mcp` | The MCP handler, its key and token checks |
| `lambda` | The two entries |
| `eval` | Fifty questions and their checks, to choose a model on facts |

The quotas are `dashboard/shared/assistant-plans.js`; the store that counts them is `backend/account/src/assistant-store.mjs`.
What can go wrong: `FAILURE_MODES.md`. How to open either: `DEPLOYMENT.md`.

## The assistant's request

`POST /assistant/ask`, header `X-Vega-Session` (the Neon session's JWT, added by the site's relay `/api/assistant`, never
seen by the browser), JSON body:

```json
{ "question": "Qui marque le plus en Ligue 1 ?", "history": [{ "question": "…", "answer": "…" }], "lang": "fr" }
```

`history`: the last turns as text, oldest first, 6 at most, kept by the browser alone. `lang`: one of the site's eight.

Refused before anything is spent: a JSON `{ "ok": false, "error": { "code", "message", "retry", … } }`, as the account API
gives. `QUOTA_REACHED` (429) adds `scope` (`trial`, `trials`, `day` or `month`), `limit`, `level` and `resetsOn`.

Accepted: `200 text/event-stream`, one JSON object per event:

| Event | Data | Meaning |
|---|---|---|
| `step` | `{ "tool", "subject" }` | A tool is being read; `subject`: a short word of its input (a name, a statistic), or null |
| `text` | `{ "text" }` | A piece of the answer, in Markdown (paragraphs, lists, bold, tables, links to `/…` pages) |
| `reset` | `{}` | Forget the text received so far: the answer starts again |
| `done` | `{ "left", "stop" }` | The end. `left`: the questions left, by limit. `stop`: `end`, `length`, `refused` |
| `error` | `{ "code", "message", "retry", "left" }` | The end, without an answer: the question was given back |

A comment line (`: …`) keeps the connection open. Nothing after `done` or `error`.

## The MCP server's request

`POST /mcp` (streamable HTTP, stateless), `Authorization: Bearer vega_…`. A key is made and revoked in « Mon compte »
(`/account/keys`, `backend/account/src/front.mjs`). Never in the address.

## The settings

Read from the function's environment (`infra/aws/account-ai.yaml`). A missing or invalid one makes every request answer
`503 NOT_CONFIGURED`, and the cold start logs its name, never its value.

| Setting | Assistant | MCP | Value |
|---|---|---|---|
| `VEGA_RELEASE` | yes | yes | The release, as every function |
| `VEGA_NEON_AUTH_URL` | yes | no | The site's Neon Auth address: it verifies the session |
| `VEGA_PASS_KEYS`, `VEGA_PASS_KEY_CURRENT` | yes | yes | The keys that sign a pass, the account API's own |
| `VEGA_ACCOUNT_STORE_FUNCTION` | yes | yes | The name of the store's function |
| `VEGA_READ_ORIGIN` | yes | yes | The read API's address (CloudFront), an exact `https` origin |
| `VEGA_SITE_ORIGIN` | no | yes | The site's address, in front of the pages a tool names |
| `VEGA_ANTHROPIC_API_KEY` | yes | no | The key that pays for the answers |
| `VEGA_ASSISTANT_MODEL` | optional | no | `claude-opus-5-6` when absent |
| `VEGA_ASSISTANT_EFFORT` | optional | no | `low` when absent |
| `VEGA_MCP_ADDRESS` | no | yes | The public address of the server, as a client types it |
| `VEGA_MCP_ISSUER` | no | optional | The OAuth issuer; absent, only personal keys are accepted |

The two entries are `lambda/assistant-index.mjs` (an answer in stream: `RESPONSE_STREAM`) and `lambda/mcp-index.mjs`
(`BUFFERED`).
