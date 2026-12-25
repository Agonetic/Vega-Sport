/**
 * The signed-in state of the whole site (VI-38), with no React provider: one module store that any component reads
 * through useAccount(). Fetched in the browser after hydration, never on the server (docs/COMPTES_SITE.md, W5).
 *
 *   status  "off" (accounts off) | "unknown" (not read yet) | "signed-out" | "signed-in"
 *   user    { id, email, name } while signed in; kept in memory only, never in a URL, a log or storage
 *   level   the account's level (POST /account/session), null until known; levelFailed: that read failed
 *   sync    { state, reason? }: unavailable | idle | syncing | synced | failed | stopped
 *   purchase  after a payment (awaitPlan): null | "waiting" | "slow" | "open" | "signed-out"
 *
 * The preferences adapter (account-sync.js) is set once the person is signed in, sync is on and AccountSync.jsx
 * gives the browser's contract (both stores loaded); it is removed when the session ends.
 */
import { accountsOn, accountSyncOn } from "./account-switch.js";
import { LEVELS } from "../../../shared/plan-access.js";
import { signInHref } from "./account-links.js";
import { authClient } from "./auth-client.js";
import {
  clearHint,
  forgetConversation,
  hasHint,
  setHint,
} from "./account-hint.js";
import {
  failedReturnHref,
  hasVerifier,
  readsSession,
} from "./account-return.js";
import {
  createAccountAdapter,
  createAccountApi,
  forgetMerged,
} from "./account-sync.js";
import { paywallMode, providePass } from "./plan-access.js";
import { clearPreferences, setPreferencesSync } from "./user-preferences.js";

const initial = () => ({
  status: accountsOn() ? "unknown" : "off",
  user: null,
  session: null,
  level: null,
  levelFailed: false,
  isOnboarded: null,
  sync: { state: accountSyncOn() ? "idle" : "unavailable" },
  purchase: null,
});
let state = initial();
const SERVER_STATE = initial();
const listeners = new Set();
let reading = null,
  readLocal = null,
  current = null;
// While « Se déconnecter » or a deletion runs, the session still reads « signed in »: no new adapter may attach then,
// or its first load writes the account back into the stores just emptied (FAILURE_MODES § 78).
let leaving = false;

