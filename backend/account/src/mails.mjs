/**
 * The e-mails of a subscription, sent through Resend: confirmation, end of the trial, renewal, cancellation or its
 * return, a change of plan made or to come, a payment refused.
 * `mailsOwed` reads them off the subscription alone, so the webhook and the daily run ask the same question and a mail
 * that failed is sent by the next run. What was sent is written on the subscription at Stripe (metadata), which spares
 * the base a table. Failure modes: FAILURE_MODES.md, section 14 (M1 to M11).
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

const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const HEADING = "\u0001";
/**
 * The lines of a terms page of the site, out of its HTML: { heading, text }. The confirmation carries the terms
 * themselves: a link to a page that can change is not a durable medium (CJEU, C-49/11). Null when this is no such page.
 * `hasSummary`: with the page's key points, which a reader of another language than the contract's gets in their own.
 */
export function termsLines(page, { hasSummary = false } = {}) {
  const article = /<article class="legal">([\s\S]*?)<\/article>/.exec(page)?.[1];
  if (!article) return null;
  const lines = article
    .replace(/<!--[\s\S]*?-->|<(svg|nav|button|script|style)\b[\s\S]*?<\/\1>/g, "")
    // The links to the other texts are the page's, not the contract's, and so is the summary at the top.
    .replace(/<a\b[^>]*"legal-sibling"[\s\S]*?<\/a>/g, "")
    .replace(/<section class="legal-facts"[\s\S]*?<\/section>/g, hasSummary ? "$&" : "")
    .replace(/\s+/g, " ")
    .replace(/<\/span><span class="legal-heading">/g, ". ")
    .replace(/<h[1-6]\b[^>]*>/g, `\n${HEADING}`)
    .replace(/<li\b[^>]*>/g, "\n- ")
    .replace(/<\/(?:th|td)>(?=<t[hd]\b)/g, " | ")
    .replace(/<\/?(?:p|h[1-6]|li|ul|ol|div|section|header|table|caption|tr)\b[^>]*>/g, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (all, decimal, hex, name) => (name ? (NAMED[name] ?? all) : String.fromCodePoint(decimal ? Number(decimal) : parseInt(hex, 16))))
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line && line !== "-" && line !== HEADING)
    .map((line) => ({ heading: line.startsWith(HEADING), text: line.replace(HEADING, "").trim() }));
  return lines.filter(({ heading }) => heading).length >= 5 ? lines : null;
}

const itemOf = (sub) => sub.items.data[0];
/** The end of the period paid for, or of the trial. */
export const periodEnd = (sub) => Math.max(...sub.items.data.map((item) => item.current_period_end));
/** Cancelled, and still running until its end: Stripe says it either way. */
export const isEnding = (sub) => Boolean(sub.cancel_at_period_end) || sub.cancel_at != null;

/** A change to come that Stripe did not let us read: what depends on it waits for the next run. */
export const UNREAD = Symbol("unread");
/**
 * How a subscription stands, as a change of it is told: the price paid, the one to come, whether it ends. Null when it
 * is over or when the change to come is unread.
 */
export const stateOf = (sub, next = null) => (next === UNREAD || !["trialing", "active", "past_due"].includes(sub.status) ? null : [itemOf(sub).price.id, next?.price.id ?? "", isEnding(sub) ? "ending" : ""].join("|"));

/** What changed since `was`, an earlier state: the mail that tells it, or null. A cancellation has its own. */
function changeSince(was, sub, next) {
  const [price, planned, ending] = was.split("|");
  if (itemOf(sub).price.id !== price) return "changed";
  if (next && next.price.id !== planned) return "planned";
  return ending && !isEnding(sub) ? "resumed" : null;
}

/**
 * The mails a subscription is owed at `now` (whole seconds): [{ kind, stamp, mark }]. A stamp already written under
 * `vega_mail_<mark>` (its kind by default) was sent. `next`: the change to come, { price, at }, null or UNREAD. The
 * daily run may be a day late: each window is a day wider than what the terms promise.
 */
export function mailsOwed(sub, now, next = null) {
  const owed = [], end = periodEnd(sub), left = end - now;
  // Over for want of payment. One that the person cancelled was told when they did it.
  const over = sub.ended_at ?? sub.canceled_at;
  if (sub.status === "canceled" && sub.cancellation_details?.reason === "payment_failed" && now - over < 3 * DAY) owed.push({ kind: "ended", stamp: String(over) });
  if (["trialing", "active", "past_due"].includes(sub.status)) {
    // Sent in the hour; a fortnight of tries, for the terms it carries are owed.
    if (now - sub.start_date < WITHDRAWAL_DAYS * DAY) owed.push({ kind: "confirm", stamp: String(sub.start_date) });
    const state = stateOf(sub, next), was = sub.metadata?.vega_mail_state;
    const change = state && was ? changeSince(was, sub, next) : null;
    if (change) owed.push({ kind: change, stamp: state, mark: "state" });
    if (isEnding(sub)) owed.push({ kind: "cancelled", stamp: String(sub.canceled_at ?? sub.cancel_at ?? end) });
    else if (sub.status === "past_due") owed.push({ kind: "failed", stamp: String(end) });
    else if (left > 0 && sub.status === "trialing") {
      if (left <= 4 * DAY) owed.push({ kind: "ending", stamp: String(end) });
    } else if (left > 0 && next !== UNREAD) {
      // A year: 35 days before. A month: 7 days before the payment that closes each half year.
      const yearly = itemOf(sub).price.recurring.interval === "year";
      const months = Math.round((end - (sub.trial_end ?? sub.start_date)) / MONTH);
      if (yearly ? left <= 36 * DAY : left <= 8 * DAY && months > 0 && months % 6 === 0) owed.push({ kind: "renewal", stamp: String(end) });
    }
  }
  return owed.filter(({ kind, mark = kind, stamp }) => sub.metadata?.[`vega_mail_${mark}`] !== stamp);
}

