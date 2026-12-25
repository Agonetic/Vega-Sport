// End to end: a person's key from « Mon compte » to a tool's answer. The key is made through the account API's own
// front, the MCP server counts through the real seam (JSON text, as a Lambda Invoke) in the real store as the role
// vega_account, on a local PostgreSQL rebuilt from backend/account/sql; a real client speaks to it over HTTP.
// The read API is played (fixtures/api.mjs). Failure modes: FAILURE_MODES.md, section 5 (M19, M20).
//
//   VEGA_V2_ACCOUNT_TEST_DSN=postgresql://<owner>@127.0.0.1:5432/vega_v2_account_test node --test test/mcp-store.e2e.test.mjs
//
// Needs `npm ci` in backend/account too.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { MCP_PLANS } from "../../../dashboard/shared/assistant-plans.js";
import { createKeyring } from "../../account/src/pass.mjs";
import { createStoreClient, localInvoker } from "../../account/src/store-client.mjs";
import { createApi } from "../src/tools/api.mjs";
import { createMcp } from "../src/mcp/server.mjs";
import { createTokenVerifier } from "../src/mcp/tokens.mjs";
import { fakeApi, json } from "./fixtures/api.mjs";
import { ADDRESS, ISSUER, issuerKey, listen, NOW, SITE } from "./mcp-support.mjs";

const skip = !process.env.VEGA_V2_ACCOUNT_TEST_DSN && "requires VEGA_V2_ACCOUNT_TEST_DSN (local vega_v2_account_test)";
const PRO = "acc-pro",
  FREE = "acc-free";
const issuer = issuerKey();
let db, pool, server, account, logs;

before(async () => {
  if (skip) return;
  // pg is backend/account's own: loaded only with a base.
  const [support, { createPool, createStore }, { createFront }, { createSessionVerifier }] = await Promise.all([import("../../account/test/support.mjs"), import("../../account/src/store.mjs"), import("../../account/src/front.mjs"), import("../../account/src/session.mjs")]);
  db = await support.freshBase();
  pool = createPool(support.DSN, { role: "vega_account" });
  const store = createStoreClient(localInvoker(createStore({ pool }).handle));
  const keyring = createKeyring({ current: "p1", keys: { p1: Buffer.alloc(32, 9) } });
  const neon = support.makeKey("neon-1");
  const front = createFront({ verifier: createSessionVerifier({ authUrl: support.AUTH_URL, fetchJwks: support.jwksServer(() => [neon]).fetch, clock: () => support.NOW }), origins: [SITE], keyring, store, neon: null, clock: () => support.NOW });
  account = async (accountId, method, path, body) => {
    const out = await front(support.event(method, path, { headers: { "x-vega-session": support.token(neon, { sub: accountId }), "content-type": "application/json" }, ...(body && { body: JSON.stringify(body) }) }));
    return { status: out.statusCode, body: JSON.parse(out.body) };
  };
  await db.query("INSERT INTO account.accounts (account_id) VALUES ($1), ($2)", [PRO, FREE]);
  await db.query("INSERT INTO account.grants (account_id, level, reason) VALUES ($1, 3, 'test')", [PRO]);
  logs = [];
  server = await listen(createMcp({
    store,
    api: createApi({ origin: "https://read.test", keyring, fetch: fakeApi().fetch, clock: () => NOW }),
    siteOrigin: SITE,
    address: ADDRESS,
    tokens: createTokenVerifier({ issuer: ISSUER, address: ADDRESS, clock: () => NOW, fetch: async () => json(issuer.jwks) }),
    clock: () => NOW,
    log: (line) => logs.push(line),
  }));
});
after(async () => {
  await server?.close();
  await pool?.end();
  await db?.end();
});

async function connect(bearer, mode = "legacy") {
  const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode }, logger: {} });
  await client.connect(new StreamableHTTPClientTransport(server.url, { requestInit: { headers: { authorization: `Bearer ${bearer}` } } }));
  return client;
}
const counted = async () => (await db.query("SELECT coalesce(sum(calls), 0)::int AS n FROM account.mcp_usage WHERE account_id = $1", [PRO])).rows[0].n;

test("M19 a key made in « Mon compte » opens the server, is counted, reaches its limit, and closes when revoked", { skip }, async () => {
  assert.equal((await account(FREE, "POST", "/account/keys", { name: "Claude" })).status, 403);
  const made = await account(PRO, "POST", "/account/keys", { name: "Claude" });
  assert.equal(made.status, 201);
  for (const mode of ["legacy", "auto"]) {
    const client = await connect(made.body.key, mode);
    const before_ = await counted();
    assert.equal((await client.listTools()).tools.length, 12);
    assert.equal(await counted(), before_, "listing is free");
    const result = await client.callTool({ name: "classement", arguments: { competition: "Ligue 1" } });
    assert.ok(!result.isError);
    assert.equal(await counted(), before_ + 1);
    await client.close();
  }
  const listed = await account(PRO, "GET", "/account/keys");
  assert.equal(listed.body.keys[0].lastUsedOn, new Date().toISOString().slice(0, 10));
  assert.equal(listed.body.left.hour, MCP_PLANS[3].hour - 2);

  const client = await connect(made.body.key);
  await db.query("UPDATE account.mcp_usage SET calls = $2 WHERE account_id = $1", [PRO, MCP_PLANS[3].hour]);
  const full = await client.callTool({ name: "classement", arguments: { competition: "Ligue 1" } });
  assert.equal(full.isError, true);
  assert.match(full.content[0].text, /Limite de 60 appels par heure/);
  assert.equal(await counted(), MCP_PLANS[3].hour, "a refused call is not counted");
  await db.query("DELETE FROM account.mcp_usage");

  assert.deepEqual((await account(PRO, "POST", "/account/keys/revoke", { id: made.body.id })).body, { revoked: true });
  await assert.rejects(client.callTool({ name: "classement", arguments: { competition: "Ligue 1" } }));
  await assert.rejects(connect(made.body.key));
  assert.ok(!logs.join().includes(made.body.key) && !logs.join().includes(PRO));
});

test("M20 an access token opens it for its own account; a plan that ended closes it at once", { skip }, async () => {
  const client = await connect(issuer.token({ sub: PRO }), "auto");
  assert.ok(!(await client.callTool({ name: "ballon_or", arguments: {} })).isError);
  await assert.rejects(connect(issuer.token({ sub: FREE })), /403|Pro/);
  await assert.rejects(connect(issuer.token({ sub: "acc-nobody" })));
  assert.equal((await db.query("SELECT 1 FROM account.accounts WHERE account_id = 'acc-nobody'")).rowCount, 0, "asking creates no account");
  await db.query("DELETE FROM account.grants WHERE account_id = $1", [PRO]);
  await assert.rejects(client.callTool({ name: "ballon_or", arguments: {} }));
});