function set(patch) {
  state = { ...state, ...patch };
  for (const listener of listeners) {
    try {
      listener();
    } catch {}
  }
  attach();
}
export const getAccountState = () => state;
export const getServerAccountState = () => SERVER_STATE;
export function subscribeAccount(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const storage = () => {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
};

function detach() {
  if (!current) return;
  current = null;
  setPreferencesSync(null);
}

function attach() {
  if (leaving || !accountSyncOn() || state.status !== "signed-in" || !readLocal)
    return;
  const accountId = state.user.id;
  if (current?.accountId === accountId) return;
  detach();
  const api = createAccountApi();
  const adapter = createAccountAdapter({
    api,
    accountId,
    readLocal: () => (readLocal ? readLocal() : null),
    onStatus: (sync) => current?.adapter === adapter && set({ sync }),
    onSessionLost: () => refreshSession({ force: true }),
  });
  const own = { accountId, adapter, api, hinted: hasHint(storage()) };
  current = own;
  const whileSignedIn =
    (work) =>
    async (...args) => {
      if (!leftElsewhere(own)) return work(...args);
      signedOut();
      throw new Error("Signed out in another tab.");
    };
  setPreferencesSync({
    ...adapter,
    load: whileSignedIn(adapter.load),
    save: whileSignedIn(adapter.save),
  });
  readLevel(api);
}

/**
 * The tabs share the stores, and a sign-out in one of them empties the stores for all. It removes the hint first: from
 * then on nothing is read nor saved here, or the emptied stores would be saved over the account (O11).
 */
const leftElsewhere = (own = current) =>
  Boolean(own?.hinted) && !hasHint(storage());

// The other tab's sign-out, heard at once; a tab that was asleep finds out at its next save or button.
globalThis.window?.addEventListener?.("storage", () => {
  if (leftElsewhere()) signedOut();
});

/**
 * The account's level and its pass (POST /account/session), one read at a time. The pass lives here only: in memory,
 * for this account, 10 minutes. Returns { pass, level, until } or null; never throws.
 */
let held = null,
  asking = null,
  askedAt = 0;
function readLevel(api = current?.api ?? createAccountApi()) {
  const accountId = state.user?.id;
  if (asking?.accountId === accountId) return asking.answer;
  askedAt = Date.now();
  const read = { accountId };
  read.answer = api.session().then(
    (answer) => {
      if (asking === read) asking = null;
      if (state.user?.id !== accountId || state.status !== "signed-in")
        return null;
      const patch = {};
      if (Number.isInteger(answer?.level))
        Object.assign(patch, { level: answer.level, levelFailed: false });
      if (typeof answer?.isOnboarded === "boolean")
        patch.isOnboarded = answer.isOnboarded;
      held =
        typeof answer?.pass === "string" && patch.level !== undefined
          ? {
              pass: answer.pass,
              level: answer.level,
              until: (Number(answer.passExpiresAt) || 0) * 1000,
            }
          : null;
      if (Object.keys(patch).length) set(patch);
      return held;
    },
    () => {
      if (asking === read) asking = null;
      if (state.user?.id === accountId && state.level === null)
        set({ levelFailed: true });
      return null;
    },
  );
  asking = read;
  return read.answer;
}
/** The pass of the signed-in account for a reserved read, renewed half a minute before its end; `force`: at once. */
async function accountPass(force = false) {
  if (!accountSyncOn()) return null;
  if (state.status === "unknown") await refreshSession();
  if (state.status !== "signed-in") return null;
  if (!force && held && held.until - Date.now() > 30_000) return held;
  return readLevel();
}
providePass({ pass: accountPass });

/** Reads the level again: after a failure, or on return from a payment. */
export const refreshLevel = () => accountPass(true);

/**
 * A plan bought in another tab opens here once this tab is looked at again, as does one bought from this very page when
 * the browser's back button brings it back as it was. A Pro has nothing left to open and is not asked again.
 */
const LOOK_MS = 30_000;
function lookAgain(wait) {
  if (!paywallMode() || state.status !== "signed-in") return;
  if (state.level >= LEVELS.pro || Date.now() - askedAt < wait) return;
  refreshLevel();
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") lookAgain(LOOK_MS);
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) lookAgain(0);
  });
}

/**
 * Back from a payment: Stripe tells the account a second or two later. The level is read until the plan opens, also
 * when the person walks to another page meanwhile, and `purchase` says where it stands. One run at a time.
 */
let opening = null;
export function awaitPlan({ tries = 20, everyMs = 2000 } = {}) {
  opening ??= (async () => {
    set({ purchase: "waiting" });
    for (let i = 0; i < tries; i++) {
      const { status } = await refreshSession();
      // Its news is late: Stripe is asked, once in a while.
      if (i % 5 === 4) await fetchAccountBilling(true);
      if (status === "signed-out") return "signed-out";
      if (status === "signed-in" && (await refreshLevel())?.level > LEVELS.free)
        return "open";
      await new Promise((next) => setTimeout(next, everyMs));
    }
    return "slow";
  })().then((purchase) => {
    opening = null;
    set({ purchase });
    return purchase;
  });
  return opening;
}

/* This tab left for the customer portal: its return, which only names /compte, is read there (AccountParts.jsx). */
const PORTAL_KEY = "vega.portal";
export function backFromPortal() {
  try {
    const went = sessionStorage.getItem(PORTAL_KEY) !== null;
    sessionStorage.removeItem(PORTAL_KEY);
    return went;
  } catch {
    return false;
  }
}

/**
 * Leaves for the payment page (`order`: { plan, interval, locale, terms }) or the customer portal (null), there on the
 * page of a `change` ({ plan, interval }) when one is given. Returns { ok: false, code } when there is no page to go
 * to: PAYMENTS_UNAVAILABLE until payments are open, TRIAL_USED when free days were announced (`hasTrial`) and Stripe
 * would charge today. `back`: where the person comes back once signed in again, when the session has ended meanwhile
 * (another tab, another device).
 */
