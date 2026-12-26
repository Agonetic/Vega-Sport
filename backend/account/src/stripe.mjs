/**
 * Stripe, for what Agonetic asks of it: the payment page, the customer portal, the webhook, a withdrawal and the daily
 * e-mails. `createStripeBilling` is the `billing` provider of front.mjs. Stripe's API over fetch, without its library:
 * a dozen requests, their version pinned. Failure modes: FAILURE_MODES.md, section 14.
 *
 * What a plan is lives on the prices (metadata `vega_plan`, lookup key `vega_<plan>_<interval>`), written by
 * scripts/stripe-setup.mjs; what they cost and open, in dashboard/shared/plan-access.js. The account id is on the
 * customer, and on the subscription should the customer be deleted (metadata `vega_account`). Card, address, e-mail and
 * invoices stay at Stripe.
 */
import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { LEVELS, PRICES, TRIAL_DAYS } from "../../../dashboard/shared/plan-access.js";
import { CONSENT, LANGUAGES } from "./billing-texts.mjs";
import { createMailer, isEnding, languageOf, mailsOwed, periodEnd, stateOf, TERMS, termsLines, termsUrl, UNREAD, WITHDRAWAL_DAYS, writeMail } from "./mails.mjs";
import { withTimeout } from "./session.mjs";
import { StoreRefusal } from "./store-client.mjs";

export const STRIPE_VERSION = "2026-12-16.endive";
const API = "https://api.stripe.com/v1/";
const DAY = 86_400;
/** A signature older than this is refused: a captured event cannot be sent again later. */
export const TOLERANCE = 300;
/** Statuses that hold a contract. `incomplete` is a first payment never finished: Stripe drops it in a day. */
const HELD = new Set(["trialing", "active", "past_due", "unpaid", "paused"]);
/** Those that open a plan and still take money. */
const PAYING = new Set(["trialing", "active", "past_due"]);
/** Those that wait for a payment: refused, given up, or without a card to ask. */
const OWING = new Set(["past_due", "unpaid", "paused"]);
/** Days added to the 14: a period that ends on a weekend or a holiday runs to the next working day. */
const GRACE_DAYS = 3;
/** Days a plan that renews stays open past its period, while Stripe's news of the renewal is late. */
const LATE_DAYS = 2;
/** 1 Jan 2027: in the United Kingdom, 14 days run again from the end of a trial and from each yearly renewal. */
const UK_RENEWALS = 1_798_761_600;
const GONE = "resource_missing";
/** What Stripe would refuse again (docs.stripe.com/api/errors): 409, 424 and 429 only ask for another try. */
const isRefusal = ({ status }) => status >= 400 && status < 500 && ![409, 424, 429].includes(status);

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

/**
 * What the unused days of an invoice are worth, in cents: each line's share still to come, never the free days. Below
 * zero for a change that gave more back than it charged: the invoices of a subscription are added up, then rounded.
 */
export function unusedPart(invoice, now) {
  return invoice.lines.data.reduce((sum, { amount, period }) => {
    const length = period.end - period.start;
    return sum + (length > 0 ? amount * Math.min(1, Math.max(0, (period.end - now) / length)) : 0);
  }, 0);
}

