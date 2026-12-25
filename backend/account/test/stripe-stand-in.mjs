// A stand-in for Stripe's API, as much of it as src/stripe.mjs and scripts/stripe-setup.mjs ask for: it reads the form encoding back,
// keeps the objects, honours idempotency keys and refuses what Stripe refuses. Not a suite.
import { createHmac, randomBytes } from "node:crypto";

export const SECRET = "whsec_teststandin";
export const KEY = "sk_live_teststandin";
const DAY = 86_400;

/** `a[0][b]=1` back to { a: [{ b: "1" }] }. */
export function readForm(text) {
  const out = {};
  for (const [name, value] of new URLSearchParams(text)) {
    const path = name.replaceAll("]", "").split("[");
    let at = out;
    path.forEach((key, i) => {
      if (i === path.length - 1) at[key] = value;
      else at = at[key] ??= /^\d+$/.test(path[i + 1]) ? [] : {};
    });
  }
  return out;
}
export const sign = (body, at, secret = SECRET) => `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${body}`).digest("hex")}`;

export function createStripeStandIn({ clock }) {
  const now = () => Math.floor(clock());
  let count = 0;
  const run = randomBytes(4).toString("hex");
  const id = (prefix) => `${prefix}_${++count}x${run}`;
  const kept = { customers: new Map(), products: new Map(), prices: new Map(), subscriptions: new Map(), sessions: new Map(), invoices: new Map(), refunds: new Map(), configurations: new Map(), endpoints: new Map(), schedules: new Map() };
  const calls = [], replays = new Map();
  const stripe = { kept, calls, fail: null };
  const missing = (param) => [404, { error: { type: "invalid_request_error", code: "resource_missing", param, message: "No such thing: secret words" } }];
  const listed = (rows, { limit = 10, starting_after } = {}) => {
    const from = starting_after ? rows.findIndex((row) => row.id === starting_after) + 1 : 0;
    const data = rows.slice(from, from + Number(limit));
    return [200, { object: "list", data, has_more: rows.length > from + data.length }];
  };
  const all = (name) => [...kept[name].values()];
  const typed = (price) => ({ ...price, unit_amount: Number(price.unit_amount), recurring: { interval: price.recurring.interval, interval_count: Number(price.recurring.interval_count ?? 1) }, active: true });
  /** Stripe's rule, met on 24 Dec 2026 in test mode: two reasons at least, even when they are not asked. */
  const isPortal = ({ features }) => (features.subscription_cancel?.cancellation_reason?.options.length ?? 2) >= 2;
  const noPortal = [400, { error: { type: "invalid_request_error", message: "You must specify at least 2 cancellation reasons" } }];
  const patch = (row, params) => {
    const { metadata, ...rest } = params;
    return Object.assign(row, rest, metadata && { metadata: { ...row.metadata, ...metadata } });
  };

  /** What a person does on the payment page: a subscription, its first invoice, and its event. */
  stripe.pay = (sessionId, { email = "buyer@example.com" } = {}) => {
    const session = kept.sessions.get(sessionId);
    if (session.status !== "open") throw new Error(`session ${session.status}`);
    const { customer, subscription_data: data = {}, line_items: [{ price: priceId }] } = session.asked;
    const price = kept.prices.get(priceId), trial = Number(data.trial_period_days ?? 0) * DAY, start = now();
    Object.assign(kept.customers.get(customer), { email });
    const end = trial ? start + trial : start + (price.recurring.interval === "year" ? 365 : 30) * DAY;
    const sub = { id: id("sub"), customer, status: trial ? "trialing" : "active", currency: "eur", start_date: start, trial_end: trial ? end : null, cancel_at_period_end: false, cancel_at: null, canceled_at: null, metadata: data.metadata ?? {}, schedule: null, items: { data: [{ id: id("si"), price, current_period_start: start, current_period_end: end }] } };
    kept.subscriptions.set(sub.id, sub);
    stripe.bill(sub.id, [{ amount: trial ? 0 : price.unit_amount, period: { start, end } }]);
    Object.assign(session, { status: "complete", subscription: sub.id });
    return sub;
  };
  /** A paid invoice of a subscription. */
  stripe.bill = (subId, lines) => {
    const paid = lines.reduce((sum, { amount }) => sum + amount, 0), key = id("in");
    kept.invoices.set(key, { id: key, created: now(), subscription: subId, status: "paid", amount_paid: paid, lines: { data: lines }, payments: { data: paid ? [{ status: "paid", payment: { type: "payment_intent", payment_intent: id("pi") } }] : [] } });
  };
  /** A change asked for the end of the period, as the portal plans it. */
  stripe.plan = (subId, lookupKey) => {
    const sub = kept.subscriptions.get(subId), [item] = sub.items.data, price = all("prices").find((one) => one.lookup_key === lookupKey);
    const row = { id: id("sub_sched"), status: "active", phases: [{ start_date: item.current_period_start, end_date: item.current_period_end, items: [{ price: item.price }] }, { start_date: item.current_period_end, items: [{ price }] }] };
    kept.schedules.set(row.id, row);
    return Object.assign(sub, { schedule: row.id });
  };
  stripe.event = (type, object) => {
    const body = JSON.stringify({ id: id("evt"), type, created: now(), data: { object } });
    return { body, signature: sign(body, now()) };
  };

  const routes = [
    ["POST", /^customers$/, (_, p) => { const row = { id: id("cus"), email: null, metadata: {}, ...p }; kept.customers.set(row.id, row); return [200, row]; }],
    ["POST", /^customers\/(\w+)$/, ([key], p) => (kept.customers.has(key) ? [200, patch(kept.customers.get(key), p)] : missing("id"))],
    ["GET", /^customers$/, (_, p) => listed(all("customers").filter(({ email }) => !p.email || email === p.email), p)],
    ["GET", /^subscription_schedules\/(\w+)$/, ([key]) => (kept.schedules.has(key) ? [200, kept.schedules.get(key)] : missing("id"))],
    ["POST", /^subscription_schedules\/(\w+)\/release$/, ([key]) => {
      for (const sub of all("subscriptions")) if (sub.schedule === key) sub.schedule = null;
      return [200, Object.assign(kept.schedules.get(key), { status: "released" })];
    }],
    ["GET", /^prices$/, (_, p) => listed(all("prices").filter((price) => !p.lookup_keys || p.lookup_keys.includes(price.lookup_key)), p)],
    ["POST", /^prices$/, (_, p) => {
      if (p.lookup_key && all("prices").some((price) => price.lookup_key === p.lookup_key)) {
        if (p.transfer_lookup_key !== "true") return [400, { error: { type: "invalid_request_error", param: "lookup_key" } }];
        for (const price of all("prices")) if (price.lookup_key === p.lookup_key) price.lookup_key = null;
      }
      const row = typed({ id: id("price"), metadata: {}, ...p });
      kept.prices.set(row.id, row);
      return [200, row];
    }],
    ["GET", /^products$/, (_, p) => listed(all("products"), p)],
    ["POST", /^products$/, (_, p) => { const row = { id: id("prod"), active: true, metadata: {}, ...p }; kept.products.set(row.id, row); return [200, row]; }],
    ["POST", /^products\/(\w+)$/, ([key], p) => [200, patch(kept.products.get(key), p)]],
    ["GET", /^subscriptions$/, (_, p) => p.customer && !kept.customers.has(p.customer) ? missing("customer") : listed(all("subscriptions").filter((sub) => (!p.customer || sub.customer === p.customer) && (p.status === "all" || sub.status !== "canceled")).map((sub) => (p.expand ? { ...sub, customer: kept.customers.get(sub.customer) } : sub)), p)],
    ["GET", /^subscriptions\/(\w+)$/, ([key]) => { const sub = kept.subscriptions.get(key); return sub ? [200, { ...sub, customer: kept.customers.get(sub.customer) }] : missing("id"); }],
    ["POST", /^subscriptions\/(\w+)$/, ([key], p) => [200, patch(kept.subscriptions.get(key), p)]],
    ["DELETE", /^subscriptions\/(\w+)$/, ([key], p) => kept.subscriptions.get(key).schedule ? [400, { error: { type: "invalid_request_error", message: "managed by a schedule" } }] : [200, Object.assign(kept.subscriptions.get(key), { status: "canceled", canceled_at: now(), cancellation_details: p.cancellation_details })]],
    ["GET", /^checkout\/sessions$/, (_, p) => listed(all("sessions").filter((s) => s.customer === p.customer && s.status === p.status), p)],
    ["POST", /^checkout\/sessions$/, (_, p) => {
      if (!kept.customers.has(p.customer)) return missing("customer");
      if (!kept.prices.has(p.line_items[0].price)) return missing("line_items[0][price]");
      if (p.custom_text.terms_of_service_acceptance.message.length > 1200 || p.expires_at < now() + 1800) return [400, { error: { type: "invalid_request_error", param: "custom_text" } }];
      const key = id("cs");
      kept.sessions.set(key, { id: key, created: now(), status: "open", customer: p.customer, asked: p, url: `https://checkout.stripe.com/c/pay/${key}` });
      return [200, kept.sessions.get(key)];
    }],
    ["POST", /^checkout\/sessions\/(\w+)\/expire$/, ([key]) => [200, Object.assign(kept.sessions.get(key), { status: "expired" })]],
    ["GET", /^billing_portal\/configurations$/, (_, p) => listed(all("configurations"), p)],
    ["POST", /^billing_portal\/configurations$/, (_, p) => { if (!isPortal(p)) return noPortal; const row = { id: id("bpc"), active: true, ...p }; kept.configurations.set(row.id, row); return [200, row]; }],
    ["POST", /^billing_portal\/configurations\/(\w+)$/, ([key], p) => (isPortal(p) ? [200, Object.assign(kept.configurations.get(key), p)] : noPortal)],
    ["POST", /^billing_portal\/sessions$/, (_, p) => {
      if (!kept.customers.has(p.customer)) return missing("customer");
      const change = p.flow_data?.subscription_update_confirm, sub = change && kept.subscriptions.get(change.subscription);
      // A subscription held by a schedule, or late, is not changed from a link.
      if (change && (sub.schedule || sub.status === "past_due")) return [400, { error: { type: "invalid_request_error", param: "flow_data" } }];
      return [200, { id: id("bps"), url: `https://billing.stripe.com/p/session/${p.customer}${change ? "/confirm" : ""}`, asked: p }];
    }],
    ["GET", /^invoices$/, (_, p) => listed(all("invoices").filter((i) => i.subscription === p.subscription && i.status === p.status), p)],
    ["GET", /^refunds$/, (_, p) => listed(all("refunds").filter((r) => r.payment_intent === p.payment_intent), p)],
    ["POST", /^refunds$/, (_, p) => { const row = { id: id("re"), status: "succeeded", ...p, amount: Number(p.amount) }; kept.refunds.set(row.id, row); return [200, row]; }],
    ["GET", /^webhook_endpoints$/, (_, p) => listed(all("endpoints"), p)],
    ["POST", /^webhook_endpoints$/, (_, p) => { const row = { id: id("we"), status: "enabled", ...p }; kept.endpoints.set(row.id, row); return [200, { ...row, secret: "whsec_madehere" }]; }],
    ["POST", /^webhook_endpoints\/(\w+)$/, ([key], p) => [200, Object.assign(kept.endpoints.get(key), p)]],
  ];

  stripe.fetch = async (url, { method, headers, body }) => {
    const at = new URL(url), path = at.pathname.replace(/^\/v1\//, "");
    const params = readForm(method === "GET" ? at.search : (body ?? ""));
    calls.push({ method, path, params, headers });
    const answer = (status, value) => new Response(JSON.stringify(value), { status, headers: { "content-type": "application/json" } });
    if (stripe.fail?.(method, path)) return answer(500, { error: { type: "api_error", message: `failed for ${KEY}` } });
    if (!/^Bearer (sk|rk)_/.test(headers.authorization)) return answer(401, { error: { type: "invalid_request_error" } });
    const key = headers["idempotency-key"];
    if (key && replays.has(key)) {
      const [was, reply] = replays.get(key);
      return was === body ? answer(...reply) : answer(400, { error: { type: "idempotency_error" } });
    }
    for (const [verb, pattern, work] of routes) {
      const found = verb === method && pattern.exec(path);
      if (!found) continue;
      const reply = structuredClone(work(found.slice(1), params));
      if (key) replays.set(key, [body, reply]);
      return answer(...reply);
    }
    return answer(404, { error: { type: "invalid_request_error", message: `no route ${method} ${path}` } });
  };
  return stripe;
}
