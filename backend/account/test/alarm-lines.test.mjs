// The two figures infra/aws/account.yaml draws from the front's log, against the lines the real front writes: one
// purchase, its event, its e-mails, the daily run, a deletion, and each way they fail. Stripe is the stand-in, the store
// a map (no base). Failure modes: docs/audits/2026-12-25/FAILURE_MODES_ACCOUNT_ALARMS.md, B and C.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createFrontFromEnv } from "../src/front.mjs";
import { setUpStripe } from "../scripts/stripe-setup.mjs";
import { createStripeStandIn, KEY, SECRET, sign } from "./stripe-stand-in.mjs";
import { AUTH_URL, SITE, event, jwksServer, makeKey, token } from "./support.mjs";

const template = readFileSync(new URL("../../../infra/aws/account.yaml", import.meta.url), "utf8");
/** The pattern whose matches feed a figure: a regular expression between two `%`. */
function patternOf(metric) {
  const found = [...template.matchAll(/FilterPattern: '%(.+)%'\n\s+MetricTransformations:\n\s+- \{MetricNamespace: Vega\/Account, MetricName: (\w+),/g)].filter(([, , name]) => name === metric);
  assert.equal(found.length, 1, `one filter for ${metric}`);
  return new RegExp(found[0][1]);
}
/** What CloudWatch reads: the runtime puts console.log's text in the `message` of a JSON line (LoggingConfig, JSON). */
const asLogged = (line) => JSON.stringify({ timestamp: new Date().toISOString(), level: "INFO", requestId: randomUUID(), message: line });

const SITE_URL = "https://app.example";
const order = { plan: "plus", interval: "month", locale: "fr", terms: "eu" };
const TERMS_PAGE = `<!doctype html><article class="legal"><h1 class="legal-title">Conditions</h1>${["Objet", "Prix", "Durée", "Rétractation"].map((title, i) => `<section class="legal-section"><h2><span class="legal-num">${i + 1}</span><span class="legal-heading">${title}</span></h2><div class="legal-prose"><p>Texte ${i}</p></div></section>`).join("")}</article>`;

/** One signed-in person on a site where payments are open. `act` runs a step and gives the lines it wrote. */
async function open(env = {}) {
  const id = "acc-alarms", email = "person@example.com", signer = makeKey("k1"), logs = [], customers = new Map();
  const clock = () => Date.now() / 1000, whole = () => Math.floor(clock());
  const stripe = createStripeStandIn({ clock });
  await setUpStripe({ secretKey: KEY, accountApi: "https://account.example/", fetch: stripe.fetch, say() {} });
  const broken = { store: false, writes: false, mail: false, neon: false };
  const answers = {
    getBilling: () => ({ hasActiveSubscription: false, hasStripeCustomer: customers.has(id) }),
    getCustomer: () => ({ customerId: customers.get(id) ?? null }),
    saveCustomer: ({ customerId }) => customers.set(id, customerId) && {},
    recordSubscription: () => ({ language: "fr" }),
    erase: () => ({}),
  };
  const invoke = async (text) => {
    const { command, ...fields } = JSON.parse(text);
    if (broken.store || (broken.writes && command === "recordSubscription")) throw new Error("the store is down");
    return JSON.stringify({ ok: true, value: answers[command](fields) });
  };
  const stripeFetch = async (url, options) => {
    if (url.startsWith(SITE_URL)) return new Response(TERMS_PAGE);
    if (url.startsWith("https://api.resend.com/")) return new Response('{"id":"m"}', { status: broken.mail ? 500 : 200 });
    return stripe.fetch(url, options);
  };
  const handler = createFrontFromEnv(
    {
      VEGA_NEON_AUTH_URL: AUTH_URL, VEGA_SITE_ORIGINS: SITE, VEGA_PASS_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64url")}`, VEGA_PASS_KEY_CURRENT: "k1", VEGA_ACCOUNT_STORE_FUNCTION: "store",
      VEGA_STRIPE_SECRET_KEY: KEY, VEGA_STRIPE_WEBHOOK_SECRET: SECRET, VEGA_RESEND_API_KEY: "re_x", VEGA_MAIL_FROM: "Agonetic Sport <hello@app.example>", VEGA_SITE_URL: SITE_URL, ...env,
    },
    { invoke, fetchJwks: jwksServer(() => [signer]).fetch, clock: whole, stripeFetch, neon: { deleteUser: async () => ({ ok: !broken.neon, retry: true }) }, log: (line) => logs.push(line) },
  );
  const ask = async (method, path, body) =>
    (await handler(event(method, path, { headers: { "X-Vega-Session": token(signer, { sub: id, email, iat: whole() - 10, exp: whole() + 890 }), "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) }))).statusCode;
  const hook = async ({ body, signature }) => (await handler(event("POST", "/account/stripe", { headers: { "Stripe-Signature": signature }, body }))).statusCode;
  const daily = () => handler({ version: "0", source: "aws.events", "detail-type": "Scheduled Event" });
  const act = async (work, expected) => {
    logs.length = 0;
    if (expected !== undefined) assert.equal(await work(), expected);
    else await work();
    return [...logs];
  };
  /** A purchase as far as Stripe: the event is still to come. */
  const pay = async () => {
    assert.equal(await ask("POST", "/account/checkout", order), 200);
    return stripe.pay([...stripe.kept.sessions.values()].at(-1).id, { email });
  };
  return { stripe, broken, logs, ask, hook, daily, act, pay };
}
const count = (pattern, lines) => lines.filter((line) => pattern.test(asLogged(line))).length;

test("the patterns use only what CloudWatch documents for an expression", () => {
  for (const metric of ["PaymentFailures", "DailyRuns"]) assert.match(patternOf(metric).source.replaceAll("\\/", "/"), /^[A-Za-z0-9:_#=@/;,\-^$?[\]{}|\\*+.]+$/, metric);
});

test("B1, B2, B3, B5, B6, B8: each failed payment, e-mail, write or deletion counts once", async () => {
  const s = await open(), failures = patternOf("PaymentFailures");
  const sub = await s.pay();
  const created = s.stripe.event("customer.subscription.created", sub);

  const counted = {};
  const once = async (name, work, expected) => (counted[name] = count(failures, await s.act(work, expected)));
  await once("forged", () => s.hook({ body: created.body, signature: sign(created.body, Math.floor(Date.now() / 1000), "whsec_other") }), 400);
  s.broken.store = true;
  await once("event, store down", () => s.hook(created), 503);
  s.broken.store = false;
  s.stripe.fail = () => true;
  await once("event, Stripe down", () => s.hook(created), 500);
  await once("payment page, Stripe down", () => s.ask("POST", "/account/checkout", order), 502);
  await once("withdrawal, Stripe down", () => s.ask("POST", "/account/withdrawal"), 502);
  s.stripe.fail = null;
  s.broken.mail = true;
  await once("e-mail not sent", () => s.hook(created), 200);
  s.broken.mail = false;
  s.broken.writes = true;
  await once("daily run, one write lost", () => s.daily());
  s.broken.writes = false;
  for (const price of s.stripe.kept.prices.values()) price.unit_amount += 100;
  await once("payment page, another price at Stripe", () => s.ask("POST", "/account/checkout", { ...order, plan: "pro" }), 502);
  Object.assign(s.stripe.kept.subscriptions.get(sub.id), { status: "canceled" });
  s.broken.neon = true;
  await once("identity left at Neon", () => s.ask("DELETE", "/account"), 502);
  assert.deepEqual(counted, Object.fromEntries(Object.keys(counted).map((name) => [name, 1])));
  assert.equal(Object.keys(counted).length, 9);
});

test("B7: settings that close the payments count at the start; absent ones do not", async () => {
  const failures = patternOf("PaymentFailures");
  assert.equal(count(failures, (await open({ VEGA_STRIPE_WEBHOOK_SECRET: "not-one" })).logs), 1);
  assert.equal(count(failures, (await open({ VEGA_STRIPE_SECRET_KEY: "", VEGA_STRIPE_WEBHOOK_SECRET: "", VEGA_RESEND_API_KEY: "", VEGA_MAIL_FROM: "" })).logs), 0);
});

test("B4, A6: what works, and what is refused for good reason, is not a failure", async () => {
  const s = await open(), failures = patternOf("PaymentFailures");
  const lines = [];
  const quiet = async (work, expected) => lines.push(...(await s.act(work, expected)));
  let sub;
  await quiet(async () => (sub = await s.pay()));
  await quiet(() => s.hook(s.stripe.event("customer.subscription.created", sub)), 200);
  await quiet(() => s.hook(s.stripe.event("invoice.paid", { id: "in_1" })), 200);
  await quiet(() => s.daily());
  s.stripe.plan(sub.id, "vega_pro_month");
  await quiet(() => s.ask("POST", "/account/portal", { plan: "pro", interval: "year" }), 200);
  assert.ok(lines.some((line) => /^\{"stripe":"POST billing_portal/.test(line)), "Stripe refused the change, and the portal opened");
  await quiet(() => s.ask("POST", "/account/checkout", { plan: "plus" }), 400);
  await quiet(() => s.ask("GET", "/account/nothing-here"), 404);
  await quiet(() => s.ask("GET", "/account/stripe"), 404);
  assert.ok(lines.length >= 8);
  assert.deepEqual(lines.filter((line) => failures.test(asLogged(line))), []);
});

test("C1, C5: the daily run's last line, and nothing else, says it finished", async () => {
  const s = await open(), runs = patternOf("DailyRuns");
  const sub = await s.pay();
  assert.equal(count(runs, await s.act(() => s.hook(s.stripe.event("customer.subscription.created", sub)), 200)), 0);
  assert.equal(count(runs, await s.act(() => s.daily())), 1);
  s.stripe.fail = () => true;
  assert.equal(count(runs, await s.act(() => assert.rejects(s.daily()))), 0, "a run Stripe refused did not finish");
  const closed = await open({ VEGA_STRIPE_SECRET_KEY: "", VEGA_STRIPE_WEBHOOK_SECRET: "", VEGA_RESEND_API_KEY: "", VEGA_MAIL_FROM: "" });
  assert.equal(count(runs, await closed.act(() => closed.daily())), 0, "without payments there is no run to wait for");
});
