// The three figures infra/aws/account.yaml draws from the front's log, against the lines the real front writes: one
// purchase, its event, its e-mails, the daily run, a deletion, and each way they fail. Stripe is the stand-in, the store
// a map (no base). Failure modes: docs/audits/2026-12-25/FAILURE_MODES_ACCOUNT_ALARMS.md, B to D.
import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createFrontFromEnv } from "../src/front.mjs";
import { setUpStripe } from "../scripts/stripe-setup.mjs";
import { createStripeStandIn, KEY, SECRET, sign } from "./stripe-stand-in.mjs";
import { AUTH_URL, SITE, event, jwksServer, makeKey, token } from "./support.mjs";

const template = readFileSync(new URL("../../../infra/aws/account.yaml", import.meta.url), "utf8");
/** Figure -> the expression that feeds it, given to CloudWatch between two `%`. */
const patterns = Object.fromEntries([...template.matchAll(/FilterPattern: '%(.+)%'\n\s+MetricTransformations:\n\s+- \{MetricNamespace: Vega\/Account, MetricName: (\w+),/g)].map(([, source, metric]) => [metric, new RegExp(source)]));
const PAYS = "PaymentFailures", UNDONE = "LeftUndone", RUNS = "DailyRuns";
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
  const broken = { store: false, writes: false, mail: false, neon: false, erased: false, refused: null };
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
    if (broken.erased && command === "recordSubscription") return JSON.stringify({ ok: false, code: "ACCOUNT_ERASED" });
    return JSON.stringify({ ok: true, value: answers[command](fields) });
  };
  // A mail being sent answers 409 to whoever asks for the same one, then its own answer (resend.com/docs, idempotency keys).
  const mails = new Map();
  const resend = async (key) => {
    if (broken.mail) return new Response("{}", { status: 500 });
    if (mails.get(key) === "leaving") return new Response('{"name":"concurrent_idempotent_requests"}', { status: 409 });
    if (!mails.has(key)) {
      mails.set(key, "leaving");
      await new Promise((resolve) => setTimeout(resolve, 30));
      mails.set(key, "sent");
    }
    return new Response('{"id":"m"}', { status: 200 });
  };
  const stripeFetch = async (url, options) => {
    if (url.startsWith(SITE_URL)) return new Response(TERMS_PAGE);
    if (url.startsWith("https://api.resend.com/")) return resend(options.headers["idempotency-key"]);
    // What Stripe refuses for good: a payment disputed at the bank cannot be given back (docs.stripe.com/disputes).
    if (options.method === "POST" && broken.refused?.test(url)) return new Response('{"error":{"type":"invalid_request_error","code":"charge_disputed"}}', { status: 400 });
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
    (await handler(event(method, path, { headers: { "X-Vega-Session": token(signer, { sub: id, email, iat: whole() - 10, exp: whole() + 890 }), "Content-Type": "application/json" }, ...(body && { body: typeof body === "string" ? body : JSON.stringify(body) }) }))).statusCode;
  const hook = async ({ body, signature }) => (await handler(event("POST", "/account/stripe", { headers: { "Stripe-Signature": signature }, body }))).statusCode;
  const daily = () => handler({ version: "0", source: "aws.events", "detail-type": "Scheduled Event" });
  const act = async (work, expected) => {
    logs.length = 0;
    if (expected !== undefined) assert.equal(await work(), expected);
    else await work();
    return [...logs];
  };
  /** A purchase as far as Stripe: the event is still to come. */
  const pay = async (asked = order) => {
    assert.equal(await ask("POST", "/account/checkout", asked), 200);
    return stripe.pay([...stripe.kept.sessions.values()].at(-1).id, { email });
  };
  return { stripe, broken, logs, mails, ask, hook, daily, act, pay };
}
const count = (metric, lines) => lines.filter((line) => patterns[metric].test(asLogged(line))).length;

