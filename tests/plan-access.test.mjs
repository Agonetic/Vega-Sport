// The site's half of the paywall (docs/COMPTES_SITE.md section 14, P1 to P9; section 16, P16 to P18): the level, the reserved reads, the
// preview. The gate's half is backend/account/test/edge-gate.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { FEATURES, freeUntil, LEVELS, levelOfRead } from "../dashboard/shared/plan-access.js";
import {
  accessTo,
  levelNow,
  PASS_HEADER,
  planOf,
  playPlan,
  providePass,
  readWithPlan,
} from "../dashboard/frontend/src/services/plan-access.js";
import { paywallSetting } from "../dashboard/frontend/src/services/account-switch.js";

const RESERVED = "https://api.example/api/matches/m_3qap9x/advanced/network";
const PRO = "/api/forecasts/swap?season=2026%2F2027&out=p_a&in=p_b";
const PUBLIC = "/api/matches/m_3qap9x/stats";
const withMode = (mode, run) => async (t) => {
  const saved = process.env.NEXT_PUBLIC_VEGA_PAYWALL;
  process.env.NEXT_PUBLIC_VEGA_PAYWALL = mode;
  t.after(() => {
    if (saved === undefined) delete process.env.NEXT_PUBLIC_VEGA_PAYWALL;
    else process.env.NEXT_PUBLIC_VEGA_PAYWALL = saved;
    providePass(null);
    playPlan(null);
  });
  await run(t);
};
const sender = (...statuses) => {
  const sent = [];
  const send = async (options) => {
    sent.push(new Headers(options?.headers).get(PASS_HEADER));
    return new Response("{}", { status: statuses[sent.length - 1] ?? 200 });
  };
  return { sent, send };
};
const signedIn = (level, levelFailed = false) => ({ status: "signed-in", level, levelFailed });

test("P1 off, every block is open and a reserved read goes as before", withMode("", async () => {
  assert.equal(levelNow({ status: "signed-out", level: null }, "", null), 4);
  const { sent, send } = sender();
  await readWithPlan(RESERVED, {}, send);
  assert.deepEqual(sent, [null]);
}));

test("P2 the level of each state of the account", () => {
  assert.equal(levelNow({ status: "signed-out" }, "on"), 0);
  assert.equal(levelNow({ status: "off" }, "on"), 0);
  assert.equal(levelNow({ status: "unknown" }, "on"), null);
  assert.equal(levelNow(signedIn(null), "on"), null);
  assert.equal(levelNow(signedIn(null, true), "on"), "error");
  assert.equal(levelNow(signedIn(2), "on"), 2);
  // A level once read stays when a later read fails.
  assert.equal(levelNow(signedIn(3, true), "on"), 3);
});

test("P3 a feature is open from its level up, and never sold while the level is unknown", () => {
  for (const [name, { level }] of Object.entries(FEATURES)) {
    // A feature open to all for a while is looked at outside it here, inside it in P21.
    const now = Infinity;
    assert.equal(accessTo(name, null, { now }), "pending", name);
    assert.equal(accessTo(name, "error", { now }), "error", name);
    for (const own of [0, 1, 2, 3, 4])
      assert.equal(accessTo(name, own, { now }), own >= level ? "open" : "locked", `${name} ${own}`);
    assert.equal(LEVELS[planOf(name)], level, name);
  }
});

test("P4 a reserved read is not sent without the plan", withMode("on", async () => {
  for (const pass of [null, { pass: "p", level: 1 }]) {
    providePass({ pass: async () => pass });
    const { sent, send } = sender();
    await assert.rejects(readWithPlan(RESERVED, {}, send), { code: "PLAN_REQUIRED", minimumLevel: 2 });
    assert.deepEqual(sent, []);
  }
  providePass({ pass: async () => ({ pass: "p", level: 2 }) });
  await assert.rejects(readWithPlan(PRO, {}, sender().send), { minimumLevel: 3 });
}));