export async function openPayment(order, back, { change, hasTrial } = {}) {
  if (!accountSyncOn()) return { ok: false, code: "PAYMENTS_UNAVAILABLE" };
  try {
    const api = current?.api ?? createAccountApi();
    const page = await (order ? api.checkout(order) : api.portal(change));
    if (hasTrial && page.hasTrial === false)
      return { ok: false, code: "TRIAL_USED" };
    const { url } = page;
    if (new URL(url).protocol !== "https:") throw new Error("not https");
    if (!order)
      try {
        sessionStorage.setItem(PORTAL_KEY, "");
      } catch {}
    window.location.assign(url);
    return { ok: true };
  } catch (error) {
    if (
      error?.status === 401 &&
      (await refreshSession({ force: true })).status === "signed-out"
    ) {
      window.location.assign(signInHref(back));
      return { ok: true };
    }
    return { ok: false, code: error?.code ?? "PAYMENTS_FAILED" };
  }
}

/** AccountSync.jsx: the browser's contract, once both stores are loaded. Returns the undo. */
export function provideLocalPreferences(read) {
  readLocal = read;
  attach();
  return () => {
    if (readLocal === read) readLocal = null;
  };
}

function signedOut() {
  detach();
  forgetConversation();
  held = asking = null;
  set({
    status: "signed-out",
    user: null,
    session: null,
    level: null,
    levelFailed: false,
    isOnboarded: null,
    sync: { state: accountSyncOn() ? "idle" : "unavailable" },
  });
}

/**
 * Reads the session (once, unless forced). Never throws. Without the hint that this browser may hold a session
 * (account-hint.js, W6) an unforced read asks nothing: the state is « signed out » at once.
 */
export function refreshSession({ force = false } = {}) {
  if (!accountsOn()) return Promise.resolve(state);
  if (reading && !force) return reading;
  // Section 9, G5 and G6: a return from Google carries a verifier, which this read exchanges for the session.
  const here = currentPage();
  const returning = hasVerifier(here.search);
  if (!readsSession({ storage: storage(), force, search: here.search })) {
    if (state.status === "unknown") signedOut();
    return Promise.resolve(state);
  }
  reading = (async () => {
    try {
      const client = await authClient();
      const { data, error } = await client.getSession(
        force
          ? { fetchOptions: { headers: { "X-Force-Fetch": "1" } } }
          : undefined,
      );
      const user = data?.user;
      if (!(user && typeof user.id === "string") && returning)
        return failedReturn(here, error);
      if (user && typeof user.id === "string") {
        const same = state.user?.id === user.id;
        const rawSession =
          data?.session && typeof data.session === "object"
            ? data.session
            : null;
        const session = rawSession
          ? {
              id: typeof rawSession.id === "string" ? rawSession.id : "",
              token:
                typeof rawSession.token === "string" ? rawSession.token : "",
            }
          : null;
        setHint(storage());
        set({
          status: "signed-in",
          user: {
            id: user.id,
            email: typeof user.email === "string" ? user.email : "",
            name: typeof user.name === "string" ? user.name : "",
          },
          session,
          ...(same
            ? {}
            : { level: null, levelFailed: false, isOnboarded: null }),
        });
      } else {
        clearHint(storage());
        signedOut();
      }
    } catch (thrown) {
      // A refused verifier comes back as a thrown HTTP error (@neon/auth's createHttpResponseError).
      if (returning) return failedReturn(here, thrown);
      // Neon out of reach: shown signed out, nothing removed from the stores.
      if (state.status === "unknown") signedOut();
    }
    return state;
  })();
  return reading;
}

/** The page's path and query, or an empty page outside a browser. */
function currentPage() {
  try {
    const { pathname, search } = globalThis.window?.location ?? {};
    return {
      pathname: typeof pathname === "string" ? pathname : "/",
      search: typeof search === "string" ? search : "",
    };
  } catch {
    return { pathname: "/", search: "" };
  }
}

/** G5: the return opened no session: /connexion says so (the address replaced, not pushed). Never throws. */
function failedReturn(here, failure) {
  if (state.status === "unknown") signedOut();
  try {
    globalThis.window?.location.replace(failedReturnHref(here, failure));
  } catch {}
  return state;
}

/** After a sign-in or a sign-up on /connexion, and when /connexion opens (it always reads, W6). */
export const sessionChanged = () => refreshSession({ force: true });

/** Just before leaving for Google: the page that comes back reads the session. */
export const expectSession = () => setHint(storage());