test("the patterns use only what CloudWatch documents for an expression", () => {
  assert.deepEqual(Object.keys(patterns), [PAYS, UNDONE, RUNS]);
  for (const [metric, pattern] of Object.entries(patterns)) assert.match(pattern.source.replaceAll("\\/", "/"), /^[A-Za-z0-9:_#=@/;,\-^$?[\]{}|\\*+.]+$/, metric);
});

test("B1, B2, B3, B5, B7: a failure that Stripe or the person tries again counts once a request", async () => {
  const s = await open(), counted = {};
  const once = async (name, work, expected) => {
    const lines = await s.act(work, expected);
    counted[name] = count(PAYS, lines);
    assert.equal(count(UNDONE, lines), 0, name);
  };
  const sub = await s.pay();
  const created = s.stripe.event("customer.subscription.created", sub);
  await once("forged", () => s.hook({ body: created.body, signature: sign(created.body, Math.floor(Date.now() / 1000), "whsec_other") }), 400);
  s.broken.store = true;
  await once("event, store down", () => s.hook(created), 503);
  await once("payment page, store down", () => s.ask("POST", "/account/checkout", order), 503);
  await once("portal, store down", () => s.ask("POST", "/account/portal"), 503);
  await once("withdrawal, store down", () => s.ask("POST", "/account/withdrawal"), 503);
  s.broken.store = false;
  s.stripe.fail = () => true;
  await once("event, Stripe down", () => s.hook(created), 500);
  await once("payment page, Stripe down", () => s.ask("POST", "/account/checkout", order), 502);
  await once("withdrawal, Stripe down", () => s.ask("POST", "/account/withdrawal"), 502);
  s.stripe.fail = null;
  for (const price of s.stripe.kept.prices.values()) price.unit_amount += 100;
  await once("payment page, another price at Stripe", () => s.ask("POST", "/account/checkout", { ...order, plan: "pro" }), 502);
  Object.assign(s.stripe.kept.subscriptions.get(sub.id), { status: "canceled" });
  s.broken.neon = true;
  await once("identity left at Neon", () => s.ask("DELETE", "/account"), 502);
  assert.deepEqual(counted, Object.fromEntries(Object.keys(counted).map((name) => [name, 1])));
  assert.equal(Object.keys(counted).length, 10);
});

test("C1 to C4: what waits for the next morning, or for somebody, is counted", async () => {
  const waits = async (name, play) => {
    const s = await open(), sub = await s.pay({ ...order, plan: "pro" });
    const lines = await play(s, s.stripe.event("customer.subscription.created", sub));
    assert.equal(count(UNDONE, lines), 1, `${name}: ${lines.join("\n")}`);
  };
  await waits("an e-mail not sent", (s, created) => {
    s.broken.mail = true;
    return s.act(() => s.hook(created), 200);
  });
  await waits("a subscription the daily run cannot write", (s) => {
    s.broken.writes = true;
    return s.act(() => s.daily());
  });
  await waits("a withdrawal whose refund is refused", (s) => {
    s.broken.refused = /\/refunds$/;
    return s.act(() => s.ask("POST", "/account/withdrawal"), 502);
  });
  // Paid by an account deleted meanwhile: its event stops the subscription, and nobody is there to ask again.
  await waits("the refund of a deleted account", (s, created) => {
    Object.assign(s.broken, { erased: true, refused: /\/refunds$/ });
    return s.act(() => s.hook(created));
  });
  // The mail left and Stripe did not note it: it would leave again every day.
  await waits("the note of a mail that left", (s, created) => {
    s.broken.refused = /\/subscriptions\/\w+$/;
    return s.act(() => s.hook(created), 200);
  });
});

test("C5: the events of one purchase come together: one e-mail leaves and nothing is counted", async () => {
  const s = await open(), sub = await s.pay();
  const together = ["customer.subscription.created", "customer.subscription.updated", "customer.subscription.updated"].map((type) => s.stripe.event(type, sub));
  const lines = await s.act(async () => assert.deepEqual(await Promise.all(together.map(s.hook)), [200, 200, 200]));
  assert.deepEqual([...s.mails.values()], ["sent"]);
  assert.equal(count(PAYS, lines) + count(UNDONE, lines), 0, lines.join("\n"));
});

test("B6, B8: settings that close the payments count at the start; absent ones do not", async () => {
  assert.equal(count(PAYS, (await open({ VEGA_STRIPE_WEBHOOK_SECRET: "not-one" })).logs), 1);
  assert.equal(count(PAYS, (await open({ VEGA_STRIPE_SECRET_KEY: "", VEGA_STRIPE_WEBHOOK_SECRET: "", VEGA_RESEND_API_KEY: "", VEGA_MAIL_FROM: "" })).logs), 0);
});

test("B4, A6: what works, and what is refused for good reason, is not a failure", async () => {
  const s = await open();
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
  assert.deepEqual(lines.filter((line) => count(PAYS, [line]) + count(UNDONE, [line])), []);
});

test("A6, A8: nothing a visitor sends makes the front fail, which AWS would count as a 5xx", async () => {
  const s = await open(), nested = (levels) => "[".repeat(levels) + "]".repeat(levels);
  const refused = [
    ["PUT", "/account/preferences", `{"v":1,"a":${nested(5_000)}}`],
    ["PUT", "/account/preferences", `{"v":1,"a":${nested(1_000_000)}}`],
    ["PUT", "/account/preferences", '{"v":1,"a":"\\ud800"}'],
    ["PUT", "/account/preferences", "{"],
    ["POST", "/account/checkout", `{"plan":${nested(100_000)},"interval":"month","locale":"fr","terms":"eu"}`],
    ["POST", "/account/checkout", '{"plan":"__proto__","interval":"constructor","locale":"fr","terms":"toString"}'],
    ["POST", "/account/portal", nested(100_000)],
  ];
  for (const [method, path, body] of refused) assert.equal(await s.ask(method, path, body), 400, `${method} ${path} ${body.slice(0, 40)}`);
});

test("D1, D5: the daily run's last line, and nothing else, says it finished", async () => {
  const s = await open();
  const sub = await s.pay();
  assert.equal(count(RUNS, await s.act(() => s.hook(s.stripe.event("customer.subscription.created", sub)), 200)), 0);
  assert.equal(count(RUNS, await s.act(() => s.daily())), 1);
  s.stripe.fail = () => true;
  assert.equal(count(RUNS, await s.act(() => assert.rejects(s.daily()))), 0, "a run Stripe refused did not finish");
  const closed = await open({ VEGA_STRIPE_SECRET_KEY: "", VEGA_STRIPE_WEBHOOK_SECRET: "", VEGA_RESEND_API_KEY: "", VEGA_MAIL_FROM: "" });
  assert.equal(count(RUNS, await closed.act(() => closed.daily())), 0, "without payments there is no run to wait for");
});
