// The site's half of the paywall (docs/COMPTES_SITE.md section 14, P1 to P9): the level, the reserved reads, the
// preview. The gate's half is backend/account/test/edge-gate.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { FEATURES, LEVELS, levelOfRead } from "../dashboard/shared/plan-access.js";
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
    assert.equal(accessTo(name, null), "pending", name);
    assert.equal(accessTo(name, "error"), "error", name);
    for (const own of [0, 1, 2, 3, 4])
      assert.equal(accessTo(name, own), own >= level ? "open" : "locked", `${name} ${own}`);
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
  // A player's chances elsewhere are Pro, the example the API chooses is open.
  assert.equal(levelOfRead("/api/forecasts/signing?player=p_a"), 3);
  assert.equal(levelOfRead("/api/forecasts/signing-example?club=t_a"), 0);
  assert.equal(levelOfRead("/api/players/p_a/similar?season=x"), 2);
  assert.equal(levelOfRead("/api/players/p_a/similar?season=x&maxAge=23"), 3);
  // The teams' figures of the analyses are reserved too; the summary has its three on a path of their own.
  assert.equal(levelOfRead("/api/matches/m_a/advanced"), 2);
  assert.equal(levelOfRead("/api/matches/m_a/territory"), 0);
});
