// The questions, the personal keys and the calls an account may use (sql/006, src/assistant-store.mjs, src/keys.mjs),
// through the real front and the real store on a local PostgreSQL. Failure modes: FAILURE_MODES.md, section 15.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { ASSISTANT_PLANS, MCP_KEYS_MAX, MCP_PLANS, REFUNDS_PER_DAY, TRIALS_PER_DAY } from "../../../dashboard/shared/assistant-plans.js";
import { createFront } from "../src/front.mjs";
import { createKey, readKey } from "../src/keys.mjs";
import { createSessionVerifier } from "../src/session.mjs";
import { createKeyring } from "../src/pass.mjs";
import { createStore, createPool } from "../src/store.mjs";
import { createStoreClient, localInvoker, StoreRefusal } from "../src/store-client.mjs";
import { AUTH_URL, DSN, SITE, NOW, event, freshBase, jwksServer, makeKey, rowsOf, skipDb as skip, token } from "./support.mjs";

let db, pool, store, front, key;
const logs = [];
before(async () => {
  if (skip) return;
  db = await freshBase();
  pool = createPool(DSN, { role: "vega_account", max: 4 });
  store = createStoreClient(localInvoker(createStore({ pool }).handle));
  key = makeKey("neon-key-1");
  front = createFront({
    verifier: createSessionVerifier({ authUrl: AUTH_URL, fetchJwks: jwksServer(() => [key]).fetch, clock: () => NOW }),
    origins: [SITE],
    keyring: createKeyring({ current: "p1", keys: { p1: Buffer.alloc(32, 9) } }),
    store,
    clock: () => NOW,
    log: (line) => logs.push(line),
  });
});
after(async () => {
  await pool?.end();
  await db?.end();
});

const USAGE = { input: 0, cached: 0, output: 0 };
const refusal = (promise, code, details = {}) =>
  assert.rejects(promise, (error) => {
    assert.ok(error instanceof StoreRefusal, String(error));
    assert.equal(error.code, code);
    for (const [name, value] of Object.entries(details)) assert.deepEqual(error.details[name], value, name);
    return true;
  });
/** An account at a level, given by hand as the founders' are. */
async function at(id, level) {
  await store.call("session", { accountId: id });
  if (level > 1) await db.query("INSERT INTO account.grants (account_id, level, reason) VALUES ($1, $2, 'test') ON CONFLICT (account_id) DO UPDATE SET level = EXCLUDED.level", [id, level]);
  return id;
}
async function ask(method, path, sub, body) {
  const out = await front(event(method, path, { headers: { Origin: SITE, "X-Vega-Session": token(key, { sub }), ...(body && { "Content-Type": "application/json" }) }, body: body && JSON.stringify(body) }));
  return { status: out.statusCode, body: JSON.parse(out.body) };
}

test("Q1: a free account has its trial questions once, for good", { skip }, async () => {
  const id = await at("q1", 1);
  for (let left = ASSISTANT_PLANS[1].trial - 1; left >= 0; left--) assert.deepEqual((await store.call("askQuestion", { accountId: id })).left, { trial: left });
  await refusal(store.call("askQuestion", { accountId: id }), "QUOTA_REACHED", { scope: "trial" });
  // Another month does not give them back.
  await db.query("UPDATE account.assistant_usage SET day = day - 60 WHERE account_id = $1", [id]);
  await refusal(store.call("askQuestion", { accountId: id }), "QUOTA_REACHED", { scope: "trial" });
});