/**
 * « Se déconnecter » (docs/COMPTES_SITE.md, O1 to O3): the last save first; when it fails, { ok: false,
 * unsaved: true } and nothing else happens, unless `force`. Then the sync is removed, the stores emptied (when they
 * were the account's) and Neon's session ended.
 */
export async function signOut({ force = false } = {}) {
  const accountId = state.user?.id;
  if (current && !force && !leftElsewhere()) {
    const contract = readLocal?.();
    if (contract) {
      const { ok } = await current.adapter.flush(contract);
      if (!ok) return { ok: false, unsaved: true };
    }
  }
  const synced = accountSyncOn();
  leaving = true;
  try {
    detach();
    clearHint(storage()); // before the stores: the other tabs stop saving at it
    if (synced && accountId && clearPreferences())
      forgetMerged(storage(), accountId);
    try {
      const client = await authClient();
      await client.signOut();
    } catch {}
    signedOut();
  } finally {
    leaving = false;
  }
  return { ok: true };
}

/** « Exporter mes données »: the export's JSON, or a thrown AccountApiError. */
export const exportAccount = () =>
  (current?.api ?? createAccountApi()).exportData();

/** Reads the account's live billing & grant status (/api/account/billing; `fresh`: from Stripe), or null when it could not be read. */
export async function fetchAccountBilling(fresh) {
  if (!accountSyncOn() || state.status !== "signed-in") return null;
  try {
    return await (current?.api ?? createAccountApi()).getBilling(fresh);
  } catch {
    return null;
  }
}

/** The questions the account may still ask ({ level, plan, left }), or null when that could not be read. */
export async function fetchAssistant() {
  if (!accountSyncOn() || state.status !== "signed-in") return null;
  try {
    return await (current?.api ?? createAccountApi()).getAssistant();
  } catch {
    return null;
  }
}

/** Updates the user's display name via Better Auth (POST /api/auth/update-user) and updates local state. */
export async function updateAccountName(name) {
  const cleaned = typeof name === "string" ? name.trim().slice(0, 80) : "";
  try {
    const client = await authClient();
    if (!client?.updateUser) return { ok: false, error: null };
    const { error } = await client.updateUser({ name: cleaned });
    if (error) return { ok: false, error };
    if (state.user) set({ user: { ...state.user, name: cleaned } });
    return { ok: true, name: cleaned };
  } catch (error) {
    return { ok: false, error };
  }
}

/**
 * Marks account onboarding completed in AWS RDS (VI-178, docs/COMPTES_SITE.md section 11).
 * When `savePreferences` is true (user clicked « Terminer » with selections), flushes the current
 * preference contract before marking `is_onboarded = true` so selections survive an immediate reload.
 * Returns { ok: true } or { ok: false, error }. Never throws.
 */
export async function completeOnboarding({
  savePreferences = false,
  contract = null,
} = {}) {
  const active = current;
  if (leftElsewhere()) {
    signedOut();
    return { ok: false, error: null };
  }
  if (savePreferences && active) {
    const payload = contract ?? readLocal?.();
    if (payload) {
      const saved = await active.adapter.flush(payload);
      if (!saved.ok) return { ok: false, error: saved.error };
    }
  }
  try {
    await (active?.api ?? createAccountApi()).completeOnboarding();
  } catch (error) {
    return { ok: false, error };
  }
  if (!active || current?.adapter === active.adapter)
    set({ isOnboarded: true });
  return { ok: true };
}

/** « Supprimer mon compte »: { ok } or { ok: false, error } (an AccountApiError). Success signs out. */
export async function eraseAccount() {
  const accountId = state.user?.id;
  try {
    await (current?.api ?? createAccountApi()).erase();
  } catch (error) {
    // Found at Stripe and written on the account just now: the page then shows where to cancel it.
    if (error?.code === "SUBSCRIPTION_ACTIVE") refreshLevel();
    return { ok: false, error };
  }
  leaving = true;
  try {
    detach();
    clearHint(storage());
    if (accountId && clearPreferences()) forgetMerged(storage(), accountId);
    try {
      const client = await authClient();
      await client.signOut();
    } catch {}
    signedOut();
  } finally {
    leaving = false;
  }
  return { ok: true };
}
