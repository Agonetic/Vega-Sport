// The MCP server behind a real HTTP port, driven by a real client and by hand, on a store and a read API played here.
// Failure modes: FAILURE_MODES.md, section 5 (M). The real store: mcp-store.e2e.test.mjs.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { createKey } from "../../account/src/keys.mjs";
import { createKeyring, verifyPass } from "../../account/src/pass.mjs";
import { StoreRefusal, StoreUnavailable } from "../../account/src/store-client.mjs";
import { createApi } from "../src/tools/api.mjs";
import { TOOLS } from "../src/tools/index.mjs";
import { lambdaHandler } from "../src/mcp/lambda.mjs";
import { createMcp, createMcpFromEnv, MAX_BATCH, MAX_BODY } from "../src/mcp/server.mjs";
import { createTokenVerifier } from "../src/mcp/tokens.mjs";
import { CALLS, fakeApi, FORBIDDEN, json } from "./fixtures/api.mjs";
import { ADDRESS, fakeStore, ISSUER, issuerKey, listen, NOW, SITE } from "./mcp-support.mjs";

const keyring = createKeyring({ current: "p1", keys: { p1: Buffer.alloc(32, 7) } });
const KEY = createKey().text;
const open = [];
after(() => Promise.all(open.map((close) => close())));