test("P5 the pass goes with reserved reads only", withMode("on", async () => {
  providePass({ pass: async () => ({ pass: "the-pass", level: 2 }) });
  const { sent, send } = sender();
  await readWithPlan(PUBLIC, {}, send);
  await readWithPlan(RESERVED, { headers: { Accept: "application/json" } }, send);
  await readWithPlan("https://elsewhere.example/x", {}, send);
  assert.deepEqual(sent, [null, "the-pass", null]);
}));

test("P6 a refused pass is renewed once, and only once", withMode("on", async () => {
  const asked = [];
  providePass({ pass: async (force) => (asked.push(force), { pass: force ? "new" : "old", level: 2 }) });
  const renewed = sender(401, 200);
  assert.equal((await readWithPlan(RESERVED, {}, renewed.send)).status, 200);
  assert.deepEqual(renewed.sent, ["old", "new"]);
  const refused = sender(403, 403, 200);
  assert.equal((await readWithPlan(RESERVED, {}, refused.send)).status, 403);
  assert.deepEqual(refused.sent, ["old", "new"]);
  assert.deepEqual(asked, [false, true, false, true]);
}));

test("P7 a plan lost meanwhile locks instead of asking again", withMode("on", async () => {
  providePass({ pass: async (force) => ({ pass: "p", level: force ? 1 : 2 }) });
  const { sent, send } = sender(403);
  await assert.rejects(readWithPlan(RESERVED, {}, send), { code: "PLAN_REQUIRED" });
  assert.equal(sent.length, 1);
}));

test("P8 the preview plays a plan without an account, and is refused in production", withMode("preview", async () => {
  playPlan("free");
  const locked = sender();
  await assert.rejects(readWithPlan(RESERVED, {}, locked.send), { code: "PLAN_REQUIRED" });
  playPlan("plus");
  await readWithPlan(RESERVED, {}, locked.send);
  assert.deepEqual(locked.sent, [null]); // the preview reads the public API: no pass
  // Before the browser reads the played plan (the server, the first client render), the level is not known.
  assert.equal(levelNow({ status: "off" }, "preview", undefined), null);
  assert.equal(levelNow({ status: "off" }, "preview", null), 4);
  assert.notEqual(paywallSetting({ VEGA_PAYWALL: "preview", VERCEL_ENV: "production" }), "preview");
}));

test("P9 the site and the gate read the same grid", () => {
  assert.equal(levelOfRead(PUBLIC), 0);
  assert.equal(levelOfRead(RESERVED), 2);
  assert.equal(levelOfRead(PRO), 3);
  // A player's chances elsewhere are Pro, outside the weeks when they are everyone's (P21); the example the API chooses is open.
  assert.equal(levelOfRead("/api/forecasts/signing?player=p_a", Infinity), 3);
  assert.equal(levelOfRead("/api/forecasts/signing-example?club=t_a"), 0);
  assert.equal(levelOfRead("/api/players/p_a/similar?season=x"), 2);
  assert.equal(levelOfRead("/api/players/p_a/similar?season=x&maxAge=23"), 3);
  // The teams' figures of the analyses are reserved too; the summary has its three on a path of their own.
  assert.equal(levelOfRead("/api/matches/m_a/advanced"), 2);
  assert.equal(levelOfRead("/api/matches/m_a/territory"), 0);
});

test("P16 the match of the week opens its analyses to a free account, and nothing else", () => {
  const now = Infinity, mine = { match: "m_a", weekly: "m_a", now };
  for (const [name, { level, weekly }] of Object.entries(FEATURES)) {
    assert.equal(accessTo(name, 1, mine), weekly ? "open" : "locked", name);
    assert.equal(accessTo(name, 1, { match: "m_b", weekly: "m_a", now }), "locked", name);
    assert.equal(accessTo(name, 1, { match: undefined, weekly: undefined, now }), "locked", name);
    assert.equal(accessTo(name, 0, mine), "locked", name);
    assert.equal(level === 2 || !weekly, true, name);
  }
});

