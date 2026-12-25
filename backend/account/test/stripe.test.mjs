// Payments end to end but for Stripe itself (test/stripe-stand-in.mjs): the real front, store and base. The buyer's
// path, the webhook, the withdrawal, the e-mails. Failure modes: FAILURE_MODES.md, section 14.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createFrontFromEnv } from "../src/front.mjs";
import { CONSENT, LANGUAGES, MAILS } from "../src/billing-texts.mjs";
import { mailsOwed, TERMS, termsLines, UNREAD, writeMail } from "../src/mails.mjs";
import { canWithdraw, isSigned, unusedPart } from "../src/stripe.mjs";
import { createStore, createPool } from "../src/store.mjs";
import { localInvoker } from "../src/store-client.mjs";
import { setUpStripe } from "../scripts/stripe-setup.mjs";
import { createStripeStandIn, KEY, SECRET, sign } from "./stripe-stand-in.mjs";
import { AUTH_URL, SITE, DSN, skipDb as skip, freshBase, makeKey, token, jwksServer, event } from "./support.mjs";

const DAY = 86_400, SITE_URL = "https://app.example";
const order = { plan: "plus", interval: "month", locale: "fr", terms: "eu" };
let db, pool, person = 0;
before(async () => {
  if (skip) return;
  db = await freshBase();
  pool = createPool(DSN, { role: "vega_account" });
});
after(async () => {
  await pool?.end();
  await db?.end();
});

/** The terms' page as the site serves it (dashboard/frontend/src/views/LegalPage.jsx). */
const termsPage = (path) => `<!doctype html><nav>Menu</nav><article class="legal"><header><svg><path d="M0"></path></svg><h1 class="legal-title">Conditions &amp; vente<span>*</span></h1><p class="legal-meta"><time>24 d&#233;cembre</time><a class="legal-sibling" href="/x">Ailleurs<svg></svg></a></p></header><section class="legal-facts"><h2>En bref</h2><ul><li>Fait</li></ul></section><nav>Sommaire</nav>${["Objet", "Prix", "Essai", "Fin", "Droit"]
  .map((title, i) => `<section class="legal-section"><h2><span class="legal-num">${i + 1}</span><span class="legal-heading">${title}</span></h2><div class="legal-prose"><p>Texte<!-- --> ${path} &lt;${i}&gt;</p><ul><li>Un <a href="/y">lien</a></li></ul><table><tr><td>Plus</td><td>6,99&nbsp;€</td></tr></table></div></section>`)
  .join("")}</article><script>secret()</script>`;

/** A site with Stripe connected, one signed-in person, and a clock that can be moved. */
async function open({ key = KEY, env = {}, id = `acc-${++person}`, email = `${id}@example.com`, stripe: shared } = {}) {
  const at = { offset: 0 }, clock = () => Date.now() / 1000 + at.offset, whole = () => Math.floor(clock());
  const stripe = shared ?? createStripeStandIn({ clock }), sent = [], logs = [], signer = makeKey("k1");
  await setUpStripe({ secretKey: key, accountApi: "https://account.example/", fetch: stripe.fetch, say() {} });
  stripe.calls.length = 0;
  const mail = { fail: false, noTerms: false }, neon = { ok: true }, base = { isDown: false }, store = localInvoker(createStore({ pool }).handle);
  const fetch = async (url, options) => {
    if (url.startsWith(SITE_URL)) return mail.noTerms ? new Response("no", { status: 404 }) : new Response(termsPage(new URL(url).pathname));
    if (!url.startsWith("https://api.resend.com/")) return stripe.fetch(url, options);
    if (mail.fail) return new Response("{}", { status: 500 });
    sent.push({ ...JSON.parse(options.body), key: options.headers["idempotency-key"] });
    return new Response('{"id":"m"}', { status: 200 });
  };
  const handler = createFrontFromEnv(
    {
      VEGA_NEON_AUTH_URL: AUTH_URL, VEGA_SITE_ORIGINS: SITE, VEGA_PASS_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64url")}`, VEGA_PASS_KEY_CURRENT: "k1",
      VEGA_ACCOUNT_STORE_FUNCTION: "store", VEGA_STRIPE_SECRET_KEY: key, VEGA_STRIPE_WEBHOOK_SECRET: SECRET, VEGA_RESEND_API_KEY: "re_x", VEGA_MAIL_FROM: "Agonetic Sport <hello@app.example>", VEGA_SITE_URL: SITE_URL, ...env,
    },
    { invoke: async (payload) => (base.isDown ? Promise.reject(new Error("the base is down")) : store(payload)), fetchJwks: jwksServer(() => [signer]).fetch, clock: whole, stripeFetch: fetch, neon: { deleteUser: async () => ({ ok: neon.ok, retry: true }) }, log: (line) => logs.push(line) },
  );
  const ask = async (method, path, body) => {
    const headers = { "X-Vega-Session": token(signer, { sub: id, email, iat: whole() - 10, exp: whole() + 890 }), "Content-Type": "application/json" };
    const out = await handler(event(method, path, { headers, ...(body !== undefined && { body: JSON.stringify(body) }) }));
    return { status: out.statusCode, body: JSON.parse(out.body), code: JSON.parse(out.body).error?.code };
  };
  const hook = async ({ body, signature }, options = {}) => (await handler(event("POST", "/account/stripe", { headers: { "Stripe-Signature": signature }, body, ...options }))).statusCode;
  const session = () => [...stripe.kept.sessions.values()].at(-1);
  const level = async () => (await ask("POST", "/account/session")).body.level;
  /** The same at this clock: the base's own is not moved. */
  const levelNow = async () => (await db.query("SELECT account.level_of($1, to_timestamp($2)) AS level", [id, clock()])).rows[0].level;
  const isErased = async () => (await db.query("SELECT 1 FROM account.erasures WHERE account_id = $1", [id])).rowCount === 1;
  /** Buys: the payment page, the payment, Stripe's event. */
  const buy = async (more = {}) => {
    assert.equal((await ask("POST", "/account/checkout", { ...order, ...more })).status, 200);
    const sub = stripe.pay(session().id, { email });
    assert.equal(await hook(stripe.event("customer.subscription.created", sub)), 200);
    return sub;
  };
  /** Stripe's event after a change made at Stripe to the subscription, given whole. */
  const change = async (sub, values) => hook(stripe.event("customer.subscription.updated", Object.assign(stripe.kept.subscriptions.get(sub.id), values)));
  const price = (key) => [...stripe.kept.prices.values()].find((one) => one.lookup_key === key);
  const daily = () => handler({ version: "0", source: "aws.events", "detail-type": "Scheduled Event" });
  /** A subscription as Stripe holds it, to be changed there with no event sent. */
  const held = (sub) => stripe.kept.subscriptions.get(sub.id);
  const refunds = () => [...stripe.kept.refunds.values()].map(({ amount }) => amount);
  return { id, email, at, whole, stripe, sent, mail, neon, base, logs, handler, ask, hook, session, level, levelNow, isErased, buy, change, price, daily, held, refunds };
}
/** Stripe begins the next period of a subscription, and bills it unless the card is refused. */
function renew(s, sub, { isPaid = true } = {}) {
  const [item] = s.held(sub).items.data, start = item.current_period_end, end = start + (item.price.recurring.interval === "year" ? 365 : 30) * DAY;
  s.at.offset += start - s.whole();
  Object.assign(item, { current_period_start: start, current_period_end: end });
  if (isPaid) s.stripe.bill(sub.id, [{ amount: item.price.unit_amount, period: { start, end } }]);
  else s.held(sub).status = "past_due";
}
/** Plays the same story with each request to Stripe in turn failed, then answered to nobody, up to a run without fault. */
async function eachFault(play) {
  for (const isLost of [false, true]) for (let moment = 1, steps = 1; moment <= steps + 1; moment++) {
    const isOne = () => ++steps === moment;
    await play((stripe) => {
      steps = 0;
      if (!isLost) stripe.fail = isOne;
      else stripe.travel = async (method, path, isDone) => {
        if (isDone && isOne()) throw new Error("the answer is lost");
      };
    }, `request ${moment}${isLost ? ", its answer lost" : ""}`);
  }
}

