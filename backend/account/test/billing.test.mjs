// Checkout and customer portal: the place a payment provider plugs into (src/front.mjs). A recorder stands in
// for the provider; Stripe's own is in stripe.test.mjs. Failure modes: backend/account/FAILURE_MODES.md, section 13 (B1 to B7).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createFront } from "../src/front.mjs";
import { createSessionVerifier } from "../src/session.mjs";
import { createKeyring } from "../src/pass.mjs";
import { createStoreClient, localInvoker } from "../src/store-client.mjs";
import { AUTH_URL, SITE, NOW, makeKey, token, jwksServer, event } from "./support.mjs";

const URLS = { checkout: "https://checkout.example/c/1", portal: "https://portal.example/p/1" };
function setup({ held = {}, provider = true, answer = (kind) => ({ url: URLS[kind] }) } = {}) {
  const key = makeKey("k1"), asked = [], stored = [];
  const record = (kind) => async (input) => {
    asked.push([kind, input]);
    return answer(kind);
  };
  const handler = createFront({
    verifier: createSessionVerifier({ authUrl: AUTH_URL, fetchJwks: jwksServer(() => [key]).fetch, clock: () => NOW }),
    origins: [SITE],
    keyring: createKeyring({ current: "k1", keys: { k1: Buffer.alloc(32, 7) } }),
    store: createStoreClient(localInvoker(async (command) => {
      stored.push(command);
      return { ok: true, value: { level: 1, hasStripeCustomer: false, hasActiveSubscription: false, grant: null, subscription: null, ...held } };
    })),
    billing: provider ? { checkout: record("checkout"), portal: record("portal") } : null,
    clock: () => NOW,
  });
  const headers = { "X-Vega-Session": token(key, { sub: "acc-pay" }), Origin: SITE, "Content-Type": "application/json" };
  const call = async (method, path, body) => {
    const out = await handler(event(method, path, { headers, ...(body !== undefined && { body: JSON.stringify(body) }) }));
    assert.equal(out.headers["cache-control"], "no-store");
    return { status: out.statusCode, body: JSON.parse(out.body) };
  };
  return { call, asked, stored };
}
const order = { plan: "plus", interval: "month", locale: "fr", terms: "eu" };

test("B1: without a provider both routes say that payments are not open, and ask nothing", async () => {
  const { call, stored } = setup({ provider: false });
  for (const [path, body] of [["/account/checkout", order], ["/account/portal", undefined]]) {
    const out = await call("POST", path, body);
    assert.equal(out.status, 503, path);
    assert.equal(out.body.error.code, "PAYMENTS_UNAVAILABLE");
    assert.equal(out.body.error.retry, false);
  }
  assert.deepEqual(stored, []);
});

test("B2: an order is a plan and an interval by name, nothing else", async () => {
  const { call, asked } = setup();
  for (const plan of ["plus", "pro"]) for (const interval of ["month", "year"]) {
    const out = await call("POST", "/account/checkout", { ...order, plan, interval });
    assert.deepEqual([out.status, out.body], [200, { url: URLS.checkout }]);
  }
  assert.deepEqual(asked.map(([, input]) => input), ["plus", "pro"].flatMap((plan) => ["month", "year"].map((interval) => ({ accountId: "acc-pay", email: "person@example.com", ...order, plan, interval }))));
  asked.length = 0;
  for (const bad of [{}, { plan: "plus", interval: "month" }, { ...order, locale: "xx" }, { ...order, terms: "https://elsewhere" }, { ...order, price: "price_1" }, { ...order, plan: "founder" }, { ...order, interval: "day" }, { ...order, plan: ["plus"] }, [], null, "plus"])
    assert.equal((await call("POST", "/account/checkout", bad)).body.error.code, "INVALID_REQUEST", JSON.stringify(bad));
  assert.deepEqual(asked, []);
});

test("B3, B6: a live subscription is not bought twice; a granted level buys freely", async () => {
  const live = setup({ held: { level: 2, hasActiveSubscription: true } });
  const out = await live.call("POST", "/account/checkout", { ...order, plan: "pro" });
  assert.deepEqual([out.status, out.body.error.code], [409, "ALREADY_SUBSCRIBED"]);
  assert.deepEqual(live.asked, []);
  const founder = setup({ held: { level: 4, grant: { level: 4 } } });
  assert.equal((await founder.call("POST", "/account/checkout", order)).status, 200);
});

test("B4: the portal opens for a customer only", async () => {
  const none = setup();
  assert.deepEqual([(await none.call("POST", "/account/portal")).body.error.code, none.asked], ["NO_CUSTOMER", []]);
  const customer = setup({ held: { hasStripeCustomer: true } });
  assert.deepEqual((await customer.call("POST", "/account/portal")).body, { url: URLS.portal });
  const change = { plan: "pro", interval: "year" };
  await customer.call("POST", "/account/portal", change);
  assert.deepEqual(customer.asked, [["portal", { accountId: "acc-pay" }], ["portal", { accountId: "acc-pay", order: change }]]);
});

test("B5: a provider that fails or answers another kind of address is 502, its error kept", async () => {
  for (const answer of [() => { throw new Error("sk_live_secret refused"); }, () => ({}), () => null, () => ({ url: "javascript:alert(1)" }), () => ({ url: "http://pay.example/" })]) {
    const { call } = setup({ answer });
    const out = await call("POST", "/account/checkout", order);
    assert.deepEqual([out.status, out.body.error.code, out.body.error.retry], [502, "PAYMENTS_FAILED", true]);
    assert.doesNotMatch(JSON.stringify(out.body), /sk_live/);
  }
});

test("B7: the billing snapshot says what can be done today", async () => {
  const said = async (options) => {
    const { body } = await setup(options).call("GET", "/account/billing");
    return [body.checkoutAvailable, body.portalAvailable];
  };
  assert.deepEqual(await said({ provider: false, held: { hasStripeCustomer: true } }), [false, false]);
  assert.deepEqual(await said({}), [true, false]);
  assert.deepEqual(await said({ held: { hasStripeCustomer: true } }), [true, true]);
});
