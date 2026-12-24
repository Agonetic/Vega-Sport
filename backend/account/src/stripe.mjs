/**
 * Stripe, for what Agonetic asks of it: the payment page, the customer portal, the webhook, a withdrawal and the daily
 * e-mails. `createStripeBilling` is the `billing` provider of front.mjs. Stripe's API over fetch, without its library:
 * a dozen requests, their version pinned. Failure modes: FAILURE_MODES.md, section 14.
 *
 * What a plan is lives on the prices (metadata `vega_plan`, lookup key `vega_<plan>_<interval>`), written by
 * scripts/stripe-setup.mjs; what they cost and open, in dashboard/shared/plan-access.js. The account id is on the
 * customer (metadata `vega_account`). Card, address, e-mail and invoices stay at Stripe.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { LEVELS, PRICES, TRIAL_DAYS } from "../../../dashboard/shared/plan-access.js";
import { CONSENT } from "./billing-texts.mjs";
import { createMailer, isEnding, mailsOwed, periodEnd, TERMS, termsLines, termsUrl, WITHDRAWAL_DAYS, writeMail } from "./mails.mjs";
import { withTimeout } from "./session.mjs";
import { StoreRefusal } from "./store-client.mjs";

export const STRIPE_VERSION = "2026-12-16.endive";
const API = "https://api.stripe.com/v1/";
const DAY = 86_400;
/** A signature older than this is refused: a captured event cannot be sent again later. */
export const TOLERANCE = 300;
/** Statuses that hold a contract. `incomplete` is a first payment never finished: Stripe drops it in a day. */
const HELD = new Set(["trialing", "active", "past_due", "unpaid", "paused"]);
/** Days added to the 14: a period that ends on a weekend or a holiday runs to the next working day. */
const GRACE_DAYS = 3;
const GONE = "resource_missing";

/** A refusal that has its own answer (`code` of front.mjs), or a failure of Stripe (`status` 0: no answer). */
export class BillingError extends Error {
  constructor(code, { status = 0, stripeCode } = {}) {
    super(code);
    this.code = code;
    this.status = status;
    this.stripeCode = stripeCode;
  }
}

/** Stripe's form encoding: `{ a: [{ b: 1 }] }` is `a[0][b]=1`; undefined is left out. */
export function encodeForm(value, prefix = "", out = new URLSearchParams()) {
  for (const [key, held] of Object.entries(value)) {
    const name = prefix ? `${prefix}[${key}]` : key;
    if (held === undefined || held === null) continue;
    if (typeof held === "object") encodeForm(held, name, out);
    else out.append(name, String(held));
  }
  return out;
}

/** Whether `header` (Stripe-Signature) signs the raw bytes `raw`, now. */
export function isSigned(raw, header, secret, now) {
  const parts = String(header ?? "").split(",").map((part) => part.trim().split("="));
  const at = parts.find(([name]) => name === "t")?.[1];
  if (!/^\d{1,12}$/.test(at ?? "") || Math.abs(now - Number(at)) > TOLERANCE) return false;
  const expected = createHmac("sha256", secret).update(`${at}.`).update(raw).digest();
  return parts.some(([name, value]) => name === "v1" && /^[a-f0-9]{64}$/.test(value ?? "") && timingSafeEqual(Buffer.from(value, "hex"), expected));
}

/** What the unused days of an invoice are worth, in cents: each line's share still to come, never the free days. */
export function unusedPart(invoice, now) {
  const left = invoice.lines.data.reduce((sum, { amount, period }) => {
    const length = period.end - period.start;
    return sum + (length > 0 ? amount * Math.min(1, Math.max(0, (period.end - now) / length)) : 0);
  }, 0);
  return Math.min(invoice.amount_paid, Math.max(0, Math.ceil(left - 1e-9)));
}