test("K1: the payment page: the right price, the trial, the terms of the region, the box to tick, back to the site", { skip }, async () => {
  const s = await open();
  const out = await s.ask("POST", "/account/checkout", { ...order, locale: "en", terms: "uk" });
  assert.deepEqual([out.status, out.body], [200, { url: s.session().url, hasTrial: true }]);
  const asked = s.session().asked, price = s.stripe.kept.prices.get(asked.line_items[0].price);
  assert.deepEqual([price.lookup_key, price.unit_amount], ["vega_plus_month", 699]);
  assert.equal(asked.subscription_data.trial_period_days, "7");
  assert.equal(asked.payment_method_collection, "always");
  assert.equal(asked.consent_collection.terms_of_service, "required");
  assert.match(asked.custom_text.terms_of_service_acceptance.message, /I accept the \[Terms of Sale\]\(https:\/\/app\.example\/conditions-generales-de-vente\/royaume-uni\)/);
  assert.equal(asked.success_url, `${SITE_URL}/offres?paiement=ok`);
  const customer = s.stripe.kept.customers.get(asked.customer);
  assert.deepEqual([customer.metadata.vega_account, customer.email], [s.id, s.email], "the receipts go to the address of the account");
  await s.ask("POST", "/account/checkout", { ...order, plan: "pro", interval: "year" });
  assert.equal(s.session().asked.subscription_data.trial_period_days, undefined);
  assert.equal(s.stripe.kept.prices.get(s.session().asked.line_items[0].price).unit_amount, 19900);
  assert.equal(s.stripe.kept.customers.size, 1);
});

test("K2: paid, the plan opens by the webhook alone; ended, it closes; the order of the events does not matter", { skip }, async () => {
  const s = await open();
  assert.equal(await s.level(), 1);
  const sub = await s.buy();
  assert.equal(await s.level(), 2);
  const early = s.stripe.event("customer.subscription.created", structuredClone(sub));
  Object.assign(s.stripe.kept.subscriptions.get(sub.id), { status: "canceled" });
  assert.equal(await s.hook(s.stripe.event("customer.subscription.deleted", sub)), 200);
  assert.equal(await s.level(), 1);
  assert.equal(await s.hook(early), 200);
  assert.equal(await s.level(), 1);
});

test("K3: only Stripe opens a plan: forged, old, altered or unsigned events change nothing", { skip }, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() }); // a stopped clock: 301 s ahead is 300 one second later, and then good
  const s = await open();
  await s.ask("POST", "/account/checkout", order);
  const sub = s.stripe.pay(s.session().id), good = s.stripe.event("customer.subscription.created", sub);
  const at = s.whole();
  for (const [body, signature] of [
    [good.body, undefined], [good.body, ""], [good.body, "t=,v1="], [good.body, sign(good.body, at, "whsec_other")],
    [good.body.replace(sub.id, "sub_other"), good.signature], [good.body, sign(good.body, at - 301)], [good.body, sign(good.body, at + 301)],
    [good.body, good.signature.replace("v1=", "v0=")],
  ]) assert.equal(await s.hook({ body, signature }), 400);
  assert.equal(await s.level(), 1);
  assert.equal(isSigned(Buffer.from(good.body), `${good.signature},v1=${"0".repeat(64)}`, SECRET, at), true, "a secret being rotated signs twice");
  assert.equal(await s.hook(good, { base64: true }), 200);
  assert.equal(await s.level(), 2);
});

