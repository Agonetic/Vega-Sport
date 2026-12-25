# The assistant and the MCP server: what can go wrong

Each line names a way to fail, what happens then, and the test that holds it (`test/`).

## 1. The read API behind the tools

`src/tools/api.mjs`, `test/tools.test.mjs`; the same tools on the real handler and its seeded base:
`test/tools-contract.test.mjs`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| A1 | A tool opens what the reader's plan does not. | Each read carries a pass signed at the reader's own level: the gate before the cache refuses it, as in a browser. The model's words change nothing. |
| A2 | A read is reserved to a higher plan. | The model is told which plan opens it, nothing else. |
| A3 | A publication changes under a read (409), or the base is cold (503). | Asked once more; then « indisponible », never a third time. |
| A4 | An answer over 2 MB, slower than 8 s, or that is not JSON. | A read that failed, as A3. |
| A5 | The person leaves during a question. | The reads stop, and nothing more is asked. |
| A6 | A model gives an address, a path or a query of its own. | No tool takes one: an identifier has a strict form, the origin is a setting, a redirect is an error. |
| A7 | A player, a season or a team Agonetic does not hold. | Said so, with what exists when it helps (the seasons, the competitions of that name). |
| A8 | An input outside a tool's schema, an unknown tool. | Refused before any read. |
| A9 | A schema that lets an unknown field through. | Every schema is closed. |
| A10 | « Lyon » means Lyon La Duchère, « Nice » finds no OGC Nice, « Man City » nothing at all: the site's search gives four clubs, by the alphabet. | The clubs' directory completes it: the names that answer the most words, then the Power Ranking. Nicknames and French names are translated first. A person's name asks for no directory. |
| A11 | A player's season cut at 25 matches: 13 goals said for the 34 of Salah in 2024/2025. | The read gives 25 matches a page: the tool, which adds the totals up itself, asks for the whole season in one. |
| A12 | « The next match » is the 15:00 one when another starts at 12:30: the read puts a day's matches by identifier. | The tool reads the day whole, sorts by kick-off, then keeps what was asked. |

## 2. Who asks, and what they have left

`src/agent/handler.mjs`, `test/assistant-handler.test.mjs`. The counting itself is the store's: `backend/account/FAILURE_MODES.md`,
section 15.

| # | What can go wrong | Expected outcome |
|---|---|---|
| U1 | A question is answered without being counted, or read above the reader's plan. | It is taken from the quota before the model is called, and closed with its tokens. The reads carry the level the store gave. |
| U2 | No question is left. | `429 QUOTA_REACHED` with the limit reached, the plan and the day it opens again. Nothing is spent. |
| U3 | The store does not answer, or the account was erased. | `503 STORE_UNAVAILABLE`, `410`: never an open door. |
| U4 | Nothing was answered: the model's service failed, was too long, or declined. | The question is given back, and the reader sees it in `left`. Past five in a day that cost something, it counts, and `refunded: false` says so. |
| U5 | The store fails while the question is closed. | Tried twice. `left` never says given back what was not, and the log says `closed: false`. |
| U6 | The reader leaves midway. | The model is stopped. The question stays counted once the model was asked: asking and leaving would be free otherwise. Left before that, it is given back. |
| U7 | The current season cannot be read. | The model answers without being told it: its tools take the current one by themselves. |

Not held by a test: Lambda does not tell a function that its reader left, so there U6 only stops at the end of the
answer or of the time (L15).

## 3. The model and its loop

`src/agent/prompt.mjs`, `src/agent/loop.mjs`, `test/agent-loop.test.mjs`: the real SDK in front of a server that speaks as the API
does. What the model says, no test holds: `eval/` measures it.