test("Q2: Plus stops at the day's limit, then at the month's; each says when it opens again", { skip }, async () => {
  const id = await at("q2", 2),
    { day, month } = ASSISTANT_PLANS[2];
  assert.deepEqual((await store.call("askQuestion", { accountId: id })).left, { day: day - 1, month: month - 1 });
  await db.query("UPDATE account.assistant_usage SET questions = $2 WHERE account_id = $1", [id, day]);
  const tomorrow = (await db.query("SELECT ((now() AT TIME ZONE 'UTC')::date + 1)::text AS d")).rows[0].d;
  await refusal(store.call("askQuestion", { accountId: id }), "QUOTA_REACHED", { scope: "day", limit: day, resetsOn: tomorrow });
  await db.query("UPDATE account.assistant_usage SET questions = $2 WHERE account_id = $1", [id, month]);
  await refusal(store.call("askQuestion", { accountId: id }), "QUOTA_REACHED", { scope: "day" });
  // Last month's questions count for nothing.
  await db.query("UPDATE account.assistant_usage SET day = (date_trunc('month', day) - interval '1 day')::date WHERE account_id = $1", [id]);
  assert.deepEqual((await store.call("getAssistant", { accountId: id })).left, { day, month });
});

test("Q3: two questions sent together never both take the last one", { skip }, async () => {
  const id = await at("q3", 1);
  await store.call("askQuestion", { accountId: id });
  const outcomes = await Promise.allSettled(Array.from({ length: 6 }, () => store.call("askQuestion", { accountId: id })));
  assert.equal(outcomes.filter((o) => o.status === "fulfilled").length, ASSISTANT_PLANS[1].trial - 1);
});

test("Q4: a question that got no answer is given back, once at most, and its tokens stay counted", { skip }, async () => {
  const id = await at("q4", 1);
  const { day, isTrial } = await store.call("askQuestion", { accountId: id });
  await store.call("closeQuestion", { accountId: id, day, isTrial, isRefunded: true, usage: { input: 1200, cached: 900, output: 40 } });
  assert.deepEqual((await store.call("getAssistant", { accountId: id })).left, { trial: ASSISTANT_PLANS[1].trial });
  await store.call("closeQuestion", { accountId: id, day, isTrial, isRefunded: true, usage: USAGE });
  assert.deepEqual((await db.query("SELECT questions, trials, input_tokens::int AS i, cached_tokens::int AS c, output_tokens::int AS o FROM account.assistant_usage WHERE account_id = $1", [id])).rows, [{ questions: 0, trials: 0, i: 1200, c: 900, o: 40 }]);
});

test("Q7: past the day's five, a question that cost something counts although nothing was answered; one that cost nothing never does", { skip }, async () => {
  const id = await at("q7", 2),
    free = await at("q7-free", 1);
  const nothing = USAGE,
    spent = { input: 900, cached: 0, output: 12 };
  const fail = async (accountId, usage) => {
    const { day, isTrial } = await store.call("askQuestion", { accountId });
    return store.call("closeQuestion", { accountId, day, isTrial, isRefunded: true, usage });
  };
  for (let i = 0; i < REFUNDS_PER_DAY; i += 1) assert.deepEqual(await fail(id, spent), { closed: true, refunded: true });
  assert.deepEqual(await fail(id, spent), { closed: true, refunded: false });
  assert.deepEqual(await fail(id, nothing), { closed: true, refunded: true });
  assert.equal((await store.call("getAssistant", { accountId: id })).left.day, ASSISTANT_PLANS[2].day - 1);
  // A trial given back still weighs on the day's ceiling of all free accounts.
  await fail(free, spent);
  const crowd = await at("q7-crowd", 1);
  await db.query("INSERT INTO account.assistant_usage (account_id, day, questions, trials) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2, $2)", [crowd, TRIALS_PER_DAY - 1]);
  await refusal(store.call("askQuestion", { accountId: free }), "QUOTA_REACHED", { scope: "trials" });
  await db.query("DELETE FROM account.assistant_usage WHERE account_id = $1", [crowd]);
});