test("K4: a plan is changed in the portal, never bought twice, even when the base missed the first payment", { skip }, async () => {
  const s = await open();
  await s.ask("POST", "/account/checkout", order);
  const first = s.session();
  await s.ask("POST", "/account/checkout", order);
  assert.equal(first.status, "expired", "two tabs are one payment");
  s.stripe.pay(s.session().id); // its event never arrives
  assert.equal(await s.level(), 1);
  assert.deepEqual([(await s.ask("POST", "/account/checkout", order)).code, await s.level()], ["ALREADY_SUBSCRIBED", 2]);
  assert.match((await s.ask("POST", "/account/portal")).body.url, /^https:\/\/billing\.stripe\.com\//);
  assert.ok(s.stripe.calls.at(-1).params.configuration, "with our own portal, whose rules are known");
});

test("K17: two orders sent at the same instant are one payment page", { skip }, async () => {
  const s = await open();
  const pages = await Promise.all([1, 2, 3].map(() => s.ask("POST", "/account/checkout", order)));
  const left = [...s.stripe.kept.sessions.values()].filter(({ status }) => status === "open");
  assert.deepEqual([s.stripe.kept.sessions.size, left.length], [3, 1]);
  assert.ok(pages.some(({ body }) => body.url === left[0].url));
});

test("K4: a page paid while another is asked for, whatever the moment, is one subscription", { skip }, async () => {
  for (let moment = 1, steps = 1; moment <= steps; moment++) {
    const s = await open();
    await s.ask("POST", "/account/checkout", order);
    const first = s.session();
    steps = 0;
    s.stripe.travel = () => void (++steps === moment && first.status === "open" && s.stripe.pay(first.id));
    await s.ask("POST", "/account/checkout", order);
    s.stripe.travel = null;
    for (const page of s.stripe.kept.sessions.values()) if (page.status === "open") s.stripe.pay(page.id);
    assert.equal(s.stripe.kept.subscriptions.size, 1, `step ${moment}`);
  }
});

test("K5: one trial per person, whatever the plan, and under another account of the same address", { skip }, async () => {
  const s = await open();
  const sub = await s.buy();
  Object.assign(s.stripe.kept.subscriptions.get(sub.id), { status: "canceled" });
  await s.hook(s.stripe.event("customer.subscription.deleted", sub));
  assert.equal((await s.ask("POST", "/account/checkout", order)).body.hasTrial, false);
  assert.equal(s.session().asked.subscription_data.trial_period_days, undefined);
  const again = await open({ email: s.email.toUpperCase(), stripe: s.stripe }), other = await open({ stripe: s.stripe });
  assert.equal((await again.ask("POST", "/account/checkout", order)).body.hasTrial, false);
  assert.equal((await other.ask("POST", "/account/checkout", order)).body.hasTrial, true);
});

test("K5: a look that fails, at the address or at the other pages once ours is made, does not cost the purchase", { skip }, async () => {
  const s = await open();
  s.stripe.fail = (method, path) => method === "GET" && (path === "customers" || (path === "checkout/sessions" && s.session()));
  const { status, body } = await s.ask("POST", "/account/checkout", order);
  assert.deepEqual([status, body.hasTrial], [200, true]);
});

test("K6: Stripe charging another amount than the site's sells nothing", { skip }, async () => {
  const s = await open();
  for (const price of s.stripe.kept.prices.values()) if (price.lookup_key === "vega_plus_month") price.unit_amount = 799;
  assert.deepEqual([(await s.ask("POST", "/account/checkout", order)).code, s.stripe.kept.sessions.size], ["PAYMENTS_FAILED", 0]);
  assert.match(s.logs.join("\n"), /price_mismatch/);
});

test("K7: up in the portal opens Pro at once; cancelled, the plan stays until its last paid day", { skip }, async () => {
  const s = await open();
  const sub = await s.buy(), held = s.stripe.kept.subscriptions.get(sub.id);
  held.items.data[0].price = [...s.stripe.kept.prices.values()].find((price) => price.lookup_key === "vega_pro_month");
  await s.hook(s.stripe.event("customer.subscription.updated", held));
  assert.equal(await s.level(), 3);
  Object.assign(held, { cancel_at: held.items.data[0].current_period_end, canceled_at: s.whole() });
  await s.hook(s.stripe.event("customer.subscription.updated", held));
  const { body } = await s.ask("GET", "/account/billing");
  assert.deepEqual([body.level, body.subscription.cancelAtPeriodEnd], [3, true]);
});

test("K8: Stripe or the base down: the event is asked again, the buyer told to try again, and nothing secret is said", { skip }, async () => {
  const s = await open();
  s.stripe.fail = () => true;
  const out = await s.ask("POST", "/account/checkout", order);
  assert.deepEqual([out.status, out.code], [502, "PAYMENTS_FAILED"]);
  assert.equal(await s.hook(s.stripe.event("customer.subscription.updated", { id: "sub_1" })), 500);
  assert.doesNotMatch(JSON.stringify(out.body) + s.logs.join("\n"), /teststandin|failed for/);
  const down = await open({ id: s.id });
  const broken = createFrontFromEnv({}, {});
  assert.equal((await broken(event("POST", "/account/stripe", { body: "{}" }))).statusCode, 503);
  assert.equal(await down.hook(down.stripe.event("customer.subscription.updated", { id: "sub_gone" })), 200, "one Stripe no longer knows is not asked for ever");
});

test("K9: what else the Stripe account sells is not ours; a plan nobody knows is an error, not a free pass", { skip }, async () => {
  const s = await open();
  const sub = await s.buy(), held = s.stripe.kept.subscriptions.get(sub.id);
  held.items.data[0].price = { ...held.items.data[0].price, metadata: {} };
  assert.equal(await s.hook(s.stripe.event("customer.subscription.updated", held)), 500);
  s.stripe.kept.customers.get(sub.customer).metadata = {};
  assert.equal(await s.hook(s.stripe.event("customer.subscription.updated", held)), 200);
  assert.equal(await s.hook(s.stripe.event("invoice.paid", { id: "in_1" })), 200);
});

test("K10: from the test mode to the live one: the customer is made again, what the test bought is gone, and it lasted a day", { skip }, async () => {
  const trial = await open({ key: "sk_test_teststandin" });
  await trial.buy({ interval: "year", plan: "pro" });
  assert.equal(await trial.level(), 3);
  const { body } = await trial.ask("GET", "/account/billing");
  assert.ok(Date.parse(body.subscription.currentPeriodEnd) / 1000 <= trial.whole() + DAY + 1);
  const live = await open({ id: trial.id });
  // The live mode knows neither the customer nor the subscription, which is still running in the base: it ends within the day.
  assert.equal((await live.ask("POST", "/account/checkout", order)).code, "ALREADY_SUBSCRIBED");
  await db.query("UPDATE account.subscriptions SET current_period_end = now() - interval '1 second', access_until = NULL WHERE account_id = $1", [trial.id]);
  await live.buy();
  assert.equal(await live.level(), 2);
  assert.equal((await db.query("SELECT count(*)::int AS n FROM account.subscriptions WHERE account_id = $1", [trial.id])).rows[0].n, 1);
});

test("K10: what a test card buys lasts a day from the purchase, however often it is read again", { skip }, async () => {
  const s = await open({ key: "sk_test_teststandin" });
  await s.buy({ interval: "year", plan: "pro" });
  const levels = [await s.levelNow()];
  for (const day of [1, 2, 30]) {
    s.at.offset = day * DAY + 60;
    await s.daily();
    await s.ask("POST", "/account/billing");
    levels.push(await s.levelNow());
  }
  assert.deepEqual(levels, [3, 1, 1, 1]);
});

test("K11: an account is deleted once nothing is paid any more, whatever the base knows", { skip }, async () => {
  const s = await open();
  await s.ask("POST", "/account/checkout", order);
  const sub = s.stripe.pay(s.session().id); // its event never arrives: the base knows of no subscription
  assert.deepEqual([(await s.ask("DELETE", "/account")).code, await s.level()], ["SUBSCRIPTION_ACTIVE", 2]);
  await s.change(sub, { cancel_at_period_end: true, canceled_at: s.whole() });
  s.stripe.fail = () => true;
  assert.equal((await s.ask("DELETE", "/account")).code, "PAYMENTS_FAILED", "Stripe silent: nothing is erased on a guess");
  s.stripe.fail = null;
  s.neon.ok = false;
  assert.equal((await s.ask("DELETE", "/account")).code, "IDENTITY_DELETE_FAILED");
  s.neon.ok = true;
  assert.deepEqual((await s.ask("DELETE", "/account")).body, { erased: true, identityDeleted: true }, "the second try goes on from the first");
  assert.equal(await s.change(sub, {}), 200);
  assert.doesNotMatch(s.logs.join("\n"), /still paid/);
});

test("K11: an account deleted with a payment page open: the page is closed; what is paid all the same is given back", { skip }, async () => {
  const s = await open();
  await s.ask("POST", "/account/checkout", { ...order, plan: "pro" });
  const page = s.session();
  assert.equal((await s.ask("DELETE", "/account")).status, 200);
  assert.equal(page.status, "expired");
  page.status = "open";
  const sub = s.stripe.pay(page.id);
  assert.equal(await s.hook(s.stripe.event("customer.subscription.created", sub)), 200);
  assert.equal(s.stripe.kept.subscriptions.get(sub.id).status, "canceled");
  assert.deepEqual([...s.stripe.kept.refunds.values()].map(({ amount }) => amount), [1999]);
  assert.match(s.logs.join("\n"), /a deleted account still paid: stopped/);
  assert.equal(s.sent.length, 0);
});

test("K11: a page paid while the account is deleted, whatever the moment: nothing is erased, or nothing was sold", { skip }, async () => {
  for (let moment = 1, steps = 1; moment <= steps; moment++) {
    const s = await open();
    await s.ask("POST", "/account/checkout", { ...order, plan: "pro" });
    const page = s.session();
    steps = 0;
    s.stripe.travel = () => void (++steps === moment && page.status === "open" && s.stripe.pay(page.id));
    const { status } = await s.ask("DELETE", "/account"), isSold = page.status === "complete";
    assert.deepEqual([status === 200, await s.isErased()], [!isSold, !isSold], `step ${moment}`);
  }
});

test("K11: cancelled or over at Stripe, and the event is late: the account is deleted at once", { skip }, async () => {
  for (const values of [{ status: "canceled" }, { cancel_at_period_end: true }]) {
    const s = await open(), sub = await s.buy({ plan: "pro" });
    Object.assign(s.held(sub), values);
    assert.equal((await s.ask("DELETE", "/account")).status, 200);
  }
  // What the base cannot write (a plan nobody knows), or a customer made in the other mode, does not hold the account.
  const other = await open(), sold = await other.buy({ plan: "pro" }), test = await open({ key: "sk_test_teststandin" });
  await other.change(sold, { status: "canceled" });
  other.held(sold).items.data[0].price = { ...sold.items.data[0].price, metadata: {} };
  assert.equal((await other.ask("DELETE", "/account")).status, 200);
  await test.ask("POST", "/account/checkout", order);
  assert.equal((await (await open({ id: test.id })).ask("DELETE", "/account")).status, 200);
});

test("K11: a subscription that waits for a payment is stopped by the deletion, cancelled or not, a change planned or not", { skip }, async () => {
  for (const [values, planned] of [[{}], [{}, "vega_plus_month"], [{ cancel_at_period_end: true }], [{ status: "unpaid" }, "vega_plus_month"], [{ status: "paused" }]]) {
    const s = await open(), sub = await s.buy({ plan: "pro" });
    if (planned) s.stripe.plan(sub.id, planned);
    renew(s, sub, { isPaid: false });
    await s.change(sub, values);
    assert.deepEqual([(await s.ask("DELETE", "/account")).status, s.held(sub).status, s.refunds()], [200, "canceled", []], JSON.stringify([values, planned]));
  }
});

test("K11: whichever request of a deletion fails, or loses its answer, nothing is erased before all is stopped, and the next try ends it", { skip }, async () => {
  await eachFault(async (begin, name) => {
    const s = await open(), sub = await s.buy({ plan: "pro" }), page = s.session();
    s.stripe.plan(sub.id, "vega_plus_month");
    await s.change(sub, { status: "past_due" });
    page.status = "open";
    const isOver = () => s.held(sub).status === "canceled" && page.status === "expired";
    begin(s.stripe);
    const { status, code } = await s.ask("DELETE", "/account");
    s.stripe.fail = s.stripe.travel = null;
    assert.deepEqual([status, code, await s.isErased()], status === 200 ? [200, undefined, isOver()] : [502, "PAYMENTS_FAILED", false], name);
    assert.deepEqual([(await s.ask("DELETE", "/account")).status, isOver()], [200, true], `${name}, then again`);
  });
});

test("K11: a subscription that goes on after the deletion is stopped; a period just begun is given back, an older one is not", { skip }, async () => {
  for (const [isRenewed, expected] of [[true, [19900]], [false, []]]) {
    const s = await open(), sub = await s.buy({ plan: "pro", interval: "year" });
    s.at.offset = 100 * DAY;
    await s.change(sub, { cancel_at_period_end: true, canceled_at: s.whole() });
    assert.equal((await s.ask("DELETE", "/account")).status, 200);
    if (isRenewed) renew(s, sub);
    assert.equal(await s.change(sub, { cancel_at_period_end: false, canceled_at: null }), 200);
    assert.deepEqual([s.held(sub).status, s.refunds()], ["canceled", expected]);
  }
});

test("K12: half a configuration closes the payments alone", async () => {
  const logs = [];
  const handler = createFrontFromEnv(
    { VEGA_NEON_AUTH_URL: AUTH_URL, VEGA_SITE_ORIGINS: SITE, VEGA_PASS_KEYS: `k1:${Buffer.alloc(32, 7).toString("base64url")}`, VEGA_PASS_KEY_CURRENT: "k1", VEGA_ACCOUNT_STORE_FUNCTION: "store", VEGA_STRIPE_SECRET_KEY: KEY },
    { invoke: async () => "{}", log: (line) => logs.push(line) },
  );
  const out = await handler(event("POST", "/account/stripe", { body: "{}" }));
  assert.deepEqual([out.statusCode, JSON.parse(out.body).error.code], [503, "PAYMENTS_UNAVAILABLE"]);
  assert.match(logs.join("\n"), /missing VEGA_STRIPE_WEBHOOK_SECRET, VEGA_RESEND_API_KEY, VEGA_MAIL_FROM/);
  assert.equal((await handler(event("POST", "/account/session"))).statusCode, 401);
});

test("K14: a renewal whose news is late keeps the plan open two days; a plan that ends does not", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" }), { rows } = await db.query("SELECT access_until - current_period_end = interval '2 days' AS is_late_allowed FROM account.subscriptions WHERE account_id = $1", [s.id]);
  assert.equal(rows[0].is_late_allowed, true);
  const move = (days) => db.query("UPDATE account.subscriptions SET current_period_end = current_period_end - $2 * interval '1 day', access_until = access_until - $2 * interval '1 day' WHERE account_id = $1", [s.id, days]);
  await move(31);
  assert.equal(await s.level(), 3);
  assert.equal((await s.ask("GET", "/account/billing")).body.hasActiveSubscription, true);
  await move(2);
  assert.equal(await s.level(), 1);
  // Asked again, Stripe says it was renewed.
  assert.equal((await s.ask("POST", "/account/billing")).body.level, 3);
  await s.change(sub, { cancel_at_period_end: true, canceled_at: s.whole() });
  await move(31);
  assert.equal(await s.level(), 1);
});

