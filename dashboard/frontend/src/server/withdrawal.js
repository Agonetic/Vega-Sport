/**
 * POST /api/retractation: the online withdrawal from a subscription (docs/COMPTES_SITE.md section 15). The statement
 * counts from the moment it arrives, so it is always recorded, signed in or not:
 *   - signed in, for one's own account: the account API stops the subscription and refunds at once;
 *   - otherwise a person does it. An address typed in a form proves nothing, so it never stops a subscription alone.
 * Either way the team is told, and the sender gets a receipt with the time. Both e-mails go through Resend, with the
 * variables of feedback.js. Nothing is kept here, and no address is logged. Tests: tests/withdrawal.test.mjs.
 */
import { DEFAULT_LANGUAGE, normalizeLanguage } from "../i18n/config.js";
import { withdrawalCopy } from "../i18n/subscription-server.js";
import { handleAccountRequest } from "./account-proxy.js";
import {
  RATE_MAX_PER_IP,
  RATE_WINDOW_MS,
  RESEND_ENDPOINT,
  clientIp,
  decideFeedbackRequest,
  delivery,
  readBounded,
} from "./feedback.js";

const EMAIL = /^[^\s@<>",;:/]{1,64}@[^\s@<>",;:/]+\.[^\s@<>",;:/]{2,}$/;
// A name and nothing else: the receipt goes to an address nobody has verified, and must carry no message of the sender's,
// nor a telephone number.
const NAME =
  /^(?!(?:.*\p{N}){5})[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N} '’.,_()&-]{0,79}$/u;
/** « site.com » typed as a name is no link in the receipt: mail applications make one out of a bare domain. */
const unlinked = (name) => name.replace(/\.(?=\S)/g, ".\u2060");
/** The account API talks to Stripe several times over: longer than the relay's own patience. */
const STOP_TIMEOUT = 25_000;
const OUTCOMES = new Set(["done", "late", "none"]);
/** The day before the month, as the whole site writes a date. */
const LOCALES = { en: "en-GB", pt: "pt-BR" };
const STATUS = {
  INVALID_REQUEST: 400,
  BODY_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  NOT_SENT: 502,
};
const HEADERS = {
  "content-type": "application/json; charset=utf-8",
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};
const answer = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: HEADERS });
const refuse = (code, fields) =>
  answer({ ok: false, error: { code, fields } }, STATUS[code]);

// Its own count: a rush of feedback must not shut the one door the law asks to keep open.
const attempts = new Map();
function isTooMany(ip, now) {
  for (const [key, times] of attempts)
    if (now - times.at(-1) >= RATE_WINDOW_MS) attempts.delete(key);
  const recent = (attempts.get(ip) ?? []).filter(
    (at) => now - at < RATE_WINDOW_MS,
  );
  if (recent.length >= RATE_MAX_PER_IP) return true;
  attempts.set(ip, [...recent, now]);
  return false;
}
export const __resetWithdrawalsForTests = () => attempts.clear();

function read(body) {
  const line = (value) =>
    typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  const statement = {
    name: line(body?.name),
    account: line(body?.account).toLowerCase(),
    receipt: line(body?.receipt),
    isOwn: body?.own === true,
    lang: normalizeLanguage(body?.lang) || DEFAULT_LANGUAGE,
  };
  const isEmail = (text) => text.length <= 254 && EMAIL.test(text);
  const wrong = [
    !NAME.test(statement.name) && "name",
    !isEmail(statement.account) && "account",
    !isEmail(statement.receipt) && "receipt",
  ].filter(Boolean);
  return { ...statement, wrong };
}

/**
 * Stops the subscription of the signed-in account: { outcome, refunded, paid, currency, again, email }, or "manual"
 * when it could not (`isUnsure`: nobody knows whether it did).
 */
async function stop(request, account) {
  try {
    const response = await handleAccountRequest(
      new Request(new URL("/api/account/withdrawal", request.url), {
        method: "POST",
        headers: {
          cookie: request.headers.get("cookie") || "",
          "content-type": "application/json",
          "sec-fetch-site": "same-origin",
        },
      }),
      { timeoutMs: STOP_TIMEOUT, ...account },
    );
    const result = await response.json();
    if (response.ok && OUTCOMES.has(result?.outcome)) return result;
    console.error("[withdrawal] left to a person", {
      status: response.status,
      code: result?.error?.code,
    });
    return { outcome: "manual", isUnsure: response.status >= 500 };
  } catch (error) {
    console.error("[withdrawal] left to a person", { name: error?.name });
    return { outcome: "manual", isUnsure: true };
  }
}