test("Q5: free accounts together stop at the day's trials; a paid plan is not concerned", { skip }, async () => {
  const other = await at("q5-crowd", 1),
    free = await at("q5-free", 1),
    paid = await at("q5-paid", 2);
  await db.query("INSERT INTO account.assistant_usage (account_id, day, questions, trials) VALUES ($1, (now() AT TIME ZONE 'UTC')::date, $2, $2)", [other, TRIALS_PER_DAY]);
  await refusal(store.call("askQuestion", { accountId: free }), "QUOTA_REACHED", { scope: "trials" });
  assert.ok(await store.call("askQuestion", { accountId: paid }));
  await db.query("DELETE FROM account.assistant_usage WHERE account_id = $1", [other]);
});

test("Q6: the front tells what is left, for the session's own account", { skip }, async () => {
  const id = await at("q6", 2);
  await store.call("askQuestion", { accountId: id });
  const { status, body } = await ask("GET", "/account/assistant", id);
  assert.equal(status, 200);
  assert.deepEqual(body, { level: 2, plan: ASSISTANT_PLANS[2], left: { day: ASSISTANT_PLANS[2].day - 1, month: ASSISTANT_PLANS[2].month - 1 } });
});

test("P1: a key's text is given once; the base, the list, the export and the log never hold it", { skip }, async () => {
  const id = await at("p1", 3);
  const made = await ask("POST", "/account/keys", id, { name: "Claude Code" });
  assert.equal(made.status, 201);
  const { key: text } = made.body;
  const secret = text.split("_").slice(2).join("_");
  assert.ok(readKey(text));
  const listed = await ask("GET", "/account/keys", id);
  assert.deepEqual(listed.body.keys.map((k) => [k.id, k.name, k.lastUsedOn]), [[made.body.id, "Claude Code", null]]);
  const exported = await ask("GET", "/account/export", id);
  assert.equal(exported.body.mcp.keys.length, 1);
  const { secretHash } = readKey(text);
  for (const held of [JSON.stringify(listed.body), JSON.stringify(exported.body), logs.join("\n")]) {
    assert.ok(!held.includes(secret));
    assert.ok(!held.includes(secretHash));
  }
  assert.deepEqual((await db.query("SELECT secret_hash FROM account.mcp_keys WHERE account_id = $1", [id])).rows, [{ secret_hash: secretHash }]);
});

test("P2: only Pro and above make a key; five at most; a name with nothing hidden in it", { skip }, async () => {
  for (const level of [1, 2]) assert.equal((await ask("POST", "/account/keys", await at(`p2-${level}`, level), { name: "x" })).body.error.code, "LEVEL_REQUIRED");
  const id = await at("p2-3", 3);
  for (const body of [{}, { name: "" }, { name: " x" }, { name: "x".repeat(41) }, { name: "a\u202eb" }, { name: "a\nb" }, { name: 3 }, { name: "x", level: 4 }, [], null]) assert.equal((await ask("POST", "/account/keys", id, body ?? [])).status, 400, JSON.stringify(body));
  for (let i = 0; i < MCP_KEYS_MAX; i++) assert.equal((await ask("POST", "/account/keys", id, { name: `clé ${i} 🔑` })).status, 201);
  assert.equal((await ask("POST", "/account/keys", id, { name: "de trop" })).body.error.code, "KEYS_LIMIT");
});

test("P3: a revoked key stops at once, and nobody revokes another account's", { skip }, async () => {
  const id = await at("p3", 3),
    other = await at("p3-other", 3);
  const { body } = await ask("POST", "/account/keys", id, { name: "poste" });
  const { keyId, secretHash } = readKey(body.key);
  assert.equal((await store.call("useMcpKey", { keyId, secretHash, calls: 0 })).accountId, id);
  assert.deepEqual((await ask("POST", "/account/keys/revoke", other, { id: keyId })).body, { revoked: false });
  assert.equal((await store.call("useMcpKey", { keyId, secretHash, calls: 0 })).accountId, id);
  assert.deepEqual((await ask("POST", "/account/keys/revoke", id, { id: keyId })).body, { revoked: true });
  await refusal(store.call("useMcpKey", { keyId, secretHash, calls: 0 }), "KEY_INVALID");
});