/** Whether the contract can still be withdrawn from at `now`. */
export function canWithdraw(sub, now) {
  const starts = [sub.start_date];
  if (sub.metadata?.vega_terms === "uk") {
    if (sub.trial_end) starts.push(sub.trial_end);
    for (const { price, current_period_start: start } of sub.items.data) if (price.recurring.interval === "year") starts.push(start);
  }
  return starts.some((start, i) => start <= now && now <= start + (WITHDRAWAL_DAYS + GRACE_DAYS) * DAY && (i === 0 || start >= UK_RENEWALS));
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
  /** Nothing, for a customer Stripe does not know: made in the other mode. */
  const noneIfGone = (error) => {
    if (error.stripeCode === GONE) return [];
    throw error;
  };

  /** Every subscription of a customer, the last one begun first. */
  const subscriptionsOf = async (customer) => (await list("subscriptions", { customer, status: "all", expand: ["data.customer"] }).catch(noneIfGone)).sort((a, b) => b.start_date - a.start_date);
  const openPages = (customer) => list("checkout/sessions", { customer, status: "open" }).catch(noneIfGone);
  const closePage = ({ id }) => call("POST", `checkout/sessions/${id}/expire`);
  /** Closes the open payment pages: always before the subscriptions are read, so that one paid meanwhile is among them. */
  const closePages = async (customer) => void (await Promise.all((await openPages(customer)).map(closePage)));

  /**
   * The account's customer at Stripe, made at its first payment, under the address the person signs in with: the
   * receipts and our e-mails go there. One known to the other mode, or erased, is replaced.
   */
  async function customerOf(accountId, locale, email) {
    const { customerId } = await store.call("getCustomer", { accountId });
    const speak = (id, more) => call("POST", `customers/${id}`, { preferred_locales: [locale], ...more });
    if (customerId) {
      try {
        const held = await speak(customerId);
        // An address changed in the portal stays the person's choice.
        if (!held.email && email) await speak(customerId, { email });
        return held.id;
      } catch (error) {
        if (error.stripeCode !== GONE) throw error;
      }
    }
    const mark = email ? `-${createHash("sha256").update(email).digest("hex").slice(0, 16)}` : "";
    const { id } = await call("POST", "customers", { email, metadata: { vega_account: accountId } }, `vega-customer-${accountId}-${customerId ?? "first"}${mark}`);
    await store.call("saveCustomer", { accountId, customerId: id });
    await speak(id);
    return id;
  }

  /** Whether this address already had a subscription under another account: the trial is offered once to a person. */
  async function hadTrial(email, customer) {
    if (!email) return false;
    const others = (await list("customers", { email })).filter(({ id, metadata }) => id !== customer && metadata?.vega_account);
    const held = await Promise.all(others.slice(0, 10).map(({ id }) => subscriptionsOf(id)));
    return held.some((subs) => subs.length > 0);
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

  /** The change asked for the end of the period: { price, at }, null when there is none, UNREAD when Stripe did not say. */
  async function nextOf(sub) {
    const id = sub.schedule?.id ?? sub.schedule;
    if (!id) return null;
    try {
      const { phases } = await call("GET", `subscription_schedules/${id}`, { expand: ["phases.items.price"] });
      const phase = phases.find(({ start_date }) => start_date > now());
      const price = phase?.items[0]?.price;
      return price && price.id !== sub.items.data[0].price.id ? { price, at: phase.start_date } : null;
    } catch {
      return UNREAD;
    }
  }

  /** The refunds already made on a payment, by us or by hand. */
  const refundsOf = async (payment) => (await list("refunds", { payment_intent: payment })).filter(({ status }) => status !== "failed" && status !== "canceled");

  /** Stops a subscription at once, for good. The answer may be all that was lost: read again before it is a failure. */
  async function stop({ id, schedule }, reason) {
    // One held by a schedule cannot be stopped as the others are. Not released, it is the cancellation that fails.
    if (schedule) await call("POST", `subscription_schedules/${schedule.id ?? schedule}/release`).catch(() => {});
    const comment = `${reason} ${new Date(now() * 1000).toISOString()}`;
    await call("DELETE", `subscriptions/${id}`, { prorate: false, invoice_now: false, cancellation_details: { comment } }).catch(async (error) => {
      if ((await call("GET", `subscriptions/${id}`)).status !== "canceled") throw error;
    });
  }

  /**
   * Stops a subscription at once and gives back what was not used: { refunded, paid }, in cents. Asked again after a
   * try that stopped halfway, it pays what that try owed, not a day less, and nothing twice. `refusal`: Stripe said no
   * to a refund (a payment disputed at the bank). It stops all the same, and a person sees to the money.
   */
  async function settle(sub, reason) {
    const invoices = (await list("invoices", { subscription: sub.id, status: "paid", expand: ["data.payments"] })).sort((a, b) => b.created - a.created);
    const payments = [];
    for (const { id, amount_paid, payments: made } of invoices) {
      const payment = made?.data.find(({ status, payment }) => status === "paid" && payment.type === "payment_intent")?.payment.payment_intent;
      if (payment && amount_paid > 0) payments.push({ invoice: id, payment, left: amount_paid, refunds: await refundsOf(payment) });
    }
    const paid = payments.reduce((sum, { left }) => sum + left, 0);
    const before = payments.flatMap(({ refunds }) => refunds), ours = before.filter(({ metadata }) => metadata?.vega_withdrawal === sub.id);
    const total = (refunds) => refunds.reduce((sum, { amount }) => sum + amount, 0);
    const unused = invoices.reduce((sum, invoice) => sum + unusedPart(invoice, now()), 0);
    const due = ours.length ? Number(ours[0].metadata.vega_due ?? total(before)) : Math.min(paid, Math.max(0, Math.ceil(unused - 1e-9)));
    let owed = Math.max(0, due - total(before)), refunded = total(before), refusal = null;
    for (const { invoice, payment, left, refunds } of payments) {
      const amount = Math.min(owed, left - total(refunds));
      if (amount <= 0) continue;
      try {
        await call("POST", "refunds", { payment_intent: payment, amount, metadata: { vega_withdrawal: sub.id, vega_due: due } }, `vega-withdrawal-${invoice}-${due}`);
      } catch (error) {
        if (!isRefusal(error)) throw error;
        refusal = error;
        break;
      }
      owed -= amount;
      refunded += amount;
    }
    // The note is read again by a second statement (`withdraw`): what was refused is never said to be done.
    await stop(sub, refusal ? `refund refused, ${reason}` : reason);
    return { refunded, paid, refusal };
  }

  const levelOf = (price) => LEVELS[price.metadata?.vega_plan] ?? 0;
  /** The account of a subscription: on its customer or, once the customer is deleted (only its id is left), on itself. */
  const accountOf = ({ customer, metadata }) => customer?.metadata?.vega_account ?? (customer?.deleted ? metadata?.vega_account : undefined);
  /**
   * Writes a subscription, just read from Stripe, on its account. False: not one of ours, or its account is gone. One
   * that still renews on a deleted account is stopped, for nobody could cancel it any more; a period begun within the
   * days of a withdrawal is given back, an older one is not.
   */
  async function record(sub, readAt, next) {
    const accountId = accountOf(sub);
    if (!accountId) return false;
    const level = Math.max(...sub.items.data.map(({ price }) => levelOf(price)));
    if (level < LEVELS.plus) throw new Error("a subscription to no known plan");
    const { price } = sub.items.data[0], end = periodEnd(sub);
    // A test card costs nothing: what it buys on a real site lasts a day, from the purchase.
    const last = isTest ? sub.start_date + DAY : Infinity;
    const isLateAllowed = PAYING.has(sub.status) && !isEnding(sub);
    try {
      const { language } = await store.call("recordSubscription", {
        accountId,
        customerId: sub.customer.id,
        subscription: {
          id: sub.id,
          level,
          status: sub.status,
          // Stopped before its term (a withdrawal, a payment that never came): the day it stopped, not the day it would have.
          periodEnd: Math.min(end, last, sub.ended_at ?? Infinity),
          accessUntil: Math.min(end + (isLateAllowed ? LATE_DAYS * DAY : 0), last),
          isEnding: isEnding(sub),
          amount: price.unit_amount,
          interval: price.recurring.interval,
          ...(next === UNREAD && { isNextUnread: true }),
          ...(next?.price && levelOf(next.price) >= LEVELS.plus && { next: { level: levelOf(next.price), amount: next.price.unit_amount, interval: next.price.recurring.interval } }),
          readAt,
        },
      });
      // The e-mails speak the language chosen on the site since, not the one of the day of the order.
      if (LANGUAGES.includes(language)) sub.metadata = { ...sub.metadata, vega_lang: language };
    } catch (error) {
      if (!(error instanceof StoreRefusal && error.code === "ACCOUNT_ERASED")) throw error;
      if (HELD.has(sub.status) && !isEnding(sub)) {
        const isRecent = now() - sub.items.data[0].current_period_start <= (WITHDRAWAL_DAYS + GRACE_DAYS) * DAY;
        let refunded = 0, refusal = null;
        if (isRecent) ({ refunded, refusal } = await settle(sub, "account deleted"));
        else await stop(sub, "account deleted");
        log(JSON.stringify({ alert: "a deleted account still paid: stopped", subscription: sub.id, refunded, ...(refusal && { refund: "refused" }) }));
      }
      return false;
    }
    return true;
  }
  /** Reads a subscription and writes it: the event only says which one, so their order does not matter. */
  async function refresh(id) {
    const readAt = clock();
    const sub = await call("GET", `subscriptions/${id}`, { expand: ["customer"] });
    const next = await nextOf(sub);
    return { sub, next, isOurs: await record(sub, readAt, next) };
  }

  /** The terms a subscription accepted, as the site shows them now: lines, or null. */
  async function termsOf(sub) {
    const lang = languageOf(sub);
    return withTimeout(timeoutMs, async (signal) => {
      const response = await fetch(termsUrl(sub, site), { headers: { accept: "text/html", "accept-language": lang }, signal });
      return response.ok ? termsLines(await response.text(), { hasSummary: lang !== "fr" }) : null;
    }).catch(() => null);
  }

  /** Sends what a subscription is owed. A failure is left to the daily run. */
  async function sendOwed(sub, next) {
    const to = sub.customer?.email;
    if (!to) return 0;
    const note = (metadata) => call("POST", `subscriptions/${sub.id}`, { metadata });
    const owed = mailsOwed(sub, now(), next), state = stateOf(sub, next);
    // How the subscription stands, noted when no mail has to tell it: seen for the first time, or told by another mail.
    let silent = state !== null && state !== sub.metadata?.vega_mail_state && !owed.some(({ mark }) => mark === "state") ? { vega_mail_state: state } : null;
    let sent = 0;
    for (const { kind, mark = kind, stamp } of owed) {
      const terms = kind === "confirm" ? await termsOf(sub) : [];
      // Two days of tries for a confirmation with its terms; then their address alone, rather than no confirmation.
      const isLast = now() - sub.start_date > 2 * DAY;
      if (!terms) log(JSON.stringify({ alert: "the terms could not be read", subscription: sub.id, terms: termsUrl(sub, site), sent: isLast }));
      const isSent = (terms || isLast) && (await mailer.send(to, writeMail(kind, sub, { site, contact: mailer.contact, terms: terms ?? [], next }), `${sub.id}-${kind}-${stamp}`));
      if (!isSent) {
        log(JSON.stringify({ mail: kind, subscription: sub.id, code: "not_sent" }));
        continue;
      }
      await note({ ...silent, [`vega_mail_${mark}`]: stamp });
      silent = null;
      sent += 1;
    }
    if (silent) await note(silent);
    return sent;
  }

  return {
    /** The payment page: { url, hasTrial }. The site compares `hasTrial` with what it showed. */
    async checkout({ accountId, email = null, plan, interval, locale, terms }) {
      const [customer, price] = await Promise.all([customerOf(accountId, locale, email), priceOf(plan, interval)]);
      // Two tabs would be two subscriptions.
      await closePages(customer);
      const held = await subscriptionsOf(customer);
      const live = held.find(({ status }) => HELD.has(status));
      if (live) {
        // Stripe knows a subscription the base did not: its event was lost. Written now.
        await refresh(live.id);
        throw new BillingError("ALREADY_SUBSCRIBED");
      }
      // An address that cannot be looked up does not cost the purchase.
      const hasTrial = plan === "plus" && TRIAL_DAYS > 0 && held.length === 0 && !(await hadTrial(email, customer).catch(() => false));
      const mine = await call("POST", "checkout/sessions", {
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
        subscription_data: { metadata: { vega_account: accountId, vega_lang: locale, vega_terms: terms }, ...(hasTrial && { trial_period_days: TRIAL_DAYS }) },
      });
      // Two orders at the same instant did not see each other above: the last page made is the one that stays, for both.
      const [last = mine, ...others] = (await openPages(customer).catch(() => [])).sort((a, b) => b.created - a.created || (a.id < b.id ? 1 : -1));
      await Promise.all(others.map((page) => closePage(page).catch(() => {})));
      return { url: last.url, hasTrial };
    },

    /** The customer portal: { url }. With `order` ({ plan, interval }), on the page that confirms this change. */
    async portal({ accountId, order = null }) {
      const { customerId: customer } = await store.call("getCustomer", { accountId });
      const back = `${site}/compte#abonnement`;
      const ours = (await list("billing_portal/configurations", { active: true })).find(({ metadata }) => metadata?.vega === "1");
      const open = (flow) => call("POST", "billing_portal/sessions", { customer, return_url: back, configuration: ours?.id, ...(flow && { flow_data: flow }) });
      if (!order) return open();
      try {
        const [price, held] = await Promise.all([priceOf(order.plan, order.interval), subscriptionsOf(customer)]);
        const live = held.find(({ status }) => PAYING.has(status));
        const [item, ...others] = live?.items.data ?? [];
        if (!item || others.length || item.price.id === price) return await open();
        return await open({
          type: "subscription_update_confirm",
          subscription_update_confirm: { subscription: live.id, items: [{ id: item.id, price, quantity: 1 }] },
          after_completion: { type: "redirect", redirect: { return_url: back } },
        });
      } catch {
        // A change Stripe does not take as it stands (a payment late, a change already planned): its page says why.
        return open();
      }
    },

    /** The account's subscriptions read again at Stripe and written: for a news that is late. */
    async sync({ accountId }) {
      const { customerId } = await store.call("getCustomer", { accountId });
      if (!customerId) return;
      const readAt = clock();
      for (const sub of (await subscriptionsOf(customerId)).slice(0, 5)) await record(sub, readAt, await nextOf(sub));
    },

    /**
     * Before an account is deleted: nothing may take money after it. { isPaying: true }: a subscription still renews,
     * and the person cancels it first. Open payment pages are closed, and a subscription that waits for a payment is
     * stopped, cancelled or not: Stripe would go on trying the card.
     */
    async leave({ accountId }) {
      const { customerId: customer } = await store.call("getCustomer", { accountId });
      if (!customer) return { isPaying: false };
      await closePages(customer);
      const readAt = clock(), all = await subscriptionsOf(customer);
      const paying = all.filter((sub) => HELD.has(sub.status) && !OWING.has(sub.status) && !isEnding(sub));
      if (paying.length) {
        for (const { id } of paying) await refresh(id);
        return { isPaying: true };
      }
      // Each is written as it stands: an event may be late, and the base keeps an account whose plan it believes to renew.
      for (const sub of all) {
        if (!OWING.has(sub.status)) await record(sub, readAt).catch(() => {});
        else {
          await stop(sub, "account deleted");
          await refresh(sub.id);
        }
      }
      return { isPaying: false };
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
      if (found.isOurs) await sendOwed(found.sub, found.next).catch(() => {});
      return { ok: true };
    },

    /**
     * The right to withdraw (14 days): what was not used is refunded, then the subscription stops at once. Two that run
     * side by side are both left: the statement does not say which one. A refund refused throws, once all is stopped.
     * { outcome: "done", refunded, paid, currency, again } (`again`: it was done before, nothing new) |
     * { outcome: "late" } (with these sums if another one was in time) | { outcome: "none" }.
     */
    async withdraw({ accountId }) {
      const { customerId } = await store.call("getCustomer", { accountId });
      const all = customerId ? await subscriptionsOf(customerId) : [];
      const held = all.filter(({ status }) => HELD.has(status));
      if (!held.length) {
        const [last] = all;
        if (!/^withdrawal /.test(last?.cancellation_details?.comment ?? "")) return { outcome: "none" };
        // Sent twice (a second click, an answer lost on the way): the same answer, not « no subscription ».
        const paid = (await list("invoices", { subscription: last.id, status: "paid", expand: ["data.payments"] })).filter(({ amount_paid }) => amount_paid > 0);
        const refunds = await Promise.all(paid.flatMap(({ payments }) => payments?.data ?? []).filter(({ payment }) => payment.type === "payment_intent").map(({ payment }) => refundsOf(payment.payment_intent)));
        const refunded = refunds.flat().reduce((sum, { amount }) => sum + amount, 0);
        return { outcome: "done", refunded, paid: paid.reduce((sum, { amount_paid }) => sum + amount_paid, 0), currency: last.currency, again: true };
      }
      // All of them: whoever paid twice by accident withdraws once.
      const left = held.filter((one) => canWithdraw(one, now()));
      let refunded = 0, paid = 0, refusal = null;
      for (const sub of left) {
        const one = await settle(sub, "withdrawal");
        refunded += one.refunded;
        paid += one.paid;
        refusal ??= one.refusal;
        // Given back and stopped: a failure here would say the opposite. Stripe's event writes it, or the daily run.
        await refresh(sub.id).catch(() => {});
      }
      if (refusal) throw refusal;
      const sums = { refunded, paid, currency: held[0].currency };
      // One too old goes on: it is not said that all has stopped.
      if (left.length < held.length) return { outcome: "late", ...(left.length && sums) };
      return { outcome: "done", ...sums };
    },

    /**
     * Once a day: the mails due, and each subscription written again, should an event have been lost. The cancelled ones
     * are asked for by name, those whose period is not over: the base would keep their plan open until then.
     */
    async daily() {
      let after, sent = 0, read = 0, unwritten = 0;
      for (const which of [{}, { status: "canceled", current_period_end: { gt: now() } }]) do {
        const readAt = clock();
        const page = await call("GET", "subscriptions", { limit: 100, starting_after: after, expand: ["data.customer"], ...which });
        const look = async (sub) => {
          const next = await nextOf(sub);
          const isOurs = await record(sub, readAt, next).catch((error) => {
            unwritten += 1;
            // Stripe's failure is the one of a deleted account whose subscription could not be stopped: it gets no mail.
            return !(error instanceof BillingError);
          });
          if (isOurs) sent += await sendOwed(sub, next).catch(() => 0);
        };
        read += page.data.length;
        const ours = page.data.filter(accountOf);
        // A few at a time: the store has eight copies, shared with everybody's requests.
        for (let i = 0; i < ours.length; i += 4) await Promise.all(ours.slice(i, i + 4).map(look));
        after = page.has_more ? page.data.at(-1).id : null;
      } while (after);
      log(JSON.stringify({ daily: "subscriptions", read, sent, unwritten }));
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
