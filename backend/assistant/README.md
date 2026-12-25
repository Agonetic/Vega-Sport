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