const escape = (text) => text.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Where the terms this subscription accepted are read. */
export const termsUrl = (sub, site) => site + (TERMS[sub.metadata?.vega_terms] ?? TERMS.eu);

/** The language a subscriber bought in, one of ours. */
export const languageOf = (sub) => (Object.hasOwn(MAILS, sub.metadata?.vega_lang ?? "") ? sub.metadata.vega_lang : "fr");
/** How dates and amounts are written, where the language alone would give another country's way. */
const LOCALES = { en: "en-GB", pt: "pt-BR" };

/**
 * One mail, written: { subject, text, html }. `terms`: termsLines() of the terms accepted, for the confirmation.
 * `next`: the change to come, { price, at }.
 */
export function writeMail(kind, sub, { site, contact, terms = [], next = null, lang = languageOf(sub) }) {
  const copy = MAILS[lang], locale = LOCALES[lang] ?? lang;
  // The renewal is paid at the price of the plan it renews into.
  const { price } = next?.price && (kind === "planned" || kind === "renewal") ? next : itemOf(sub);
  const day = (at) => new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "Europe/Paris" }).format(at * 1000).replace(/^1 (?=\p{L})/u, lang === "fr" ? "1er " : "1 ");
  const values = {
    plan: `Agonetic Sport ${price.metadata.vega_plan === "pro" ? "Pro" : "Plus"}`,
    price: new Intl.NumberFormat(locale, { style: "currency", currency: price.currency }).format(price.unit_amount / 100),
    every: price.recurring.interval === "year" ? copy.perYear : copy.perMonth,
    date: day(kind === "planned" ? next.at : periodEnd(sub)),
    deadline: day(sub.start_date + WITHDRAWAL_DAYS * DAY),
    contact,
  };
  // A Russian date ends with a full stop of its own.
  const fill = (text) => text.replace(/\{(, [^}]+)\}/, sub.trial_end ? "$1" : "").replace(/\{(\w+)\}/g, (_, name) => values[name]).replace(/г\.\./g, "г.");
  const pays = isEnding(sub) ? [] : [sub.status === "trialing" ? copy.trial : copy.paid];
  const [subject, first] = copy[kind].map(fill);
  const more = {
    confirm: [...pays, ...(pays.length ? [copy.renews] : []), copy.withdrawal],
    ending: [copy.stop],
    renewal: [copy.stop],
    cancelled: [copy.back],
    changed: pays,
    planned: [copy.back],
    resumed: pays,
    failed: [copy.card],
    ended: [copy.again],
  }[kind].map(fill);
  const lines = [first, ...more, fill(copy.contact)];
  const links = [
    [copy.account, `${site}/compte#abonnement`],
    ...(kind === "confirm" ? [[copy.terms, termsUrl(sub, site)], [copy.withdraw, `${site}/retractation`]] : []),
  ];
  return {
    subject,
    text: [...lines, ...links.map(([name, url]) => `${name} : ${url}`), ...(terms.length ? ["* * *"] : []), ...terms.map(({ text }) => text)].join("\n\n"),
    html: `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${escape(subject)}</title></head><body style="margin:0;padding:32px 24px;font:16px/1.55 system-ui,sans-serif;color:#101820;background:#fff"><div style="max-width:560px;margin:auto">${lines
      .map((line) => `<p>${escape(line)}</p>`)
      .join("")}<p>${links.map(([name, url]) => `<a href="${url}" style="color:#101820">${escape(name)}</a>`).join("<br>")}</p>${terms.length ? `<hr style="margin:32px 0;border:0;border-top:1px solid #d5d9de">` : ""}${terms
      .map(({ heading, text }) => `<p style="font-size:14px">${heading ? `<b>${escape(text)}</b>` : escape(text)}</p>`)
      .join("")}</div></body></html>`,
  };
}

/** `send(to, mail, key)`: true once Resend took it; the key makes a second identical request count once. */
export function createMailer({ apiKey, from, fetch = globalThis.fetch, timeoutMs = 4000, pauseMs = 500 }) {
  const contact = /([^\s<>]+@[^\s<>]+)>?$/.exec(from ?? "")?.[1];
  if (!apiKey || !contact) throw new Error("a Resend key and a sender are required");
  return {
    /** The sender's address: people answer it. */
    contact,
    async send(to, mail, key) {
      const ask = () =>
        withTimeout(timeoutMs, async (signal) => {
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
      let status = await ask();
      // 409: this very mail is leaving, for the events of one purchase come together. Asked again, Resend gives its answer.
      for (let tries = 4; status === 409 && tries > 0; tries -= 1) {
        await new Promise((resolve) => setTimeout(resolve, pauseMs));
        status = await ask();
      }
      return status >= 200 && status < 300;
    },
  };
}