export function createStripeBilling({ secretKey, webhookSecret, store, mailer, site, fetch = globalThis.fetch, timeoutMs = 4000, clock = () => Date.now() / 1000, log = () => {} }) {
  if (!/^(sk|rk)_(test|live)_\w+$/.test(secretKey ?? "")) throw new Error("not a Stripe secret key");
  if (!/^whsec_\w+$/.test(webhookSecret ?? "")) throw new Error("not a Stripe webhook secret");
  const isTest = /^.k_test_/.test(secretKey);
  const now = () => Math.floor(clock());

  async function call(method, path, params = {}, key) {
    const form = encodeForm(params).toString();
    const isRead = method === "GET";
    let status = 0, body = null;
    try {
      [status, body] = await withTimeout(timeoutMs, async (signal) => {
        const response = await fetch(`${API}${path}${isRead && form ? `?${form}` : ""}`, {
          method,
          headers: {
            authorization: `Bearer ${secretKey}`,
            "stripe-version": STRIPE_VERSION,
            ...(!isRead && { "content-type": "application/x-www-form-urlencoded" }),
            ...(key && { "idempotency-key": key }),
          },
          ...(!isRead && { body: form }),
          redirect: "error",
          signal,
        });
        return [response.status, await response.json()];
      });
    } catch {}
    if (status === 200 && body) return body;
    const { code, type, param } = body?.error ?? {};
    // Stripe's own words stay out: they may quote a key or an address.
    if (code !== GONE) log(JSON.stringify({ stripe: `${method} ${path.split("/").slice(0, 2).join("/").replace(/\/\w+_\w+$/, "")}`, status, code: code ?? type ?? null, param: param ?? null }));
    throw new BillingError("PAYMENTS_FAILED", { status, stripeCode: code });
  }
  const list = async (path, params) => (await call("GET", path, { limit: 100, ...params })).data;

  /** The account's customer at Stripe, made at its first payment. One known to the other mode, or erased, is replaced. */
  async function customerOf(accountId, locale) {
    const { customerId } = await store.call("getCustomer", { accountId });
    const speak = (id) => call("POST", `customers/${id}`, { preferred_locales: [locale] });
    if (customerId) {
      try {
        return (await speak(customerId)).id;
      } catch (error) {
        if (error.stripeCode !== GONE) throw error;
      }
    }
    const { id } = await call("POST", "customers", { metadata: { vega_account: accountId } }, `vega-customer-${accountId}-${customerId ?? "first"}`);
    await store.call("saveCustomer", { accountId, customerId: id });
    await speak(id);
    return id;
  }

  async function priceOf(plan, interval) {
    const [price] = await list("prices", { lookup_keys: [`vega_${plan}_${interval}`], active: true });
    const isOurs =
      price?.unit_amount === PRICES[plan][interval] && price.currency === "eur" && price.recurring?.interval === interval && price.recurring.interval_count === 1 && price.tax_behavior !== "exclusive" && price.metadata?.vega_plan === plan;
    if (isOurs) return price.id;
    // The site shows one amount and Stripe would charge another: nothing is sold until they agree.
    log(JSON.stringify({ stripe: "price", key: `vega_${plan}_${interval}`, code: price ? "price_mismatch" : "price_missing" }));
    throw new BillingError("PAYMENTS_FAILED");
  }

  /** Writes a subscription, just read from Stripe, on its account. False: not one of ours. */
  async function record(sub, readAt) {
    const accountId = sub.customer?.metadata?.vega_account;
    if (!accountId) return false;
    const level = Math.max(...sub.items.data.map(({ price }) => LEVELS[price.metadata?.vega_plan] ?? 0));
    if (level < LEVELS.plus) throw new Error("a subscription to no known plan");
    try {
      await store.call("recordSubscription", {
        accountId,
        customerId: sub.customer.id,
        subscription: {
          id: sub.id,
          level,
          status: sub.status,
          // A test card costs nothing: what it buys on a real site lasts a day.
          periodEnd: Math.min(periodEnd(sub), isTest ? readAt + DAY : Infinity),
          isEnding: isEnding(sub),
          readAt,
        },
      });
    } catch (error) {
      if (!(error instanceof StoreRefusal && error.code === "ACCOUNT_ERASED")) throw error;
      if (HELD.has(sub.status) && !isEnding(sub)) log(JSON.stringify({ alert: "a deleted account still pays", subscription: sub.id }));
    }
    return true;
  }
  /** Reads a subscription and writes it: the event only says which one, so their order does not matter. */
  async function refresh(id) {
    const readAt = clock();
    const sub = await call("GET", `subscriptions/${id}`, { expand: ["customer"] });
    return { sub, isOurs: await record(sub, readAt) };
  }

  /** The terms a subscription accepted, as the site shows them now: lines, or null. */
  async function termsOf(sub) {
    return withTimeout(timeoutMs, async (signal) => {
      const response = await fetch(termsUrl(sub, site), { headers: { accept: "text/html", "accept-language": "fr" }, signal });
      return response.ok ? termsLines(await response.text()) : null;
    }).catch(() => null);
  }

  /** Sends what a subscription is owed. A failure is left to the daily run. */
  async function sendOwed(sub) {
    const to = sub.customer?.email;
    if (!to) return 0;
    let sent = 0;
    for (const { kind, stamp } of mailsOwed(sub, now())) {
      const terms = kind === "confirm" ? await termsOf(sub) : [];
      // Two days of tries for a confirmation with its terms; then their address alone, rather than no confirmation.
      const isLast = now() - sub.start_date > 2 * DAY;
      if (!terms) log(JSON.stringify({ alert: "the terms could not be read", subscription: sub.id, terms: termsUrl(sub, site), sent: isLast }));
      const isSent = (terms || isLast) && (await mailer.send(to, writeMail(kind, sub, { site, contact: mailer.contact, terms: terms ?? [] }), `${sub.id}-${kind}-${stamp}`));
      if (!isSent) {
        log(JSON.stringify({ mail: kind, subscription: sub.id, code: "not_sent" }));
        continue;
      }
      await call("POST", `subscriptions/${sub.id}`, { metadata: { [`vega_mail_${kind}`]: stamp } });
      sent += 1;
    }
    return sent;
  }

  return {
    async checkout({ accountId, plan, interval, locale, terms }) {
      const [customer, price] = await Promise.all([customerOf(accountId, locale), priceOf(plan, interval)]);
      const [held, open] = await Promise.all([list("subscriptions", { customer, status: "all" }), list("checkout/sessions", { customer, status: "open" })]);
      const live = held.find(({ status }) => HELD.has(status));
      if (live) {
        // Stripe knows a subscription the base did not: its event was lost. Written now.
        await refresh(live.id);
        throw new BillingError("ALREADY_SUBSCRIBED");
      }
      // Two tabs would be two subscriptions.
      await Promise.all(open.map(({ id }) => call("POST", `checkout/sessions/${id}/expire`)));
      const hasTrial = plan === "plus" && TRIAL_DAYS > 0 && held.length === 0;
      return call("POST", "checkout/sessions", {
        mode: "subscription",
        customer,
        locale,
        line_items: [{ price, quantity: 1 }],
        success_url: `${site}/offres?paiement=ok`,
        cancel_url: `${site}/offres?offre=${plan}&periode=${interval}`,
        expires_at: now() + 1860,
        payment_method_collection: "always",
        // The price stays the one of the site and of the terms, in euros.
        adaptive_pricing: { enabled: false },
        consent_collection: { terms_of_service: "required" },
        custom_text: { terms_of_service_acceptance: { message: CONSENT[locale].replace("{url}", site + TERMS[terms]) } },
        subscription_data: { metadata: { vega_lang: locale, vega_terms: terms }, ...(hasTrial && { trial_period_days: TRIAL_DAYS }) },
      });
    },

    async portal({ accountId }) {
      const { customerId } = await store.call("getCustomer", { accountId });
      const ours = (await list("billing_portal/configurations", { active: true })).find(({ metadata }) => metadata?.vega === "1");
      return call("POST", "billing_portal/sessions", { customer: customerId, return_url: `${site}/compte`, configuration: ours?.id });
    },

    /** One event: { ok } (false: not signed by Stripe). A throw asks Stripe to send it again. */
    async webhook({ raw, signature }) {
      if (!isSigned(raw, signature, webhookSecret, now())) return { ok: false };
      const { type, data } = JSON.parse(raw.toString("utf8"));
      const object = data?.object;
      const id = /^customer\.subscription\./.test(type) ? object?.id : type === "checkout.session.completed" ? object?.subscription : null;
      if (typeof id !== "string") return { ok: true };
      let found;
      try {
        found = await refresh(id);
      } catch (error) {
        if (error.stripeCode === GONE) return { ok: true };
        throw error;
      }
      // The access is written; a mail that fails must not have Stripe send everything again.
      if (found.isOurs) await sendOwed(found.sub).catch(() => {});
      return { ok: true };
    },

    /**
     * The right to withdraw (14 days): what was not used is refunded, then the subscription stops at once.
     * { outcome: "done", refunded, currency } | { outcome: "late" } | { outcome: "none" }.
     */
    async withdraw({ accountId }) {
      const { customerId } = await store.call("getCustomer", { accountId });
      if (!customerId) return { outcome: "none" };
      const held = (await list("subscriptions", { customer: customerId, status: "all" })).filter(({ status }) => HELD.has(status));
      if (!held.length) return { outcome: "none" };
      const sub = held.find(({ start_date }) => now() <= start_date + (WITHDRAWAL_DAYS + GRACE_DAYS) * DAY);
      if (!sub) return { outcome: "late" };
      let refunded = 0;
      const invoices = await list("invoices", { subscription: sub.id, status: "paid", expand: ["data.payments"] });
      for (const invoice of invoices) {
        const payment = invoice.payments?.data.find(({ status, payment }) => status === "paid" && payment.type === "payment_intent")?.payment.payment_intent;
        if (!payment) continue;
        // Refunded by an earlier try that stopped before the end: counted, not paid twice.
        const [before] = (await list("refunds", { payment_intent: payment })).filter(({ metadata, status }) => metadata?.vega_withdrawal === sub.id && status !== "failed" && status !== "canceled");
        const amount = before?.amount ?? unusedPart(invoice, now());
        if (!before && amount > 0) await call("POST", "refunds", { payment_intent: payment, amount, metadata: { vega_withdrawal: sub.id } }, `vega-withdrawal-${invoice.id}`);
        refunded += amount;
      }
      await call("DELETE", `subscriptions/${sub.id}`, { prorate: false, invoice_now: false, cancellation_details: { comment: `withdrawal ${new Date(now() * 1000).toISOString()}` } });
      await refresh(sub.id);
      return { outcome: "done", refunded, currency: sub.currency };
    },

    /** Once a day: the mails due, of every subscription. */
    async daily() {
      let after, sent = 0, read = 0;
      do {
        const page = await call("GET", "subscriptions", { limit: 100, starting_after: after, expand: ["data.customer"] });
        for (const sub of page.data) {
          read += 1;
          if (sub.customer?.metadata?.vega_account) sent += await sendOwed(sub).catch(() => 0);
        }
        after = page.has_more ? page.data.at(-1).id : null;
      } while (after);
      log(JSON.stringify({ daily: "subscription mails", read, sent }));
      return { read, sent };
    },
  };
}

/** The provider from the environment, or null while Stripe is not connected. Half a configuration is an error. */
export function stripeFromEnv(env, { store, ...deps }) {
  const names = ["VEGA_STRIPE_SECRET_KEY", "VEGA_STRIPE_WEBHOOK_SECRET", "VEGA_RESEND_API_KEY", "VEGA_MAIL_FROM"];
  const missing = names.filter((name) => !env[name]);
  if (missing.length === names.length) return null;
  if (missing.length) throw new Error(`missing ${missing.join(", ")}`);
  return createStripeBilling({
    ...deps,
    store,
    secretKey: env.VEGA_STRIPE_SECRET_KEY,
    webhookSecret: env.VEGA_STRIPE_WEBHOOK_SECRET,
    mailer: createMailer({ apiKey: env.VEGA_RESEND_API_KEY, from: env.VEGA_MAIL_FROM, ...(deps.fetch && { fetch: deps.fetch }) }),
    site: env.VEGA_SITE_URL || "https://app.agonetic.com",
  });
}