test("P4: a key whose name exists and whose secret is another's is refused like one that never was", { skip }, async () => {
  const id = await at("p4", 3);
  const { body } = await ask("POST", "/account/keys", id, { name: "poste" });
  await refusal(store.call("useMcpKey", { keyId: readKey(body.key).keyId, secretHash: createKey().secretHash, calls: 1 }), "KEY_INVALID");
  for (const text of ["", null, "agonetic_x", `${body.key}a`, body.key.slice(1), body.key.toUpperCase()]) assert.equal(readKey(text), null);
});

test("P5: calls are counted by the hour and the month; the refused one is not", { skip }, async () => {
  const id = await at("p5", 3),
    { hour, month } = MCP_PLANS[3];
  assert.deepEqual((await store.call("useMcp", { accountId: id, calls: 2 })).left, { hour: hour - 2, month: month - 2 });
  await db.query("UPDATE account.mcp_usage SET calls = $2 WHERE account_id = $1", [id, hour]);
  await refusal(store.call("useMcp", { accountId: id, calls: 1 }), "QUOTA_REACHED", { scope: "hour", limit: hour });
  assert.equal((await store.call("useMcp", { accountId: id, calls: 0 })).left.hour, 0);
  assert.equal((await db.query("SELECT sum(calls)::int AS n FROM account.mcp_usage WHERE account_id = $1", [id])).rows[0].n, hour);
});

test("P6: an account that leaves Pro keeps its keys, and they open nothing", { skip }, async () => {
  const id = await at("p6", 3);
  const { body } = await ask("POST", "/account/keys", id, { name: "poste" });
  const used = { ...readKey(body.key), calls: 1 };
  assert.ok(await store.call("useMcpKey", used));
  await db.query("UPDATE account.grants SET level = 2 WHERE account_id = $1", [id]);
  await refusal(store.call("useMcpKey", used), "LEVEL_REQUIRED", { minimumLevel: 3 });
  assert.equal((await ask("GET", "/account/keys", id)).body.keys.length, 1);
});

test("P7: a deleted account leaves no count and no key", { skip }, async () => {
  const id = await at("p7", 3);
  const { body } = await ask("POST", "/account/keys", id, { name: "poste" });
  await store.call("askQuestion", { accountId: id });
  await store.call("useMcpKey", { ...readKey(body.key), calls: 1 });
  await store.call("erase", { accountId: id });
  const { assistant_usage, mcp_keys, mcp_usage } = await rowsOf(db, id);
  assert.deepEqual({ assistant_usage, mcp_keys, mcp_usage }, { assistant_usage: 0, mcp_keys: 0, mcp_usage: 0 });
  await refusal(store.call("useMcpKey", { ...readKey(body.key), calls: 1 }), "KEY_INVALID");
  await refusal(store.call("askQuestion", { accountId: id }), "ACCOUNT_ERASED");
});

test("P8: a command with a missing, extra or foreign field reaches no statement", { skip }, async () => {
  const id = await at("p8", 3);
  const bad = [
    ["askQuestion", { accountId: id, level: 4 }],
    ["closeQuestion", { accountId: id, day: "today", isTrial: false, isRefunded: true, usage: USAGE }],
    ["closeQuestion", { accountId: id, day: "2026-12-25", isTrial: false, isRefunded: true, usage: { input: -1, cached: 0, output: 0 } }],
    ["createMcpKey", { accountId: id, keyId: "x", secretHash: "y", name: "z" }],
    ["useMcp", { accountId: id, calls: 1.5 }],
    ["useMcpKey", { accountId: id, ...createKey(), text: undefined, calls: 1 }],
  ];
  for (const [command, fields] of bad) await refusal(store.call(command, fields), "INVALID_COMMAND");
});
