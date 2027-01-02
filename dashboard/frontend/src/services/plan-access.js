/**
 * What the visitor's plan opens (VI-38, docs/COMPTES_SITE.md section 14). The grid is dashboard/shared/plan-access.js.
 *
 * One switch, the build's NEXT_PUBLIC_VEGA_PAYWALL (account-switch.js, from the server's VEGA_PAYWALL):
 *   ""         off: every block is open and nothing below does anything
 *   "on"       the account's level decides, and a reserved read carries the account's pass
 *   "preview"  a build to look at the plans, never production: ?plan=visitor|free|plus|pro|founder plays a plan. The
 *              lock is the site's only (the API is the public one), and without ?plan= every block is open
 *
 * The site hides; the gate at the edge (infra/aws/api.yaml, EdgeGate) and src/server/reserved-analyses.js protect.
 */
import { subscribeTo } from "./browser-state.js";
import {
  FEATURES,
  LEVELS,
  freeUntil,
  levelOfRead,
} from "../../../shared/plan-access.js";

export const PLANS_PATH = "/offres";
export const PASS_HEADER = "X-Vega-Pass";
const ROLES = { visitor: 0, ...LEVELS, founder: 4 };

// Written out in full so the bundler replaces it.
export const paywallMode = () => process.env.NEXT_PUBLIC_VEGA_PAYWALL || "";

/** The plan that opens a feature: "plus" or "pro". */
export const planOf = (feature) =>
  FEATURES[feature].level >= LEVELS.pro ? "pro" : "plus";

/* The plan played by a preview build: undefined before it is read, null when none is asked. */
const PLAYED = "vega-plan-preview";
let played;
const listeners = new Set();
export const subscribePlayed = subscribeTo(listeners);
export function playedPlan() {
  if (played === undefined && typeof window !== "undefined") {
    const asked = new URLSearchParams(window.location.search).get("plan");
    let kept = null;
    try {
      if (Object.hasOwn(ROLES, asked || ""))
        sessionStorage.setItem(PLAYED, asked);
      kept = sessionStorage.getItem(PLAYED);
    } catch {}
    played = Object.hasOwn(ROLES, kept || "") ? kept : null;
  }
  return played;
}
export function playPlan(name) {
  played = Object.hasOwn(ROLES, name || "") ? name : null;
  try {
    if (played) sessionStorage.setItem(PLAYED, played);
    else sessionStorage.removeItem(PLAYED);
  } catch {}
  for (const listener of listeners) listener();
}

/* The page whose lock led to the plans: offered again once the plan is open (PlanChoice.jsx). */
const LOCKED_PAGE_KEY = "vega.locked-page";
export function keepLockedPage() {
  try {
    const { pathname, search, hash } = window.location;
    sessionStorage.setItem(LOCKED_PAGE_KEY, pathname + search + hash);
  } catch {}
}
export function lockedPage() {
  try {
    return sessionStorage.getItem(LOCKED_PAGE_KEY);
  } catch {
    return null;
  }
}

/**
 * The visitor's level: a number, null while it is not known, or "error" when the accounts do not answer. `plan`, the
 * played one, has no default: undefined is what the server and the first client render pass, and means "not known".
 */
export function levelNow(account, mode, plan) {
  if (!mode) return ROLES.founder;
  if (mode === "preview")
    return plan === undefined ? null : plan ? ROLES[plan] : ROLES.founder;
  if (account.status === "off" || account.status === "signed-out") return 0;
  if (account.status !== "signed-in") return null;
  if (account.level !== null) return account.level;
  return account.levelFailed ? "error" : null;
}
/**
 * "open" | "pending" | "locked" | "error" for a feature of the grid. `match`: the one the page is about; `weekly`: the
 * one a free account opened this week. Open to all for a while (`free` in the grid), it waits for no plan.
 */
export function accessTo(feature, level, { match, weekly, now } = {}) {
  if (level === null) return "pending";
  if (freeUntil(FEATURES[feature], now)) return "open";
  if (level === "error") return "error";
  const { level: wanted, weekly: byMatch } = FEATURES[feature];
  const own = byMatch && level === 1 && Boolean(match) && weekly === match;
  return level >= wanted || own ? "open" : "locked";
}

/* The match a preview build opened as a free account, in the place of the account's own. */
const PLAYED_MATCH = "vega-plan-preview-match";
export function playedMatch() {
  try {
    return sessionStorage.getItem(PLAYED_MATCH);
  } catch {
    return null;
  }
}
export function playMatch(id) {
  try {
    sessionStorage.setItem(PLAYED_MATCH, id);
  } catch {}
  for (const listener of listeners) listener();
}
/** What a pass opens: the level's reads, and what is under the match it names. */
const opens = (held, level, input) =>
  held.level >= level ||
  (level === LEVELS.plus &&
    Boolean(held.match) &&
    new RegExp(`/api/matches/${held.match}/`).test(String(input)));

/** Set by account-state.js: { pass(force) } gives the account's pass, or null without one. */
let account = null;
export const providePass = (source) => {
  account = source;
};
export class PlanRequired extends Error {
  constructor(level) {
    super("Offre insuffisante.");
    this.code = "PLAN_REQUIRED";
    this.minimumLevel = level;
  }
}

/**
 * A read of the public API. A public one goes as it is. A reserved one is not sent without the right level; it carries
 * the pass, renewed once when the gate refuses it (expired, or a plan that changed meanwhile). Open to all for a while,
 * it goes as a public one; a gate that refuses it all the same (older than the site, or past the hour) gets the pass.
 */
export async function readWithPlan(input, options, send) {
  const mode = paywallMode();
  const level = mode ? levelOfRead(input, Infinity) : 0;
  if (!level) return send(options);
  if (!levelOfRead(input)) {
    const response = await send(options);
    if (response.status !== 401 && response.status !== 403) return response;
    await response.body?.cancel().catch(() => {});
  }
  if (mode === "preview") {
    const played = { level: levelNow(null, mode, playedPlan()) };
    if (played.level === LEVELS.free) played.match = playedMatch();
    if (!opens(played, level, input)) throw new PlanRequired(level);
    return send(options);
  }
  const ask = async (force) => {
    const held = await account?.pass(force);
    if (!held || !opens(held, level, input)) throw new PlanRequired(level);
    const headers = new Headers(options?.headers);
    headers.set(PASS_HEADER, held.pass);
    return send({ ...options, headers });
  };
  const response = await ask(false);
  if (response.status !== 401 && response.status !== 403) return response;
  await response.body?.cancel().catch(() => {});
  return ask(true);
}
