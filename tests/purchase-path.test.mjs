// The way to a paid plan and back (docs/COMPTES_SITE.md sections 14 and 15): what the account says of each state of a
// subscription, and the links that must lead back to the order. The names below are built at run time, so the static
// check of the keys (tests/i18n-public-parity.test.mjs) does not see them.
import assert from "node:assert/strict";
import test from "node:test";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";
import { signInHref } from "../dashboard/frontend/src/services/account-links.js";
import { resolveBillingView } from "../dashboard/frontend/src/services/account-page.js";
import { keepLockedPage, lockedPage } from "../dashboard/frontend/src/services/plan-access.js";

const NOW = Date.parse("2026-12-24T10:00:00Z");
const account = (level, subscription, grant = null) => ({
  level,
  now: NOW,
  billing: {
    level,
    grant,
    hasStripeCustomer: Boolean(subscription),
    portalAvailable: Boolean(subscription),
    hasActiveSubscription: Boolean(subscription) && subscription.status !== "canceled",
    subscription: subscription && {
      subscriptionId: "sub_1",
      level,
      currentPeriodEnd: "2027-01-10T10:00:00Z",
      cancelAtPeriodEnd: false,
      ...subscription,
    },
  },
});
const STATES = [
  account(1, null),
  account(2, { status: "trialing" }),
  account(2, { status: "active" }),
  account(3, { status: "active", cancelAtPeriodEnd: true }),
  account(3, { status: "past_due" }),
  account(1, { status: "canceled", level: 2, currentPeriodEnd: "2026-12-01T10:00:00Z" }),
  account(3, null, { level: 3, reason: "essai", grantedAt: "2026-12-01T00:00:00Z" }),
  account(4, null, { level: 4, reason: "fondateur", grantedAt: "2026-12-01T00:00:00Z" }),
];

test("A1 every state of a subscription reads in words, in every language", async () => {
  const views = STATES.map(resolveBillingView);
  assert.deepEqual(
    [...new Set(views.map((view) => view.bannerKind).filter(Boolean))].sort(),
    ["canceling", "past_due", "trialing"],
  );
  for (const lang of SUPPORTED_LANGUAGES) {
    const { default: extra } = await import(`../dashboard/frontend/src/i18n/messages-extra/${lang}.js`);
    for (const { status, planKey, bannerKind } of views) {
      const keys = [`status.${status}`, `planDesc.${planKey}`];
      if (bannerKind) keys.push(...["title", "copy", "copyWithDate"].map((part) => `banner.${bannerKind}.${part}`));
      for (const key of keys) assert.ok(extra[`account.billing.${key}`], `${lang} account.billing.${key}`);
      if (bannerKind && bannerKind !== "past_due") assert.match(extra[`account.billing.banner.${bannerKind}.copyWithDate`], /\{date\}/);
    }
  }
});

test("A1b the price paid, the change to come, a late renewal and an unpaid subscription are told apart", () => {
  const paid = { status: "active", amount: 19900, interval: "year" };
  const yearly = resolveBillingView(account(3, paid));
  assert.deepEqual([yearly.price.amount, yearly.price.interval, yearly.next], [19900, "year", null]);
  const next = { level: 2, amount: 699, interval: "month" };
  assert.deepEqual(resolveBillingView(account(3, { ...paid, next })).next, next);
  // An account API that does not say the price yet: nothing invented.
  assert.equal(resolveBillingView(account(3, { status: "active" })).price, null);
  // Renewed, the news not in yet: the plan is still open, and no past date is given for the renewal.
  const late = resolveBillingView(account(3, { ...paid, currentPeriodEnd: "2026-12-24T09:00:00Z" }));
  assert.deepEqual([late.status, late.hasActiveSubscription, late.periodEnd], ["active", true, null]);
  // Withdrawn from in mid-month: it has not « ended on » a day still to come.
  assert.equal(resolveBillingView(account(1, { status: "canceled" })).periodEnd, null);
  const unpaid = account(1, { ...paid, status: "unpaid" });
  unpaid.billing.hasActiveSubscription = false;
  const view = resolveBillingView(unpaid);
  assert.deepEqual([view.status, view.bannerKind, view.hasActiveSubscription], ["past_due", "past_due", false]);
});

test("A2 a plan chosen signed out opens on the account's creation and comes back to that plan and period", () => {
  const next = "/offres?offre=pro&periode=year";
  const href = new URL(signInHref(next, { create: true }), "https://site.example");
  assert.equal(href.pathname, "/connexion");
  assert.equal(href.searchParams.get("mode"), "creer");
  assert.equal(href.searchParams.get("next"), next);
  assert.equal(signInHref("/", { create: true }), "/connexion?mode=creer");
  assert.equal(signInHref("/"), "/connexion");
  // A tab of a page is in its hash.
  assert.equal(
    new URL(signInHref("/joueurs?id=p_1#profil"), "https://site.example").searchParams.get("next"),
    "/joueurs?id=p_1#profil",
  );
});

test("A3 the page whose lock led to the plans is kept with its query and its tab; a closed storage breaks nothing", (t) => {
  t.after(() => {
    delete globalThis.window;
    delete globalThis.sessionStorage;
  });
  assert.equal(lockedPage(), null);
  assert.doesNotThrow(keepLockedPage);
  const kept = new Map();
  globalThis.window = { location: { pathname: "/clubs", search: "?id=t_1", hash: "#style" } };
  globalThis.sessionStorage = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => kept.set(key, value) };
  keepLockedPage();
  assert.equal(lockedPage(), "/clubs?id=t_1#style");
});
