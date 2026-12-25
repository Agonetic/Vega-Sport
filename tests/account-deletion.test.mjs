// A deletion the account API refuses because a subscription still renews (docs/COMPTES_SITE.md, O8; backend/account,
// X11). The API has just read that subscription at Stripe and written it on the account: the page reads its level
// again, and shows the way to cancel it instead of a dead end.
import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";

registerHooks({
  load: (url, context, next) =>
    url.endsWith("/services/auth-client.js")
      ? { format: "module", shortCircuit: true, source: 'export const authClient = async () => ({ getSession: async () => ({ data: { user: { id: "person-1" } } }) });' }
      : next(url, context),
});
process.env.NEXT_PUBLIC_VEGA_ACCOUNTS = "1";
process.env.NEXT_PUBLIC_VEGA_ACCOUNT_SYNC = "1";

test("O8 refused for a subscription the page did not know: the level is read again", async () => {
  let level = 1;
  globalThis.fetch = async (path, { method }) => {
    const isRefused = method === "DELETE";
    if (isRefused) level = 2;
    return { ok: !isRefused, status: isRefused ? 409 : 200, json: async () => (isRefused ? { error: { code: "SUBSCRIPTION_ACTIVE" } } : { level, isOnboarded: true }) };
  };
  const { eraseAccount, getAccountState, refreshLevel, refreshSession } = await import("../dashboard/frontend/src/services/account-state.js");
  await refreshSession({ force: true });
  await refreshLevel();
  assert.equal(getAccountState().level, 1);
  const { ok, error } = await eraseAccount();
  assert.deepEqual([ok, error.code], [false, "SUBSCRIPTION_ACTIVE"]);
  await new Promise(setImmediate);
  assert.deepEqual([getAccountState().status, getAccountState().level], ["signed-in", 2]);
});