test("K15: the snapshot says what is paid, how often, and the change to come; read again at Stripe, and as it was if Stripe is silent", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro", interval: "year" });
  const said = async (method = "GET") => {
    const { level, subscription: { amount, interval, next } } = (await s.ask(method, "/account/billing")).body;
    return { level, amount, interval, next };
  };
  assert.deepEqual(await said(), { level: 3, amount: 19900, interval: "year", next: null });
  s.stripe.plan(sub.id, "vega_plus_month");
  const planned = { level: 3, amount: 19900, interval: "year", next: { level: 2, amount: 699, interval: "month" } };
  assert.deepEqual([(await said()).next, await said("POST")], [null, planned]);
  assert.deepEqual((await s.ask("GET", "/account/export")).body.stripe.subscriptions[0].next, planned.next);
  // The subscription answers and its schedule does not: what is read is written, the change to come stays the last one known.
  s.stripe.fail = (_, path) => path.startsWith("subscription_schedules");
  assert.equal(await s.change(sub, { status: "past_due" }), 200);
  assert.deepEqual(await said("POST"), planned);
  assert.equal((await s.ask("GET", "/account/export")).body.stripe.subscriptions[0].status, "past_due");
  s.stripe.fail = () => true;
  assert.deepEqual(await said("POST"), planned);
  s.stripe.fail = null;
  await s.change(sub, { schedule: null });
  assert.equal((await said()).next, null, "given up: Stripe says there is none");
});

