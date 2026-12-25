// Two tabs of one browser, one account (docs/COMPTES_SITE.md, O11). The tabs share the stores and the session. Found on
// 24 December 2026: « Se déconnecter » emptied the stores first and ended the session after; the other tab, still
// signed in, received the empty stores and saved them a second later. With the session's end slow or failed, the
// account lost its lists, its leagues and its followed clubs.
//  T1 A sign-out removes the hint, then empties the stores, then ends the session.
//  T2 The session's end is slow, or fails: the other tab is signed out at once and saves nothing.
//  T3 The other tab did not hear it (asleep, or kept for « back »): its next change saves nothing either.
//  T4 Both tabs signed in: a change made in one still reaches the account.
//  T5 A browser that cannot keep the hint: the sync goes on as before.
//  T7 A page just opened, the session not known yet: a star chosen then stays, and reaches the account.
//  T6 The tab that was asleep is the one to press « Se déconnecter », or to finish the welcome: the same.
// Each tab runs its own copy of the site's modules; localStorage, the account API and Neon's client are the test's.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

const SRC = new URL("../dashboard/frontend/src/", import.meta.url).href;
const HINT = "vega.account.hint.v1",
  LISTS = "test.lists";

// The tab's name follows its imports, so that no module is shared. Neon's client is replaced.
registerHooks({
  resolve(specifier, context, next) {
    const found = next(specifier, context);
    const tab = context.parentURL?.startsWith(SRC) ? new URL(context.parentURL).search : "";
    return tab && found.url.startsWith(SRC) ? { ...found, url: found.url + tab } : found;
  },
  load(url, context, next) {
    if (!url.startsWith(`${SRC}services/auth-client.js`)) return next(url, context);
    return { format: "module", shortCircuit: true, source: "export const authClient = async () => globalThis.testNeon;" };
  },
});

process.env.NEXT_PUBLIC_VEGA_ACCOUNTS = "1";
process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC = "1";

const settle = async () => {
  for (let turn = 0; turn < 30; turn++) await new Promise((resolve) => setImmediate(resolve));
};
let visit = 0;
// What the tab that signs out saves before it leaves (O1): the one save expected.
const OWN_LAST_SAVE = [["t_cluba", "t_clubb"]];

/** A browser signed in to an account that holds two lists' clubs, with two tabs open. */
async function open(t, { keepsHint = true } = {}) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const kept = new Map(),
    log = [],
    tabs = {};
  let writer = null;
  const heard = (key) => {
    for (const tab of Object.values(tabs)) if (tab.name !== writer && tab.isAwake) for (const listen of tab.listeners) listen({ key });
  };
  globalThis.localStorage = {
    getItem: (key) => kept.get(key) ?? null,
    setItem(key, value) {
      if (key === HINT && !keepsHint) throw new Error("full");
      if (kept.get(key) === String(value)) return;
      kept.set(key, String(value));
      heard(key);
    },
    removeItem(key) {
      if (!kept.delete(key)) return;
      if (key === HINT) log.push("hint removed");
      heard(key);
    },
  };
  const account = { lists: ["t_cluba", "t_clubb"], revision: 1, session: true, saves: [] };
  const { validateContract } = await import(`${SRC}services/user-preferences.js`);
  const asContract = (ids) => validateContract({ v: 1, lists: ids.length ? [{ id: "main", name: "Ma sélection", entries: ids.map((id) => ({ id, kind: "clubs", name: id, season: "", imageUrl: "" })) }] : [] });
  const idsOf = (contract) => contract.lists.flatMap((list) => list.entries.map(({ id }) => id));
  const answer = (status, body) => ({ ok: status < 400, status, json: async () => body });
  globalThis.fetch = async (path, { method, body, headers }) => {
    if (!account.session) return answer(401, { error: { code: "SESSION_REQUIRED" } });
    if (path === "/api/account/session") return answer(200, { level: 1, isOnboarded: true });
    if (method === "GET") return answer(200, { contract: asContract(account.lists), revision: account.revision });
    if (headers["if-match"] && Number(headers["if-match"]) !== account.revision) return answer(409, { revision: account.revision, error: { code: "STALE" } });
    account.lists = idsOf(JSON.parse(body));
    account.saves.push(account.lists);
    return answer(200, { revision: ++account.revision });
  };
  const end = { slow: null, fails: false };
  globalThis.testNeon = {
    getSession: async () => ({ data: account.session ? { user: { id: "person-1" } } : null }),
    async signOut() {
      log.push("session ended");
      if (end.slow) await end.slow;
      if (end.fails) throw new Error("network");
      account.session = false;
    },
  };
  kept.set(LISTS, "[]");
  const mount = async (name, before) => {
    const tab = (tabs[name] = { name, isAwake: true, listeners: [] });
    // One `window` per tab: only its listeners matter here, and they are added while the modules load.
    globalThis.window = { document: {}, location: { pathname: "/", search: "" }, sessionStorage: { removeItem() {} }, addEventListener: (type, listen) => type === "storage" && tab.listeners.push(listen) };
    const query = `?tab=${name}${visit}`;
    const state = await import(`${SRC}services/account-state.js${query}`);
    const preferences = await import(`${SRC}services/user-preferences.js${query}`);
    const as = (work) => ((writer = name), work());
    preferences.connectPreferences({
      read: () => asContract(JSON.parse(kept.get(LISTS))),
      write: (contract) =>
        as(() => {
          if (!idsOf(contract).length) log.push("stores emptied");
          localStorage.setItem(LISTS, JSON.stringify(idsOf(contract)));
        }),
    });
    tab.listeners.push(({ key }) => key === LISTS && preferences.preferencesChanged());
    state.provideLocalPreferences(preferences.currentContract);
    before?.((ids) => as(() => (localStorage.setItem(LISTS, JSON.stringify(ids)), preferences.preferencesChanged())));
    await state.refreshSession({ force: true });
    await settle();
    return Object.assign(tab, {
      state,
      follow: (id) => as(() => (localStorage.setItem(LISTS, JSON.stringify([...JSON.parse(kept.get(LISTS)), id])), preferences.preferencesChanged())),
      leave: () => as(() => state.signOut()),
    });
  };
  visit += 1;
  const a = await mount("a"),
    b = await mount("b");
  // The first sign-in on this browser writes the merge once: counted from here.
  log.length = account.saves.length = 0;
  const second = async () => {
    t.mock.timers.tick(1000);
    await settle();
  };
  return { a, b, account, end, kept, log, mount, second };
}