async function setup({ store = fakeStore({ keys: [{ text: KEY, accountId: "acc-key" }], accounts: { "acc-key": 3, "acc-oauth": 4 } }), instead, tokens = null } = {}) {
  const reads = fakeApi({ instead });
  const logs = [];
  const api = createApi({ origin: "https://read.test", keyring, fetch: reads.fetch, clock: () => NOW });
  const server = await listen(createMcp({ store, api, siteOrigin: SITE, address: ADDRESS, tokens, clock: () => NOW, log: (line) => logs.push(JSON.parse(line)) }));
  open.push(server.close);
  const post = async (body, headers = {}, path = "/mcp") => {
    const response = await fetch(new URL(path, server.url), { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${KEY}`, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) });
    return { status: response.status, headers: response.headers, text: await response.text() };
  };
  const connect = async (mode = "legacy", bearer = KEY) => {
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode }, logger: {} });
    await client.connect(new StreamableHTTPClientTransport(server.url, { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }));
    open.push(() => client.close());
    return client;
  };
  return { ...server, post, connect, logs, store, asked: reads.asked };
}
const call = (id, name = "ballon_or", args = {}) => ({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } });
const said = (result) => JSON.parse(result.content[0].text);
const errorOf = ({ text }) => JSON.parse(text).error;

for (const [mode, version] of [["legacy", "2025-11-25"], [{ pin: "2026-07-28" }, "2026-07-28"], ["auto", "2026-07-28"]])
  test(`M1 a client of the ${version} revision (${JSON.stringify(mode)}) connects, lists and calls`, async () => {
    const { connect, store, logs } = await setup();
    const client = await connect(mode);
    assert.equal(client.getNegotiatedProtocolVersion(), version);
    assert.equal(client.getServerVersion().name, "agonetic-sport");
    assert.match(client.getInstructions(), /conseil de pari/);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map((t) => t.name), Object.keys(TOOLS));
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.title, TOOLS[tool.name].title);
      assert.equal(tool.inputSchema.type, "object");
      assert.equal(tool.inputSchema.additionalProperties, false);
    }
    const result = await client.callTool({ name: "classement", arguments: { competition: "Ligue 1" } });
    assert.ok(!result.isError);
    assert.equal(said(result).tableaux[0].clubs[0].club, "Paris");
    // One call counted, whatever the messages around it.
    assert.equal(store.calls.reduce((n, c) => n + c.calls, 0), 1);
    assert.ok(store.calls.every((c) => c.command === "useMcpKey"));
    assert.ok(logs.some((l) => l.rpc === "tools/call" && l.tools[0] === "classement" && l.status === 200));
  });

test("M2 every tool's answer names full addresses, nothing excluded, nothing under a share-alike licence", async () => {
  const { connect, asked } = await setup();
  const client = await connect();
  for (const [name, input] of CALLS) {
    const result = await client.callTool({ name, arguments: input });
    const text = result.content[0].text;
    assert.ok(!result.isError, text);
    assert.ok(!text.includes(FORBIDDEN) && !text.includes("ODbL") && !text.includes("Coupe du monde 1998"), text);
    for (const [, page] of text.matchAll(/"page":"([^"]*)"/g)) assert.ok(page.startsWith(`${SITE}/`), page);
  }
  assert.ok(asked.every(({ pass }) => verifyPass(pass, keyring, NOW).level === 3), "read at the caller's level");
});

test("M3 no key, or something else in its place: 401, before the store is asked", async () => {
  const { url, post, store } = await setup();
  for (const authorization of ["", "Bearer", "Basic dmVnYTp2ZWdh", KEY, `Bearer ${KEY.slice(0, -1)}`, `Bearer ${KEY} ${KEY}`, "Bearer a.b.c"]) {
    const out = await post(call(1), { authorization });
    assert.equal(out.status, 401, authorization);
    assert.match(out.headers.get("www-authenticate"), /^Bearer /);
    assert.ok(!out.headers.get("www-authenticate").includes("resource_metadata"));
  }
  const bare = await fetch(url);
  assert.equal(bare.status, 401);
  assert.equal(store.calls.length, 0);
});

test("M4 a key in the address opens nothing, and is not logged", async () => {
  const { post, store, logs } = await setup();
  for (const path of [`/mcp?key=${KEY}`, `/mcp?access_token=${KEY}`, `/mcp/${KEY}`]) assert.ok([401, 404].includes((await post(call(1), { authorization: "" }, path)).status), path);
  assert.equal(store.calls.length, 0);
  assert.ok(!JSON.stringify(logs).includes(KEY));
});

test("M5 a key unknown or revoked: 401; a plan under Pro: 403 naming Pro and its page", async () => {
  const { post } = await setup({ store: fakeStore({ keys: [{ text: KEY, accountId: "acc-plus" }], accounts: { "acc-plus": 2 } }) });
  const under = await post(call(1));
  assert.equal(under.status, 403);
  assert.equal(errorOf(under).data.code, "LEVEL_REQUIRED");
  assert.match(errorOf(under).message, /Pro : https:\/\/site\.test\/offres$/);
  const other = await post(call(1), { authorization: `Bearer ${createKey().text}` });
  assert.equal(other.status, 401);
  assert.match(other.headers.get("www-authenticate"), /error="invalid_token"/);
  const erased = await setup({ store: fakeStore({ refusal: new StoreRefusal("ACCOUNT_ERASED", "") }) });
  assert.equal((await erased.post(call(1))).status, 401);
});

test("M6 the quota is told to the model in the call's answer; the rest goes on", async () => {
  for (const [details, words] of [[{ scope: "hour", limit: 60 }, /60 appels par heure/], [{ scope: "month", limit: 2000 }, /2\s000 appels par mois/]]) {
    const held = fakeStore({ keys: [{ text: KEY, accountId: "acc-key" }], accounts: { "acc-key": 3 } });
    const store = { calls: held.calls, call: (command, fields) => (fields.calls ? Promise.reject(new StoreRefusal("QUOTA_REACHED", "", details)) : held.call(command, fields)) };
    const { connect, asked } = await setup({ store });
    const client = await connect();
    assert.equal((await client.listTools()).tools.length, 12);
    const result = await client.callTool({ name: "ballon_or", arguments: {} });
    assert.equal(result.isError, true);
    assert.match(said(result).erreur, words);
    assert.equal(asked.length, 0, "nothing read");
  }
});

test("M7 several messages at once: each call counts, and there are not many", async () => {
  const { post, store } = await setup();
  const out = await post([call(1), call(2, "classement_agonetic", { liste: "clubs" }), { jsonrpc: "2.0", id: 3, method: "tools/list" }]);
  assert.equal(out.status, 200);
  assert.deepEqual(store.calls.map((c) => c.calls), [2]);
  assert.equal((await post(Array.from({ length: MAX_BATCH + 1 }, (_, i) => call(i)))).status, 400);
  assert.equal(store.calls.length, 1);
});

test("M8 a store that does not answer: 503, never an open door", async () => {
  const { post, logs, asked } = await setup({ store: fakeStore({ refusal: new StoreUnavailable() }) });
  const out = await post(call(1));
  assert.equal(out.status, 503);
  assert.ok(out.headers.get("retry-after"));
  assert.equal(asked.length, 0);
  assert.equal(logs.at(-1).reason, "store");
  const odd = await setup({ store: { call: () => Promise.reject(new StoreRefusal("INVALID_COMMAND", "secret detail")) } });
  const failed = await odd.post(call(1));
  assert.equal(failed.status, 500);
  assert.ok(!failed.text.includes("secret detail"));
});

const oauth = (key, state = {}) =>
  createTokenVerifier({
    issuer: ISSUER,
    address: ADDRESS,
    clock: () => NOW,
    fetch: async (url) => {
      state.asked = (state.asked ?? 0) + 1;
      assert.equal(String(url), `${ISSUER}/.well-known/jwks.json`);
      if (state.isDown) throw new TypeError("fetch failed");
      return json(key.jwks);
    },
  });

test("M9 an issuer set: its metadata, its tokens, and the keys still", async () => {
  const key = issuerKey();
  const { url, connect, store, post } = await setup({ tokens: oauth(key) });
  for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) {
    const response = await fetch(new URL(path, url));
    assert.equal(response.status, 200);
    const metadata = await response.json();
    assert.equal(metadata.resource, ADDRESS);
    assert.deepEqual(metadata.authorization_servers, [ISSUER]);
  }
  const unknown = await post(call(1), { authorization: "" });
  assert.equal(unknown.headers.get("www-authenticate"), `Bearer realm="Agonetic Sport", resource_metadata="${SITE}/.well-known/oauth-protected-resource/mcp"`);
  const client = await connect("auto", key.token());
  assert.ok(!(await client.callTool({ name: "ballon_or", arguments: {} })).isError);
  assert.ok(store.calls.every((c) => c.command === "useMcp" && c.accountId === "acc-oauth"));
  assert.equal((await post(call(1))).status, 200);
});

test("M10 a token made for another, by another, or past: 401", async () => {
  const key = issuerKey(),
    other = issuerKey();
  const { post, store } = await setup({ tokens: oauth(key) });
  const origin = new URL(ISSUER).origin;
  const bad = {
    "the site's own session": key.token({ iss: origin, aud: origin }),
    "another server's": key.token({ aud: "https://elsewhere.test/mcp" }),
    "this site, not this server": key.token({ aud: SITE }),
    "no audience": key.token({ aud: null }),
    "another issuer's": key.token({ iss: "https://evil.test" }),
    "past": key.token({ exp: NOW - 61 }),
    "without end": key.token({ exp: null }),
    "no account": key.token({ sub: null }),
    "an odd account": key.token({ sub: "a b" }),
    "another key under the same name": other.token(),
    "a key unknown": issuerKey("k2").token(),
    "no signature": key.token({}, { alg: "none" }),
    "another algorithm": key.token({}, { alg: "HS256" }),
  };
  for (const [what, token] of Object.entries(bad)) assert.equal((await post(call(1), { authorization: `Bearer ${token}` })).status, 401, what);
  assert.equal(store.calls.length, 0);
});

test("M11 no issuer: no metadata, and no token is accepted", async () => {
  const { url, post, store } = await setup();
  for (const path of ["/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-protected-resource"]) assert.equal((await fetch(new URL(path, url))).status, 404);
  assert.equal((await post(call(1), { authorization: `Bearer ${issuerKey().token()}` })).status, 401);
  assert.equal(store.calls.length, 0);
});

test("M12 an issuer out of reach: 503, the keys go on; its key set is read once", async () => {
  const key = issuerKey();
  const down = await setup({ tokens: oauth(key, { isDown: true }) });
  assert.equal((await down.post(call(1), { authorization: `Bearer ${key.token()}` })).status, 503);
  assert.equal((await down.post(call(1))).status, 200);
  const state = {};
  const up = await setup({ tokens: oauth(key, state) });
  for (let i = 0; i < 3; i++) assert.equal((await up.post(call(i), { authorization: `Bearer ${key.token()}` })).status, 200);
  assert.equal(state.asked, 1);
});

test("M13 a log line holds no key, token, account, nor what was asked", async () => {
  const key = issuerKey();
  const token = key.token();
  const { post, logs } = await setup({ tokens: oauth(key) });
  await post(call(1, "rechercher", { texte: "nom cherché" }));
  await post(call(1, "nom cherché"));
  await post({ jsonrpc: "2.0", id: 1, method: "nom cherché" }, { authorization: `Bearer ${token}` });
  await post(call(1), { authorization: `Bearer ${createKey().text}` });
  const text = JSON.stringify(logs);
  for (const secret of [KEY, token, "agonetic_", "acc-key", "acc-oauth", "nom cherché"]) assert.ok(!text.includes(secret), secret);
  assert.equal(logs.length, 4);
  assert.equal(logs[1].tools[0], "?");
  assert.equal(logs[2].rpc, "other");
});

test("M14 another site's page is refused (DNS rebinding), a program without an origin is not", async () => {
  const { post } = await setup();
  for (const origin of ["https://evil.test", "null", "http://localhost:3000", `${SITE}.evil.test`]) assert.equal((await post(call(1), { origin })).status, 403, origin);
  assert.equal((await post(call(1), { origin: SITE })).status, 200);
});

test("M15 a method, a type, a size or a body the server does not take", async () => {
  const { url, post, store } = await setup();
  const authorization = `Bearer ${KEY}`;
  for (const method of ["GET", "DELETE", "PUT"]) {
    const response = await fetch(url, { method, headers: { authorization } });
    assert.equal(response.status, 405, method);
    assert.equal(response.headers.get("allow"), "POST");
  }
  assert.equal((await post("a=1", { "content-type": "application/x-www-form-urlencoded" })).status, 415);
  assert.equal((await post(JSON.stringify(call(1, "x".repeat(MAX_BODY))))).status, 413);
  assert.equal((await post("{")).status, 400);
  assert.equal((await post(call(1), {}, "/")).status, 404);
  assert.equal(store.calls.length, 0);
  // JSON that is no message is refused by the protocol, without a fault of ours.
  for (const body of ["null", "3", "[]", "{}", '{"jsonrpc":"2.0","id":1,"method":"tools/call"}']) assert.ok((await post(body)).status < 500, body);
});

test("M16 a stream of changes is refused at once: the function would wait for its end", async () => {
  const { post } = await setup();
  const meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
  const out = await post({ jsonrpc: "2.0", id: 1, method: "subscriptions/listen", params: { _meta: meta, notifications: { toolsListChanged: true } } }, { "mcp-protocol-version": "2026-07-28", "mcp-method": "subscriptions/listen" });
  assert.ok(errorOf(out), out.text);
});

test("M17 a wrong input or an unknown name is said to the model, and a fault of ours is not detailed", async () => {
  const { connect, logs } = await setup({ instead: (url) => (url.pathname === "/api/rankings/award" ? json({ rows: "broken" }) : null) });
  const client = await connect();
  assert.equal((await client.callTool({ name: "fiche_joueur", arguments: { joueur: "Mbappé" } })).isError, true);
  assert.equal((await client.callTool({ name: "fiche_joueur", arguments: { joueur: "p_zzzzzz" } })).isError, true);
  const fault = await client.callTool({ name: "ballon_or", arguments: {} });
  assert.equal(fault.isError, true);
  assert.deepEqual(said(fault), { erreur: "Agonetic n'a pas pu répondre. Réessayer dans un instant." });
  assert.ok(logs.some((l) => l.fault?.startsWith("TypeError") && l.tool === "ballon_or"));
});

test("M18 without its settings the server answers 503 and names what is missing, never a value", async () => {
  const good = {
    VEGA_PASS_KEYS: `p1:${Buffer.alloc(32, 7).toString("base64url")}`, VEGA_PASS_KEY_CURRENT: "p1", VEGA_ACCOUNT_STORE_FUNCTION: "store", VEGA_READ_ORIGIN: "https://read.test", VEGA_SITE_ORIGIN: SITE, VEGA_MCP_ADDRESS: ADDRESS,
  };
  const ask = async (env) => {
    const lines = [];
    const store = fakeStore({ keys: [{ text: KEY, accountId: "acc-key" }], accounts: { "acc-key": 3 } });
    const invoke = async (payload) => {
      const { command, ...fields } = JSON.parse(payload);
      return JSON.stringify({ ok: true, value: await store.call(command, fields) });
    };
    const serve = createMcpFromEnv(env, { invoke, fetch: fakeApi().fetch, clock: () => NOW, log: (line) => lines.push(line) });
    const handler = lambdaHandler(serve);
    const out = await handler({ version: "2.0", rawPath: "/mcp", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${KEY}` }, requestContext: { http: { method: "POST" } }, body: JSON.stringify(call(1)) });
    return { out, lines };
  };
  assert.equal((await ask(good)).out.statusCode, 200);
  assert.equal((await ask({ ...good, VEGA_MCP_ISSUER: ISSUER })).out.statusCode, 200);
  for (const [name, value] of [["VEGA_PASS_KEYS", ""], ["VEGA_PASS_KEYS", "p1:short"], ["VEGA_ACCOUNT_STORE_FUNCTION", ""], ["VEGA_READ_ORIGIN", "http://read.test"], ["VEGA_READ_ORIGIN", "https://read.test/api"], ["VEGA_SITE_ORIGIN", undefined], ["VEGA_MCP_ADDRESS", `${ADDRESS}/`], ["VEGA_MCP_ADDRESS", `${ADDRESS}?a=1`], ["VEGA_MCP_ISSUER", "auth.test"]]) {
    const { out, lines } = await ask({ ...good, [name]: value });
    assert.equal(out.statusCode, 503, `${name}=${value}`);
    assert.equal(JSON.parse(out.body).error.data.code, "NOT_CONFIGURED");
    assert.deepEqual(JSON.parse(lines[0]).problems, [name]);
  }
  const strange = lambdaHandler(() => assert.fail("not reached"));
  assert.equal((await strange({ source: "aws.events" })).statusCode, 400);
});