test("K16: the portal opens on the change asked for, or on its first page when Stripe does not take it", { skip }, async () => {
  const s = await open();
  const sub = await s.buy(), portal = async (body) => {
    const { body: { url } } = await s.ask("POST", "/account/portal", body);
    return [url.endsWith("/confirm"), s.stripe.calls.at(-1).params];
  };
  const [isDirect, asked] = await portal({ plan: "pro", interval: "year" });
  assert.equal(isDirect, true);
  assert.deepEqual(asked.flow_data.subscription_update_confirm, { subscription: sub.id, items: [{ id: sub.items.data[0].id, price: s.price("vega_pro_year").id, quantity: "1" }] });
  assert.deepEqual([asked.return_url, asked.flow_data.after_completion.redirect.return_url], Array(2).fill(`${SITE_URL}/compte#abonnement`));
  assert.deepEqual([(await portal())[0], (await portal({ plan: "plus", interval: "month" }))[0]], [false, false], "nothing asked, or the plan already held");
  s.stripe.plan(sub.id, "vega_pro_month");
  assert.equal((await portal({ plan: "pro", interval: "year" }))[0], false);
  assert.equal((await s.ask("POST", "/account/portal", { plan: "founder", interval: "year" })).code, "INVALID_REQUEST");
});

test("K18: stopped before its term and the event lost: the daily run closes the plan, and sends the mail that failed", { skip }, async () => {
  const s = await open(), sub = await s.buy({ plan: "pro", interval: "year" });
  s.sent.length = 0;
  s.at.offset = 3 * DAY;
  Object.assign(s.held(sub), { status: "canceled", canceled_at: s.whole(), ended_at: s.whole(), cancellation_details: { reason: "payment_failed" } });
  assert.equal(await s.levelNow(), 3);
  assert.deepEqual([await s.daily(), await s.levelNow(), s.sent.map(({ subject }) => subject)], [{ read: 1, sent: 1 }, 1, ["Fin de votre abonnement Agonetic Sport Pro"]]);
  assert.equal((await s.daily()).sent, 0);
  s.at.offset = 366 * DAY;
  assert.equal((await s.daily()).read, 0, "its period over, it is not read any more");
});

test("K19: the customer is deleted in Stripe's Dashboard: the plan closes, told by the event or by the daily run; the person buys again, or leaves", { skip }, async () => {
  for (const isTold of [true, false]) {
    const s = await open(), sub = await s.buy({ plan: "pro", interval: "year" });
    s.stripe.deleteCustomer(sub.customer);
    if (isTold) await s.hook(s.stripe.event("customer.subscription.deleted", s.held(sub)));
    else await s.daily();
    assert.equal(await s.level(), 1);
    assert.equal((await s.ask("POST", "/account/checkout", order)).status, 200);
    assert.equal((await s.ask("DELETE", "/account")).status, 200);
  }
});

test("R1: a withdrawal during the trial stops the plan at once and costs nothing", { skip }, async () => {
  const s = await open();
  const { email } = s;
  assert.deepEqual((await s.ask("POST", "/account/withdrawal")).body, { outcome: "none", email });
  await s.buy();
  const done = { outcome: "done", refunded: 0, paid: 0, currency: "eur", email };
  assert.deepEqual((await s.ask("POST", "/account/withdrawal")).body, done);
  assert.equal(await s.level(), 1);
  assert.deepEqual((await s.ask("POST", "/account/withdrawal")).body, { ...done, again: true }, "a second click reads the same");
});

test("R2: a paid plan is refunded for the days not used, once, even when the first try stopped halfway", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" });
  s.at.offset = 10 * DAY;
  s.stripe.fail = (method) => method === "DELETE";
  assert.equal((await s.ask("POST", "/account/withdrawal")).code, "PAYMENTS_FAILED");
  s.stripe.fail = null;
  s.at.offset = 11 * DAY;
  const { body } = await s.ask("POST", "/account/withdrawal");
  assert.deepEqual(body, { outcome: "done", refunded: 1333, paid: 1999, currency: "eur", email: s.email }); // 20 of 30 days of 19.99 EUR
  assert.deepEqual([...s.stripe.kept.refunds.values()].map(({ amount }) => amount), [1333]);
  assert.equal(s.stripe.kept.subscriptions.get(sub.id).status, "canceled");
  assert.match(s.stripe.kept.subscriptions.get(sub.id).cancellation_details.comment, /^withdrawal 20\d\d-/);
});

test("R3: after the 14 days nothing is refunded and the plan goes on; three days of margin for weekends", { skip }, async () => {
  const s = await open();
  await s.buy({ plan: "pro" });
  s.at.offset = 18 * DAY;
  assert.deepEqual((await s.ask("POST", "/account/withdrawal")).body, { outcome: "late", email: s.email });
  assert.deepEqual([await s.level(), s.stripe.kept.refunds.size], [3, 0]);
  s.at.offset = 16 * DAY;
  assert.equal((await s.ask("POST", "/account/withdrawal")).body.outcome, "done");
});

test("R7: two plans bought by accident are both withdrawn from at once", { skip }, async () => {
  const s = await open();
  const first = await s.buy({ plan: "pro" });
  const second = Object.assign(structuredClone(s.stripe.kept.subscriptions.get(first.id)), { id: "sub_twin" });
  s.stripe.kept.subscriptions.set(second.id, second);
  s.stripe.bill(second.id, [{ amount: 1999, period: { start: s.whole(), end: s.whole() + 30 * DAY } }]);
  const { body } = await s.ask("POST", "/account/withdrawal");
  assert.deepEqual([body.outcome, body.refunded, body.paid], ["done", 3998, 3998]);
  assert.deepEqual([...s.stripe.kept.subscriptions.values()].map(({ status }) => status), ["canceled", "canceled"]);
  assert.equal(await s.level(), 1);
});

test("R4: the unused part counts a change of plan line by line", () => {
  const period = { start: 0, end: 30 * DAY };
  assert.equal(unusedPart({ amount_paid: 699, lines: { data: [{ amount: 699, period }] } }, 15 * DAY), 349.5);
  // From Plus to Pro on day 10: the credit of Plus and the price of Pro, both for the 20 days left.
  const change = { amount_paid: 867, lines: { data: [{ amount: -466, period: { start: 10 * DAY, end: 30 * DAY } }, { amount: 1333, period: { start: 10 * DAY, end: 30 * DAY } }] } };
  assert.equal(unusedPart(change, 10 * DAY), 867);
  assert.equal(unusedPart(change, 20 * DAY), 433.5);
  assert.equal(unusedPart(change, 31 * DAY), 0);
});

test("R5: after a change of plan, planned or made, the unused days are given back once, less what was given by hand", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" }), [{ period }] = [...s.stripe.kept.invoices.values()][0].lines.data;
  // Ten days in, down to Plus at once (by hand at Stripe): a credit, on an invoice of nothing.
  s.at.offset = 10 * DAY;
  const rest = { start: s.whole(), end: period.end };
  s.stripe.bill(sub.id, [{ amount: -1333, period: rest }, { amount: 466, period: rest }]);
  Object.assign([...s.stripe.kept.invoices.values()].at(-1), { amount_paid: 0, payments: { data: [] } });
  const [{ payments }] = s.stripe.kept.invoices.values(), [{ payment: { payment_intent } }] = payments.data;
  s.stripe.kept.refunds.set("re_hand", { id: "re_hand", status: "succeeded", payment_intent, amount: 100, metadata: {} });
  s.stripe.kept.refunds.set("re_failed", { id: "re_failed", status: "failed", payment_intent, amount: 500, metadata: {} });
  s.stripe.plan(sub.id, "vega_plus_month");
  const { body } = await s.ask("POST", "/account/withdrawal");
  // 20 days of Pro, 1333, less the credit and the charge of the change: 466 is what these days cost in Plus.
  assert.deepEqual(body, { outcome: "done", refunded: 466, paid: 1999, currency: "eur", email: s.email });
  assert.equal([...s.stripe.kept.refunds.values()].at(-1).amount, 366);
  assert.equal(s.stripe.kept.subscriptions.get(sub.id).status, "canceled");
});