test("T1 the hint goes first, then the stores, then the session", async (t) => {
  const { a, account, log, kept } = await open(t);
  assert.deepEqual(JSON.parse(kept.get(LISTS)), ["t_cluba", "t_clubb"], "the account's lists are in the browser");
  await a.leave();
  assert.deepEqual(log, ["hint removed", "stores emptied", "session ended"]);
  assert.equal(a.state.getAccountState().status, "signed-out");
  assert.deepEqual(account.lists, ["t_cluba", "t_clubb"]);
});

for (const [name, setUp] of [
  ["slow", (end) => (end.slow = new Promise(() => {}))],
  ["failed", (end) => (end.fails = true)],
])
  test(`T2 the session's end ${name}: the other tab is signed out and saves nothing`, async (t) => {
    const { a, b, account, end, second, kept } = await open(t);
    setUp(end);
    void a.leave();
    await settle();
    assert.equal(b.state.getAccountState().status, "signed-out");
    await second();
    await second();
    assert.deepEqual(account.saves, OWN_LAST_SAVE);
    assert.equal(kept.get(LISTS), "[]", "nothing comes back into the browser either");
  });

test("T3 a tab that was asleep: its next change saves nothing and it reads as signed out", async (t) => {
  const { a, b, account, end, kept, second } = await open(t);
  end.fails = true;
  b.isAwake = false;
  await a.leave();
  assert.equal(b.state.getAccountState().status, "signed-in");
  b.isAwake = true;
  b.follow("t_clubc");
  await second();
  assert.deepEqual(account.saves, OWN_LAST_SAVE);
  assert.equal(b.state.getAccountState().status, "signed-out");
  assert.equal(kept.has("vega.account.unsent.v1"), false);
});

test("T4 both tabs signed in: a change still reaches the account", async (t) => {
  const { b, account, second } = await open(t);
  b.follow("t_clubc");
  await second();
  assert.deepEqual(account.lists, ["t_cluba", "t_clubb", "t_clubc"]);
  assert.equal(b.state.getAccountState().status, "signed-in");
});

test("T5 a browser that cannot keep the hint: the sync goes on", async (t) => {
  const { b, account, second } = await open(t, { keepsHint: false });
  b.follow("t_clubc");
  await second();
  assert.deepEqual(account.lists, ["t_cluba", "t_clubb", "t_clubc"]);
  assert.equal(b.state.getAccountState().status, "signed-in");
});

for (const [name, press, said] of [
  ["« Se déconnecter »", (tab) => tab.leave(), { ok: true }],
  ["the welcome's « Terminer »", (tab) => tab.state.completeOnboarding({ savePreferences: true }), { ok: false, error: null }],
])
  test(`T6 a tab that was asleep: ${name} saves nothing either`, async (t) => {
    const { a, b, account, end, second } = await open(t);
    end.fails = true;
    b.isAwake = false;
    await a.leave();
    b.isAwake = true;
    assert.deepEqual(await press(b), said);
    await second();
    assert.deepEqual(account.saves, OWN_LAST_SAVE);
    assert.deepEqual(account.lists, ["t_cluba", "t_clubb"]);
    assert.equal(b.state.getAccountState().status, "signed-out");
  });

test("T7 a star chosen before the session is known stays, and what another device did too", async (t) => {
  const { a, b, account, kept, mount, second } = await open(t);
  a.isAwake = b.isAwake = false;
  account.lists = ["t_clubb", "t_phone"]; // t_cluba taken off there, t_phone added
  account.revision++;
  await mount("c", (follow) => follow(["t_cluba", "t_clubb", "t_new"]));
  assert.deepEqual(JSON.parse(kept.get(LISTS)), ["t_clubb", "t_phone", "t_new"]);
  await second();
  assert.deepEqual(account.lists, ["t_clubb", "t_phone", "t_new"]);
});