test("P17 a pass that names a match opens the reads under that match, below Pro", withMode("on", async () => {
  providePass({ pass: async () => ({ pass: "p", level: 1, match: "m_3qap9x" }) });
  const { sent, send } = sender();
  await readWithPlan(RESERVED, {}, send);
  await readWithPlan("/api/matches/m_3qap9x/preview?depth=full", {}, send);
  assert.deepEqual(sent, ["p", "p"]);
  for (const other of [RESERVED.replace("m_3qap9x", "m_3qap9"), "/api/read/player?id=p_a&depth=full", "/api/forecasts/match?id=m_3qap9x&depth=full", PRO])
    await assert.rejects(readWithPlan(other, {}, send), { code: "PLAN_REQUIRED" }, other);
  assert.equal(sent.length, 2);
}));

test("P18 the depth of a read is reserved, the read without it is everyone's", () => {
  for (const path of ["/api/read/players?season=x", "/api/read/player?id=p_a", "/api/read/club?team=t_a", "/api/forecasts/match?id=m_a", "/api/forecasts/season?league=l_a", "/api/matches/m_a/preview?x=1"]) {
    assert.equal(levelOfRead(path), 0, path);
    assert.equal(levelOfRead(`${path}&depth=full`), 2, path);
  }
});

const SIGNING = "/api/forecasts/signing?player=p_a&club=t_a";
const UNTIL = FEATURES.transfer.free * 1000;

test("P21 « S'il signe là » is everyone's until the end of 1 February in Paris, then Pro again by itself", () => {
  assert.equal(new Date(UNTIL - 1).toLocaleString("sv", { timeZone: "Europe/Paris" }), "2027-02-01 23:59:59");
  for (const [now, open] of [[UNTIL - 30 * 86_400_000, true], [UNTIL - 1, true], [UNTIL, false], [UNTIL + 365 * 86_400_000, false]]) {
    const label = new Date(now).toISOString();
    assert.equal(levelOfRead(SIGNING, now), open ? 0 : 3, label);
    assert.equal(freeUntil(FEATURES.transfer, now), open ? UNTIL / 1000 : 0, label);
    for (const level of [0, 1, 2, "error"])
      assert.equal(accessTo("transfer", level, { now }), open ? "open" : level === "error" ? "error" : "locked", `${label} ${level}`);
    assert.equal(accessTo("transfer", 3, { now }), "open", label);
    assert.equal(accessTo("transfer", null, { now }), "pending", label);
    // No other feature opens with it.
    for (const name of Object.keys(FEATURES)) if (name !== "transfer") assert.equal(accessTo(name, 0, { now }), "locked", `${name} ${label}`);
    assert.equal(levelOfRead(PRO, now), 3, label);
  }
});

test("P22 while it is open the read goes without a pass; a gate that still refuses it gets the subscriber's", withMode("on", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: UNTIL - 1 });
  const asked = [];
  providePass({ pass: async (force) => (asked.push(force), { pass: "p", level: 3 }) });
  const open = sender(200);
  assert.equal((await readWithPlan(SIGNING, {}, open.send)).status, 200);
  assert.deepEqual([open.sent, asked], [[null], []]);
  // The site is online before the gate, or the visitor's clock is late: nobody who pays loses the tool.
  const behind = sender(401, 200);
  assert.equal((await readWithPlan(SIGNING, {}, behind.send)).status, 200);
  assert.deepEqual(behind.sent, [null, "p"]);
  providePass({ pass: async () => null });
  const visitor = sender(401);
  await assert.rejects(readWithPlan(SIGNING, {}, visitor.send), { code: "PLAN_REQUIRED", minimumLevel: 3 });
  assert.deepEqual(visitor.sent, [null]);
  // Another failure is the read's own.
  const down = sender(503);
  assert.equal((await readWithPlan(SIGNING, {}, down.send)).status, 503);
  // Over: as every Pro read.
  t.mock.timers.setTime(UNTIL);
  const over = sender();
  await assert.rejects(readWithPlan(SIGNING, {}, over.send), { code: "PLAN_REQUIRED", minimumLevel: 3 });
  assert.deepEqual(over.sent, []);
}));