test("R6: in the United Kingdom, from 2027, the 14 days run again after a trial and at each yearly renewal", () => {
  const at = Date.UTC(2027, 1, 1) / 1000;
  const sub = (terms, interval, more) => ({ start_date: at, trial_end: null, metadata: { vega_terms: terms }, items: { data: [{ price: { recurring: { interval } }, current_period_start: at + 365 * DAY }] }, ...more });
  const ask = (days, ...args) => canWithdraw(sub(...args), at + days * DAY);
  assert.deepEqual([ask(16, "eu", "year"), ask(18, "eu", "year"), ask(370, "eu", "year"), ask(370, "uk", "year"), ask(383, "uk", "year"), ask(370, "uk", "month")], [true, false, false, true, false, false]);
  const trial = { trial_end: at + 7 * DAY };
  assert.deepEqual([ask(20, "eu", "month", trial), ask(20, "uk", "month", trial), ask(25, "uk", "month", trial)], [false, true, false]);
  assert.equal(canWithdraw(sub("uk", "month", { start_date: at - 60 * DAY, trial_end: at - 53 * DAY }), at - 40 * DAY), false, "not before the law");
});

test("R7: two subscriptions that run side by side are both left, and one too old is not said to be stopped", { skip }, async () => {
  for (const [isOld, outcome, statuses] of [[false, "done", ["canceled", "canceled"]], [true, "late", ["active", "canceled"]]]) {
    const s = await open(), first = await s.buy({ plan: "pro" }), page = s.session();
    page.status = "open";
    const second = s.stripe.pay(page.id);
    if (isOld) s.held(first).start_date -= 40 * DAY;
    const { body } = await s.ask("POST", "/account/withdrawal"), sum = isOld ? 1999 : 3998;
    assert.deepEqual([body.outcome, body.refunded, body.paid, [first, second].map((sub) => s.held(sub).status)], [outcome, sum, sum, statuses]);
    assert.deepEqual([s.refunds(), await s.level()], [isOld ? [1999] : [1999, 1999], isOld ? 3 : 1]);
  }
});

test("R8: given back and stopped, then the base or Stripe fails, or an answer is lost on the way: it is said to be done", { skip }, async () => {
  for (const cut of ["base", "stripe", "answer", "release"]) {
    const s = await open(), sub = await s.buy({ plan: "pro" });
    s.stripe.plan(sub.id, "vega_plus_month");
    s.stripe.travel = async (method, path, isDone) => {
      if (!isDone || !(cut === "release" ? path.endsWith("/release") : method === "DELETE")) return;
      if (cut === "base") s.base.isDown = true;
      else if (cut === "stripe") s.stripe.fail = () => true;
      else throw new Error("the answer is lost");
    };
    const { body } = await s.ask("POST", "/account/withdrawal");
    assert.deepEqual([body.outcome, body.refunded, s.refunds(), s.held(sub).status], ["done", 1999, [1999], "canceled"], cut);
  }
});

test("R8: whichever request of a withdrawal fails, or loses its answer: « done » once all is stopped and given back, by the next try at the latest", { skip }, async () => {
  await eachFault(async (begin, name) => {
    const s = await open(), subs = [await s.buy({ plan: "pro" })], page = s.session();
    page.status = "open";
    subs.push(s.stripe.pay(page.id));
    s.stripe.plan(subs[0].id, "vega_plus_month");
    s.at.offset = 10 * DAY;
    const state = () => [s.refunds(), subs.map((sub) => s.held(sub).status)], over = [[1333, 1333], ["canceled", "canceled"]];
    begin(s.stripe);
    const { code, body } = await s.ask("POST", "/account/withdrawal");
    s.stripe.fail = s.stripe.travel = null;
    if (body.outcome === "done") assert.deepEqual(state(), over, name);
    else assert.equal(code, "PAYMENTS_FAILED", name);
    assert.equal((await s.ask("POST", "/account/withdrawal")).body.outcome, "done", `${name}, then again`);
    assert.deepEqual(state(), over, `${name}, then again`);
  });
});

test("R9: a refund that Stripe refuses (a payment disputed at the bank) stops the subscription all the same, and is left to a person each time", { skip }, async () => {
  const s = await open(), older = await s.buy({ plan: "pro" }), page = s.session();
  page.status = "open";
  s.held(older).start_date -= 1;
  // Of the last one, paid in two times, the second payment is disputed.
  const sub = s.stripe.pay(page.id), [{ current_period_start: start, current_period_end: end }] = sub.items.data;
  s.stripe.bill(sub.id, [{ amount: 500, period: { start, end } }]);
  const [{ payment: disputed }] = [...s.stripe.kept.invoices.values()].at(-1).payments.data;
  s.stripe.refuse = (method, path, { payment_intent }) => method === "POST" && path === "refunds" && payment_intent === disputed.payment_intent && 400;
  assert.equal((await s.ask("POST", "/account/withdrawal")).code, "PAYMENTS_FAILED");
  assert.deepEqual([[sub, older].map((one) => s.held(one).status), s.refunds(), await s.level()], [["canceled", "canceled"], [1999], 1], "the other one is given back");
  assert.match(s.held(sub).cancellation_details.comment, /^refund refused, withdrawal 20/);
  assert.equal((await s.ask("POST", "/account/withdrawal")).body.outcome, "none", "sent again, it is not said to be done");
});

test("R9: an answer that only asks for another try is no refusal: nothing stops, and the refund is asked again", { skip }, async () => {
  for (const status of [409, 424, 429]) {
    const s = await open(), sub = await s.buy({ plan: "pro" });
    s.stripe.refuse = (method, path) => method === "POST" && path === "refunds" && status;
    assert.equal((await s.ask("POST", "/account/withdrawal")).code, "PAYMENTS_FAILED");
    assert.equal(s.held(sub).status, "active");
    s.stripe.refuse = null;
    assert.deepEqual([(await s.ask("POST", "/account/withdrawal")).body.refunded, s.held(sub).status], [1999, "canceled"]);
  }
});

test("R9: the same on a deleted account: stopped at the first event, with an alert that says so", { skip }, async () => {
  const s = await open();
  await s.ask("POST", "/account/checkout", { ...order, plan: "pro" });
  const page = s.session();
  await s.ask("DELETE", "/account");
  page.status = "open";
  const sub = s.stripe.pay(page.id);
  s.stripe.refuse = (method, path) => method === "POST" && path === "refunds" && 400;
  assert.equal(await s.hook(s.stripe.event("customer.subscription.created", sub)), 200);
  assert.equal(s.held(sub).status, "canceled");
  assert.match(s.logs.join("\n"), /a deleted account still paid: stopped.+"refund":"refused"/);
});