| # | What can go wrong | Expected outcome |
|---|---|---|
| L1 | A date or a plan in the rules loses the kept prefix, and every question pays the tools in full. A parameter the model refuses. | The rules and the tools never change; what does comes after them. No sampling, no forced call, no thinking switched off. |
| L2 | The conversation is edited between two turns: the API refuses the thinking that follows. | It only grows, and each turn goes back as it came. |
| L3 | Several tools asked together, answered apart. | Read together, answered in one message. |
| L4 | A question reads without end. | Six calls. The next ones are refused, the model is told to answer, and then cannot read any more. |
| L5 | A tool's input is cut, malformed or outside its schema. | Never read. It comes back as received, so the model can ask again; not JSON at all, the turn is sent once more. |
| L6 | « Je regarde… » stays above the answer. | Words before a call are taken back (`reset`). |
| L7 | A fault of ours in a tool. | « Indisponible » for the model, the exception's name alone in the log. |
| L8 | A result of a size nobody expected. | Refused whole past 24,000 characters: a cut table would be read as a full one. |
| L9 | The answer is cut by its length. | Shown, with `stop: length`. Cut before its first word, the turn is sent once more with twice the room. |
| L10 | The service declines, sometimes after a few words. | They are taken back, no tool of that turn runs, `stop: refused`. |
| L11 | The model declines, and the API hands the question to an older one. | Never: the latest models alone (the owner's choice, 25 December 2026), so no `fallbacks` is sent. The reader is told it cannot answer (L10). |
| L12 | An empty answer, a schema not met, a pause, a stop this code does not know. | Sent once more, a pause resumed three times at most; then `ASSISTANT_NO_ANSWER`. |
| L13 | The API refuses. | Our fault (key, credit, request): `ASSISTANT_UNAVAILABLE`, no retry offered. Its load: `ASSISTANT_BUSY`, after the SDK's own two retries. |
| L14 | The stream breaks midway. | The text is taken back and the turn sent once more. One such retry in a question, whatever the cause. |
| L15 | An answer that never ends. | 90 seconds for the whole question: what is shown stays (`length`), nothing shown is `ASSISTANT_TIMEOUT`. |
| L16 | The reader leaves. | The turn and the reads stop, nothing more is asked. |
| L17 | The model makes up a page's address. | `src/agent/links.mjs`: a link leads to a page a tool gave, or whose identifier it gave. Any other keeps its words alone, and the log counts it (`cutLinks`). |

The earlier turns are the browser's word. A person can write a false answer into them: they mislead themselves alone,
since no tool writes, and each read is still judged by the gate.

## 4. The assistant's HTTP answer

`src/agent/handler.mjs`, `src/agent/http.mjs`, `lambda/assistant-index.mjs`, `test/assistant-handler.test.mjs`.

| # | What can go wrong | Expected outcome |
|---|---|---|
| W1 | What stands on the way keeps the answer until its end. | `text/event-stream`, `no-transform`, a first line at once. |
| W2 | A body too large, of another form, in another language, with a field too many. | Refused before the store and the model are asked. An earlier turn longer than 4,000 characters is cut, not refused. |
| W3 | An event that is not a request; a Function URL that sends the status late. | `400`; the status and the headers go before the first byte, a refusal with its own. |
| W4 | A long silence closes the connection. | A comment line every ten seconds. |
| W5 | Another site's page asks in the reader's name. | No CORS header, no preflight answered: only a server can ask, with the session's token. |
| W6 | A setting missing or wrong. | `503 NOT_CONFIGURED`; the cold start logs its name, never its value. |
| W7 | A log keeps a question, an answer, an account, an address or a token. | Never: how it ended, the tools' names, the tokens, the time, the models. |

## 5. The MCP server

`src/mcp/`, `test/mcp.test.mjs` (a real client on a real port, through the Function URL's adapter);
`test/mcp-store.e2e.test.mjs` (the real store and the account API's front).

| # | What can go wrong | Expected outcome |
|---|---|---|
| M1 | A client of 2025, or of the revision of 2026-07-28. | Both connect, list and call. No session: any copy of the function answers any request. |
| M2 | An answer copied out of the site loses its source. | Each page is a full address of the site. |
| M3 | No key, half a key, another scheme. | `401` with `WWW-Authenticate`, before the store is asked. |
| M4 | A key put in the address (`?key=…`), where proxies and histories keep it. | It opens nothing. |
| M5 | A key unknown or revoked, an erased account; a plan under Pro. | `401`; `403 LEVEL_REQUIRED`, naming Pro and `/offres`. The plan is read again at every request. |
| M6 | The hour's or the month's calls are spent. | The call answers `isError` with the limit in words: the model can say it. Nothing is read, listing still works. |
| M7 | Several calls in one message list. | Each counts; 10 messages at most. |
| M8 | The store does not answer. | `503` with `Retry-After`: never an open door. |
| M9 | claude.ai has no field for a key: it asks for OAuth. | With `VEGA_MCP_ISSUER`, the metadata names the issuer and its tokens are accepted beside the keys. |
| M10 | A token of the site's session, of another server, of another issuer, past, or unsigned. | `401`. The audience is this server's exact address. |
| M11 | No issuer set. | No metadata (`404`), and no token is accepted: keys alone. |
| M12 | The issuer cannot be read. | `503` for a token, the keys go on. Its key set is kept 10 minutes. |
| M13 | A log keeps a key, a token, an account or what was asked. | Never: the method, the tool's name, the status and the time only. |
| M14 | A page of another site drives a client on the person's machine (DNS rebinding). | An `Origin` other than the site's is `403`; a program sends none. |
| M15 | Another method, type or size; a body that is not JSON. | `405`, `415`, `413` (64 KB), `400`. |
| M16 | A client opens a stream to hear of changes. | Refused at once: nothing changes here, and the function would wait for its end. |
| M17 | A wrong input, or a fault of ours in a tool. | Said to the model as an error of the call; a fault is logged, never detailed to the client. |
| M18 | A setting missing or wrong. | `503 NOT_CONFIGURED`; the cold start logs its name, never its value. |
| M19 | A key is revoked while a client is connected. | Its next request is `401`. |
| M20 | A plan ends, or a token names an account without one. | `403` at the next request; no account is created by asking. |

Not held by a test: a Function URL is reported to rename `WWW-Authenticate` to `x-amzn-Remapped-WWW-Authenticate` on a
`401`. The site's relay of `/mcp` gives it its name back (`dashboard/frontend/src/server/mcp-proxy.js`).

## 6. What the tools never give

`test/tools.test.mjs`, `test/mcp.test.mjs` (M2).

| # | What is left out | Why |
|---|---|---|
| E1 | Market values, contracts, preferred foot; photos, crests and any provider's address. | Transfermarkt's, or not ours to hand over. The fields are read with the rest of a profile and dropped in the tool. |
| E2 | Bookmakers' odds, football-data.co.uk's archives, transfers, injuries, UEFA's and FIFA's coefficients, the operators' routes, any read in bulk (`whole=1`). | No tool asks for them. |
| E3 | OpenLigaDB's matches (ODbL) and the open cups' (OpenFootball, Fjelstul's World Cup Database, CC BY-SA). | Shown in the site with their credit; left out of the MCP server, which hands the data over. The season's record and the world ranking stay: they are Agonetic's own calculation. |

Open: PitchAPI's written agreement, for a paid display (the assistant) and above all for a copy handed to a third party
(the MCP server). The server stays closed until then (`DEPLOYMENT.md`).

