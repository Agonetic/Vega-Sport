/**
 * The e-mails of a subscription, sent through Resend: confirmation, end of the trial, renewal, cancellation.
 * `mailsOwed` reads them off the subscription alone, so the webhook and the daily run ask the same question and a mail
 * that failed is sent by the next run. What was sent is written on the subscription at Stripe (metadata), which spares
 * the base a table. Failure modes: FAILURE_MODES.md, section 14 (M1 to M4).
 */
import { MAILS } from "./billing-texts.mjs";
import { withTimeout } from "./session.mjs";

const DAY = 86_400;
const MONTH = 30.44 * DAY;
/** Days left to change one's mind after the subscription starts. */
export const WITHDRAWAL_DAYS = 14;
/** The terms' addresses on the site, by region (the site's content/legal-regions.js). */
export const TERMS = {
  eu: "/conditions-generales-de-vente",
  uk: "/conditions-generales-de-vente/royaume-uni",
  us: "/conditions-generales-de-vente/etats-unis",
  intl: "/conditions-generales-de-vente/international",
};

const itemOf = (sub) => sub.items.data[0];
/** The end of the period paid for, or of the trial. */
export const periodEnd = (sub) => Math.max(...sub.items.data.map((item) => item.current_period_end));
/** Cancelled, and still running until its end: Stripe says it either way. */
export const isEnding = (sub) => Boolean(sub.cancel_at_period_end) || sub.cancel_at != null;

/**
 * The mails a subscription is owed at `now` (whole seconds): [{ kind, stamp }]. A stamp already written under
 * `vega_mail_<kind>` was sent. The daily run may be a day late: each window is a day wider than what the terms promise.
 */
export function mailsOwed(sub, now) {
  const live = ["trialing", "active", "past_due"].includes(sub.status);
  if (!live) return [];
  const owed = [], end = periodEnd(sub), left = end - now;
  if (now - sub.start_date < 3 * DAY) owed.push({ kind: "confirm", stamp: String(sub.start_date) });
  if (isEnding(sub)) owed.push({ kind: "cancelled", stamp: String(sub.canceled_at ?? sub.cancel_at ?? end) });
  else if (left > 0 && sub.status === "trialing") {
    if (left <= 4 * DAY) owed.push({ kind: "ending", stamp: String(end) });
  } else if (left > 0 && sub.status === "active") {
    // A year: 35 days before. A month: 7 days before the payment that closes each half year.
    const yearly = itemOf(sub).price.recurring.interval === "year";
    const months = Math.round((end - (sub.trial_end ?? sub.start_date)) / MONTH);
    if (yearly ? left <= 36 * DAY : left <= 8 * DAY && months > 0 && months % 6 === 0) owed.push({ kind: "renewal", stamp: String(end) });
  }
  return owed.filter(({ kind, stamp }) => sub.metadata?.[`vega_mail_${kind}`] !== stamp);
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** One mail, written: { subject, text, html }. */
export function writeMail(kind, sub, { site, contact, lang: asked = sub.metadata?.vega_lang }) {
  const lang = Object.hasOwn(MAILS, asked ?? "") ? asked : "fr";
  const copy = MAILS[lang], { price } = itemOf(sub);
  const day = (at) => new Intl.DateTimeFormat(lang, { dateStyle: "long", timeZone: "Europe/Paris" }).format(at * 1000);
  const values = {
    plan: `Vega Sport ${price.metadata.vega_plan === "pro" ? "Pro" : "Plus"}`,
    price: new Intl.NumberFormat(lang, { style: "currency", currency: price.currency }).format(price.unit_amount / 100),
    every: price.recurring.interval === "year" ? copy.perYear : copy.perMonth,
    date: day(periodEnd(sub)),
    deadline: day(sub.start_date + WITHDRAWAL_DAYS * DAY),
    contact,
  };
  const fill = (text) => text.replace(/\{(\w+)\}/g, (_, name) => values[name]);
  const [subject, first] = copy[kind].map(fill);
  const more = {
    confirm: [sub.status === "trialing" ? copy.trial : copy.paid, copy.renews, copy.withdrawal],
    ending: [copy.stop],
    renewal: [copy.stop],
    cancelled: [copy.back],
  }[kind].map(fill);
  const lines = [first, ...more, fill(copy.contact)];
  const terms = TERMS[sub.metadata?.vega_terms] ?? TERMS.eu;
  const links = [
    [copy.account, `${site}/compte`],
    ...(kind === "confirm" ? [[copy.terms, site + terms], [copy.withdraw, `${site}/retractation`]] : []),
  ];
  return {
    subject,
    text: [...lines, ...links.map(([name, url]) => `${name} : ${url}`)].join("\n\n"),
    html: `<!doctype html><html lang="${lang}"><body style="margin:0;padding:32px 24px;font:16px/1.55 system-ui,sans-serif;color:#101820"><div style="max-width:560px;margin:auto">${lines
      .map((line) => `<p>${escape(line)}</p>`)
      .join("")}<p>${links.map(([name, url]) => `<a href="${url}" style="color:#101820">${escape(name)}</a>`).join("<br>")}</p></div></body></html>`,
  };
}

/** `send(to, mail, key)`: true once Resend took it; the key makes a second identical request count once. */
export function createMailer({ apiKey, from, fetch = globalThis.fetch, timeoutMs = 4000 }) {
  const contact = /([^\s<>]+@[^\s<>]+)>?$/.exec(from ?? "")?.[1];
  if (!apiKey || !contact) throw new Error("a Resend key and a sender are required");
  return {
    /** The sender's address: people answer it. */
    contact,
    async send(to, mail, key) {
      const status = await withTimeout(timeoutMs, async (signal) => {
        const response = await fetch("https://api.resend.com/emails", {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json", "idempotency-key": key },
          body: JSON.stringify({ from, to: [to], ...mail }),
          redirect: "error",
          signal,
        });
        await response.arrayBuffer().catch(() => {});
        return response.status;
      }).catch(() => 0);
      return status >= 200 && status < 300;
    },
  };
}