/** What the team reads of the sender: only what the account's server said, never what the page claims. */
function identity({ outcome, email }, subscriber) {
  if (outcome === "manual")
    return "non vérifié, s'assurer de l'identité avant d'arrêter l'abonnement";
  return !email || email === subscriber
    ? "oui"
    : `oui, mais avec l'adresse ${email}`;
}

/** `account`: the options of handleAccountRequest. */
export async function handleWithdrawal(
  request,
  {
    env = process.env,
    fetch: send = globalThis.fetch,
    account,
    now = Date.now,
  } = {},
) {
  const decision = decideFeedbackRequest(request);
  if (decision.refuse) return decision.refuse;
  const text = await readBounded(request);
  if (text === null) return refuse("BODY_TOO_LARGE");
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return refuse("INVALID_REQUEST");
  }
  const statement = read(body);
  if (statement.wrong.length || body?.website)
    return refuse("INVALID_REQUEST", statement.wrong);
  const at = new Date(now());
  if (isTooMany(clientIp(request), at.getTime())) return refuse("RATE_LIMITED");

  const { account: subscriber, receipt, lang } = statement;
  const name = unlinked(statement.name);
  const result = statement.isOwn
    ? await stop(request, account)
    : { outcome: "manual" };
  const { outcome, refunded = 0, paid, currency = "eur", again } = result;

  const copy = withdrawalCopy(lang);
  const locale = LOCALES[lang] ?? lang;
  const amount =
    refunded > 0
      ? new Intl.NumberFormat(locale, {
          style: "currency",
          currency: currency.toUpperCase(),
        }).format(refunded / 100)
      : null;
  const date = new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeStyle: "long",
    timeZone: "Europe/Paris",
  }).format(at);
  const next = {
    done: [
      again ? copy.again : copy.done,
      amount
        ? copy.refunded.replace("{amount}", amount)
        : paid === 0 && copy.free,
    ]
      .filter(Boolean)
      .join(" "),
    late: copy.late,
    none: copy.none,
    manual: copy.byHand,
  }[outcome];

  const config = delivery(env);
  const mail = async (message) => {
    const response = await send(RESEND_ENDPOINT, {
      method: "POST",
      headers: {
        authorization: `Bearer ${config.apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({ from: config.from, ...message }),
      signal: AbortSignal.timeout(8000),
    });
    if (!response.ok) throw new Error(`Resend ${response.status}`);
  };
  const [subject, thanks, receivedOn, keep] = copy.mail;
  const [team, sender] = await Promise.allSettled(
    config
      ? [
          mail({
            to: config.recipients,
            reply_to: receipt,
            subject: `[Agonetic Sport] Rétractation ${outcome === "done" ? "faite" : "à traiter à la main"}`,
            text: [
              `Reçue le ${at.toISOString()}`,
              `Nom : ${name}`,
              `E-mail de l'abonnement : ${subscriber}`,
              `Accusé de réception envoyé à : ${receipt}`,
              `Compte connecté : ${identity(result, subscriber)}`,
              `Résultat : ${outcome}${again ? " (déjà faite avant)" : ""}${amount ? `, ${amount} remboursés` : ""}`,
              ...(result.isUnsure
                ? [
                    "L'arrêt automatique n'a pas été confirmé : regarder d'abord dans Stripe si l'abonnement est déjà arrêté et remboursé.",
                  ]
                : []),
              ...(outcome === "done"
                ? []
                : [
                    "Délai légal pour rembourser : 14 jours après la réception.",
                  ]),
            ].join("\n"),
          }),
          mail({
            to: [receipt],
            subject,
            text: [
              thanks,
              "",
              copy.statement,
              `${copy.name} : ${name}`,
              `${copy.account} : ${subscriber}`,
              `${receivedOn} ${date}`,
              "",
              next,
              "",
              keep,
              "",
              "Agonetic Sport",
            ].join("\n"),
          }),
        ]
      : [
          Promise.reject(new Error("no mail")),
          Promise.reject(new Error("no mail")),
        ],
  );
  for (const { reason } of [team, sender])
    if (reason)
      console.error("[withdrawal] not mailed", { why: reason.message });
  // Neither done nor told to anyone: it must be sent again.
  if (outcome !== "done" && team.status === "rejected")
    return refuse("NOT_SENT");
  return answer({
    ok: true,
    isLate: outcome === "late",
    received:
      sender.status === "fulfilled"
        ? copy.received.replace("{at}", date).replace("{email}", receipt)
        : copy.noReceipt.replace("{at}", date),
    next,
  });
}