test("M1: each mail once: the confirmation, the end of the trial, the cancellation", { skip }, async () => {
  const s = await open();
  const sub = await s.buy(), held = s.stripe.kept.subscriptions.get(sub.id);
  await s.hook(s.stripe.event("customer.subscription.updated", held));
  const [mail] = s.sent;
  assert.deepEqual([s.sent.length, mail.to, mail.from], [1, [s.email], "Agonetic Sport <hello@app.example>"]);
  assert.equal(mail.subject, "Votre abonnement Agonetic Sport Plus");
  assert.match(mail.text, /6,99\s€ par mois/);
  for (const url of ["/compte", "/conditions-generales-de-vente", "/retractation"]) assert.ok(mail.text.includes(SITE_URL + url), url);
  s.at.offset = 3 * DAY + 60;
  assert.equal((await s.daily()).sent, 1);
  assert.match(s.sent[1].subject, /^Votre essai Agonetic Sport Plus se termine le /);
  assert.equal((await s.daily()).sent, 0);
  Object.assign(held, { cancel_at_period_end: true, canceled_at: s.whole() });
  await s.hook(s.stripe.event("customer.subscription.updated", held));
  assert.match(s.sent[2].subject, /^Résiliation/);
});

test("M2: a mail that fails does not stop the plan from opening, and the daily run sends it", { skip }, async () => {
  const s = await open();
  s.mail.fail = true;
  await s.buy();
  assert.deepEqual([await s.level(), s.sent.length], [2, 0]);
  s.mail.fail = false;
  s.base.isDown = true;
  assert.deepEqual(await s.daily(), { read: 1, sent: 1 }, "the base down or not");
});

test("M5: the confirmation carries the terms accepted, word for word; no other mail does", { skip }, async () => {
  const s = await open();
  await s.buy({ terms: "us", locale: "en" });
  const [{ text, html }] = s.sent;
  assert.ok(text.includes("Conditions & vente*\n\n24 décembre\n\nEn bref\n\n- Fait\n\n1. Objet\n\nTexte /conditions-generales-de-vente/etats-unis <0>\n\n- Un lien\n\nPlus | 6,99\u00a0€\n\n2. Prix"), text);
  assert.ok(html.includes("<b>5. Droit</b>") && html.includes("etats-unis &lt;4&gt;"));
  assert.doesNotMatch(text + html, /Menu|Sommaire|Ailleurs|secret|<svg/);
  assert.match(text, /En bref/, "the key points, in the reader's language when the contract is in another");
  const fr = await open();
  await fr.buy();
  assert.doesNotMatch(fr.sent[0].text, /En bref/);
  s.at.offset = 3 * DAY + 60;
  await s.daily();
  assert.equal(s.sent.length, 2);
  assert.doesNotMatch(s.sent[1].text, /1\. Objet/);
});

test("M6: the terms cannot be read: the confirmation waits for them two days, then goes with their address", { skip }, async () => {
  const s = await open();
  s.mail.noTerms = true;
  await s.buy();
  assert.deepEqual([await s.level(), s.sent.length], [2, 0]);
  assert.match(s.logs.join("\n"), /the terms could not be read/);
  s.at.offset = DAY;
  assert.equal((await s.daily()).sent, 0);
  s.at.offset = 2 * DAY + 60;
  assert.equal((await s.daily()).sent, 1);
  assert.ok(s.sent[0].text.includes(`${SITE_URL}/conditions-generales-de-vente`));
  assert.equal(termsLines("<html>404</html>"), null);
});

test("M3: the reminders the law asks for: a year 35 days before, a month every half year, never to someone who left", () => {
  const start = 1_800_000_000, sub = (interval, end, more = {}) => ({ status: "active", start_date: start, trial_end: null, metadata: {}, items: { data: [{ price: { recurring: { interval } }, current_period_end: end }] }, ...more });
  const kinds = (held, now) => mailsOwed(held, now).map(({ kind }) => kind);
  const year = start + 365 * DAY;
  assert.deepEqual([kinds(sub("year", year), year - 37 * DAY), kinds(sub("year", year), year - 35.5 * DAY)], [[], ["renewal"]]);
  for (let month = 1; month <= 12; month++) {
    const end = start + Math.round(month * 30.44 * DAY);
    assert.deepEqual(kinds(sub("month", end), end - 7 * DAY), month % 6 ? [] : ["renewal"], `month ${month}`);
  }
  assert.deepEqual(kinds(sub("year", year, { cancel_at_period_end: true, canceled_at: 5, metadata: { vega_mail_cancelled: "5" } }), year - 35 * DAY), []);
  assert.deepEqual(kinds(sub("year", year, { status: "canceled" }), year - 35 * DAY), []);
  assert.deepEqual(kinds(sub("year", year, { metadata: { vega_mail_renewal: String(year) } }), year - 35 * DAY), []);
});

test("M7: a change of plan is told, made or planned, and a cancellation taken back", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" }), held = s.stripe.kept.subscriptions.get(sub.id), subjects = () => s.sent.splice(0).map(({ subject }) => subject);
  assert.deepEqual(subjects(), ["Votre abonnement Agonetic Sport Pro"]);
  s.stripe.plan(sub.id, "vega_plus_month");
  await s.change(sub, {});
  assert.match(s.sent[0].text, /passera à Agonetic Sport Plus le .+, à 6,99\s€ par mois\. Rien ne change d'ici là\./);
  assert.match(subjects().join(), /^Changement prévu le .+ : Agonetic Sport Plus$/);
  await s.change(sub, {});
  await s.daily();
  assert.deepEqual(subjects(), [], "once");
  held.items.data[0].price = s.price("vega_plus_month");
  await s.change(sub, { schedule: null });
  assert.match(s.sent[0].text, /est maintenant Agonetic Sport Plus\.\n\nVous payez 6,99\s€ par mois/);
  assert.deepEqual(subjects(), ["Votre abonnement passe à Agonetic Sport Plus"]);
  await s.change(sub, { cancel_at_period_end: true, canceled_at: s.whole() });
  assert.deepEqual(subjects(), ["Résiliation de votre abonnement Agonetic Sport Plus"]);
  await s.change(sub, { cancel_at_period_end: false, canceled_at: null });
  assert.deepEqual(subjects(), ["Votre abonnement Agonetic Sport Plus continue"]);
});

test("M8: a subscription sold before the changes were told is noted in silence; a change nobody could read waits", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" }), held = s.stripe.kept.subscriptions.get(sub.id);
  s.sent.length = 0;
  delete held.metadata.vega_mail_state;
  held.items.data[0].price = s.price("vega_plus_month");
  await s.change(sub, {});
  assert.deepEqual([s.sent.length, held.metadata.vega_mail_state], [0, `${s.price("vega_plus_month").id}||`]);
  s.stripe.plan(sub.id, "vega_pro_month");
  s.stripe.fail = (_, path) => path.startsWith("subscription_schedules");
  await s.change(sub, {});
  assert.equal(s.sent.length, 0);
  s.stripe.fail = null;
  assert.equal((await s.daily()).sent, 1);
});

test("M9: a payment refused is told once a period, and the end that follows; not the one the person chose", { skip }, async () => {
  const s = await open();
  const sub = await s.buy({ plan: "pro" });
  s.sent.length = 0;
  await s.change(sub, { status: "past_due" });
  await s.change(sub, {});
  assert.deepEqual([s.sent.length, s.sent[0].subject, await s.level()], [1, "Paiement refusé pour votre abonnement Agonetic Sport Pro", 3]);
  await s.change(sub, { status: "canceled", canceled_at: s.whole(), ended_at: s.whole(), cancellation_details: { reason: "payment_failed" } });
  assert.deepEqual([s.sent.length, s.sent[1].subject, await s.level()], [2, "Fin de votre abonnement Agonetic Sport Pro", 1]);
  const other = await open(), left = await other.buy({ plan: "pro" });
  other.sent.length = 0;
  await other.change(left, { status: "canceled", canceled_at: other.whole(), ended_at: other.whole(), cancellation_details: { reason: "cancellation_requested" } });
  assert.equal(other.sent.length, 0);
});

test("M10: the renewal names the plan and the price it renews into", () => {
  const price = (plan, unit_amount, interval) => ({ id: `price_${plan}`, unit_amount, currency: "eur", metadata: { vega_plan: plan }, recurring: { interval } });
  const start = 1_800_000_000, end = start + 365 * DAY, sub = { status: "active", start_date: start, trial_end: null, metadata: { vega_lang: "fr" }, items: { data: [{ price: price("pro", 19900, "year"), current_period_end: end }] } };
  const next = { price: price("plus", 699, "month"), at: end }, at = end - 30 * DAY;
  assert.deepEqual([mailsOwed(sub, at, next).map(({ kind }) => kind), mailsOwed(sub, at, UNREAD), mailsOwed(sub, at, null).length], [["renewal"], [], 1]);
  const { subject, text } = writeMail("renewal", sub, { site: SITE_URL, contact: "a@b.c", next });
  assert.match(subject, /^Votre abonnement Agonetic Sport Plus se renouvelle/);
  assert.match(text, /6,99\s€ seront prélevés ce jour-là, puis 6,99\s€ par mois/);
});

test("M11: a confirmation sent after a cancellation announces no payment; dates as each country writes them", () => {
  const sub = (lang, more) => ({ status: "active", start_date: 1_801_000_000, metadata: { vega_lang: lang }, items: { data: [{ price: { unit_amount: 699, currency: "eur", metadata: { vega_plan: "plus" }, recurring: { interval: "month" } }, current_period_end: Date.UTC(2027, 1, 1, 12) / 1000 }] }, ...more });
  const text = (...args) => writeMail("confirm", sub(...args), { site: SITE_URL, contact: "a@b.c" }).text;
  assert.match(text("fr"), /Prochain paiement : le 1er février 2027\./);
  assert.doesNotMatch(text("fr", { cancel_at_period_end: true }), /Prochain paiement|se renouvelle/);
  assert.match(text("en"), /€6\.99 per month\. Next payment: 1 February 2027\./);
  assert.match(text("ru"), /1 февраля 2027 г\.\n/);
  assert.match(text("fr"), /seule la part déjà fournie reste due\./);
  assert.match(text("fr", { trial_end: 1_801_604_800 }), /reste due, jamais les jours d'essai\./);
});

test("M12: the e-mails speak the language chosen on the site since the order", { skip }, async () => {
  const s = await open();
  const sub = await s.buy();
  assert.match(s.sent.at(-1).html, /lang="fr"/);
  const first = s.sent.length;
  assert.equal((await s.ask("PUT", "/account/preferences", { v: 1, language: "de" })).status, 200);
  await s.change(sub, { cancel_at: sub.items.data[0].current_period_end, canceled_at: s.whole() });
  assert.equal(s.sent.length, first + 1);
  assert.match(s.sent.at(-1).html, /lang="de"/);
});

test("M13: a deleted account gets no mail, even while its subscription cannot be stopped; the next daily run stops it", { skip }, async () => {
  const s = await open();
  await s.ask("POST", "/account/checkout", { ...order, plan: "pro" });
  const page = s.session();
  await s.ask("DELETE", "/account");
  page.status = "open";
  const sub = s.stripe.pay(page.id);
  s.stripe.fail = (method) => method === "DELETE";
  await s.daily();
  assert.deepEqual([s.sent.length, s.held(sub).status], [0, "active"]);
  s.stripe.fail = null;
  await s.daily();
  assert.deepEqual([s.sent.length, s.held(sub).status, s.refunds()], [0, "canceled", [1999]]);
});

test("M4: every text in every language, no blank left, under Stripe's limit", () => {
  const sub = { status: "trialing", start_date: 1_800_000_000, metadata: { vega_terms: "us" }, items: { data: [{ price: { unit_amount: 19900, currency: "eur", metadata: { vega_plan: "pro" }, recurring: { interval: "year" } }, current_period_end: 1_800_604_800 }] } };
  assert.equal(LANGUAGES.length, 8);
  for (const lang of LANGUAGES) {
    for (const path of Object.values(TERMS)) assert.ok(CONSENT[lang].replace("{url}", `https://app.agonetic.com${path}`).length < 1200);
    assert.match(CONSENT[lang], /\]\(\{url\}\)/);
    for (const kind of ["confirm", "ending", "renewal", "cancelled", "changed", "planned", "resumed", "failed", "ended"]) for (const status of ["trialing", "active"]) {
      const mail = writeMail(kind, { ...sub, status }, { site: SITE_URL, contact: "a@b.c", lang, ...(kind === "planned" && { next: { price: sub.items.data[0].price, at: 1_800_604_800 } }) });
      const all = mail.subject + mail.text + mail.html;
      assert.doesNotMatch(all, /undefined|\{\w+\}|NaN|Invalid/, `${lang} ${kind}`);
      assert.match(all, /Agonetic Sport Pro/);
    }
    assert.deepEqual(Object.keys(MAILS[lang]).sort(), Object.keys(MAILS.fr).sort());
  }
});

test("P1: the setup script: four prices equal to the site's, our portal, the webhook; run again, nothing twice", async () => {
  const stripe = createStripeStandIn({ clock: () => Date.now() / 1000 });
  const said = [], run = () => setUpStripe({ secretKey: KEY, accountApi: "https://account.example/", fetch: stripe.fetch, say: (line) => said.push(line) });
  const first = await run();
  assert.deepEqual(Object.keys(first.prices), ["vega_plus_month", "vega_plus_year", "vega_pro_month", "vega_pro_year"]);
  assert.equal(first.webhookSecret, "whsec_madehere");
  assert.doesNotMatch(said.join("\n"), /whsec|sk_/);
  const again = await run();
  assert.deepEqual([again.prices, again.webhookSecret], [first.prices, null]);
  assert.deepEqual([stripe.kept.products.size, stripe.kept.prices.size, stripe.kept.configurations.size, stripe.kept.endpoints.size], [2, 4, 1, 1]);
  const { features } = [...stripe.kept.configurations.values()][0];
  assert.deepEqual([features.subscription_cancel.mode, features.subscription_update.proration_behavior, features.subscription_update.products.map((p) => p.prices.length)], ["at_period_end", "always_invoice", [2, 2]]);
  assert.equal([...stripe.kept.endpoints.values()][0].url, "https://account.example/account/stripe");
  await assert.rejects(setUpStripe({ secretKey: "pk_live_x", accountApi: "https://a.example", fetch: stripe.fetch }), /secret key/);
});
