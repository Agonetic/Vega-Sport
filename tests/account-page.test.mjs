// The account page « Lettre » (VI-38, docs/COMPTES_SITE.md section 10). Written before
// dashboard/frontend/src/services/account-page.js:
//  C2 the password row: Better Auth's listAccounts() answer → true (a credential account), false (none), null (unknown).
//  C3 the sync line: said only when the sync fails, is stopped or unavailable.
//  F11 the three tabs, and the addresses of the six former ones.
import test from "node:test";
import assert from "node:assert/strict";
import {
  ACCOUNT_TABS,
  AI_CONNECTIONS,
  authProviders,
  effectiveNotifications,
  hasPassword,
  hashForTab,
  normalizeSessions,
  parseSessionAgent,
  resolveAccountTarget,
  resolveBillingView,
} from "../dashboard/frontend/src/services/account-page.js";
import { localizeSyncNote } from "../dashboard/frontend/src/i18n/domain.js";
import fr from "../dashboard/frontend/src/i18n/messages/fr.js";

const syncNote = (sync, syncOn) => localizeSyncNote(sync, syncOn, (key) => fr[key]);

test("C2 a credential account has a password; Google alone has none", () => {
  assert.equal(
    hasPassword({ data: [{ providerId: "credential", accountId: "x" }] }),
    true,
  );
  assert.equal(
    hasPassword({
      data: [{ providerId: "google" }, { providerId: "credential" }],
    }),
    true,
  );
  assert.equal(hasPassword({ data: [{ providerId: "google" }] }), false);
  assert.equal(hasPassword({ data: [] }), false);
});

test("C2 an error, a missing or a strange answer is unknown: the row stays hidden", () => {
  for (const answer of [
    undefined,
    null,
    {},
    { error: { status: 500 } },
    { data: null, error: { status: 401 } },
    { data: "credential" },
    { data: { providerId: "credential" } },
    "x",
  ])
    assert.equal(hasPassword(answer), null, JSON.stringify(answer));
  assert.equal(
    hasPassword({ data: [null, 3, { providerId: "credential" }] }),
    true,
  );
});

test("C3 nothing is said while the sync works or is about to", () => {
  for (const state of ["idle", "syncing", "synced", "something-new", undefined])
    assert.equal(syncNote({ state }, true), null, String(state));
  assert.equal(syncNote(null, true), null);
});

test("C3 a failing, stopped or unavailable sync is said, with its reason", () => {
  assert.deepEqual(
    syncNote({ state: "failed", reason: "Serveur injoignable." }, true),
    {
      state: "failed",
      text: "Synchronisation en échec",
      detail: "Serveur injoignable. Nouvel essai au prochain changement.",
    },
  );
  assert.deepEqual(syncNote({ state: "failed" }, true), {
    state: "failed",
    text: "Synchronisation en échec",
    detail: "Nouvel essai au prochain changement.",
  });
  assert.deepEqual(
    syncNote(
      { state: "stopped", reason: "Version de préférences non reconnue : 2." },
      true,
    ),
    {
      state: "stopped",
      text: "Synchronisation arrêtée",
      detail: "Version de préférences non reconnue : 2.",
    },
  );
  assert.deepEqual(syncNote({ state: "unavailable" }, true), {
    state: "unavailable",
    text: "Synchronisation indisponible",
    detail: undefined,
  });
});

test("C3 without the account API the sync is unavailable, whatever the state says (W2)", () => {
  for (const state of ["idle", "synced", "failed"])
    assert.equal(
      syncNote({ state }, false)?.text,
      "Synchronisation indisponible",
    );
});

test("settings tabs and legacy/new hash anchors resolve cleanly", () => {
  assert.deepEqual(
    ACCOUNT_TABS.map((t) => t.id),
    ["follow", "fantasy", "settings"],
  );
  const at = (hash) => resolveAccountTarget(hash);
  assert.deepEqual(at(""), { tab: "follow", anchor: null });
  assert.deepEqual(at("favoris"), { tab: "follow", anchor: "favoris" });
  assert.deepEqual(at("#fantasy"), { tab: "fantasy", anchor: null });
  // F11: the six former tabs, by their address and their name.
  assert.deepEqual(at("#parametres"), {
    tab: "settings",
    anchor: "parametres",
  });
  for (const [hashes, anchor] of [
    [["#securite", "security"], "securite"],
    [["#abonnement", "billing"], "abonnement"],
    [["#notifications"], "notifications"],
    [["#assistants", "ai"], "assistants"],
    [["#donnees"], "donnees"],
  ])
    for (const hash of hashes)
      assert.deepEqual(at(hash), { tab: "settings", anchor }, hash);
  assert.deepEqual(at("unknown"), { tab: "follow", anchor: null });
  assert.equal(hashForTab("follow"), "");
  assert.equal(hashForTab("fantasy"), "#fantasy");
  assert.equal(hashForTab("settings"), "#parametres");
});

test("authProviders extracts deduplicated providers alongside password flag", () => {
  assert.deepEqual(
    authProviders({
      data: [
        { providerId: "credential" },
        { providerId: "Google" },
        { providerId: "google" },
      ],
    }),
    {
      hasPassword: true,
      providers: ["credential", "google"],
    },
  );
  assert.deepEqual(authProviders({ data: [{ providerId: "google" }] }), {
    hasPassword: false,
    providers: ["google"],
  });
  assert.deepEqual(authProviders({ error: { status: 500 } }), {
    hasPassword: null,
    providers: [],
  });
});

test("parseSessionAgent and normalizeSessions classify devices and sort active sessions", () => {
  assert.deepEqual(
    parseSessionAgent(
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
    ),
    {
      os: "macOS",
      browser: "Chrome",
      device: "desktop",
      label: "macOS, Chrome",
    },
  );
  assert.deepEqual(
    parseSessionAgent(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 Version/18.1 Mobile/15E148 Safari/604.1",
    ),
    { os: "iOS", browser: "Safari", device: "mobile", label: "iOS, Safari" },
  );
  assert.deepEqual(
    parseSessionAgent(
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
    ),
    {
      os: "Windows",
      browser: "Edge",
      device: "desktop",
      label: "Windows, Edge",
    },
  );
  assert.deepEqual(parseSessionAgent(""), {
    os: "",
    browser: "",
    device: "desktop",
    label: "",
  });

  const normalized = normalizeSessions(
    {
      data: [
        {
          id: "s1",
          token: "tok-old",
          userAgent:
            "Mozilla/5.0 (X11; Linux x86_64; rv:130.0) Gecko/20100101 Firefox/130.0",
          updatedAt: "2026-12-01T10:00:00Z",
        },
        {
          id: "s2",
          token: "tok-cur",
          userAgent:
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/131.0 Safari/537.36",
          updatedAt: "2026-12-07T08:00:00Z",
        },
        {
          id: "s3",
          token: "tok-new",
          userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Safari/604.1",
          updatedAt: "2026-12-06T12:00:00Z",
        },
      ],
    },
    { id: "s2", token: "tok-cur" },
  );
  assert.equal(normalized.error, false);
  assert.equal(normalized.current.id, "s2");
  assert.equal(normalized.current.parsed.label, "macOS, Chrome");
  assert.deepEqual(
    normalized.others.map((s) => s.id),
    ["s3", "s1"],
  );
  assert.equal(normalizeSessions({ error: { status: 500 } }).error, true);
});

test("resolveBillingView derives plan, trial countdown, canceling banner, and founder grant states", () => {
  const now = Date.parse("2026-12-07T10:00:00Z");

  const free = resolveBillingView({ level: 1, billing: null, now });
  assert.equal(free.planKey, "free");
  assert.equal(free.status, "free");
  assert.equal(free.hasActiveSubscription, false);
  assert.equal(free.bannerKind, null);

  const cancelingTrial = resolveBillingView({
    level: 3,
    now,
    billing: {
      level: 3,
      hasStripeCustomer: true,
      hasActiveSubscription: true,
      portalAvailable: true,
      grant: null,
      subscription: {
        subscriptionId: "sub_1",
        level: 3,
        status: "trialing",
        currentPeriodEnd: "2026-12-14T10:00:00Z",
        cancelAtPeriodEnd: true,
      },
    },
  });
  assert.equal(cancelingTrial.planKey, "pro");
  assert.equal(cancelingTrial.status, "canceling");
  assert.equal(cancelingTrial.bannerKind, "canceling");
  assert.equal(cancelingTrial.hasActiveSubscription, true);
  assert.equal(cancelingTrial.portalAvailable, true);

  const founder = resolveBillingView({
    level: 4,
    now,
    billing: {
      level: 4,
      hasStripeCustomer: false,
      hasActiveSubscription: false,
      grant: {
        level: 4,
        reason: "fondateur (hugo)",
        grantedAt: "2026-11-25T00:00:00Z",
      },
      subscription: null,
      portalAvailable: false,
    },
  });
  assert.equal(founder.planKey, "founder");
  assert.equal(founder.status, "founder");
  assert.equal(founder.hasActiveSubscription, false);
});

test("effectiveNotifications computes accurate delivery summaries across combinations", () => {
  assert.equal(
    effectiveNotifications({
      prefs: null,
      devicePushEnabled: false,
      followedClubsCount: 0,
    }).matchReports,
    "no_teams",
  );
  assert.equal(
    effectiveNotifications({
      prefs: { matchReports: { push: true, email: false } },
      devicePushEnabled: false,
      followedClubsCount: 2,
    }).matchReports,
    "push_needs_device",
  );
  assert.equal(
    effectiveNotifications({
      prefs: { matchReports: { push: true, email: false } },
      devicePushEnabled: true,
      followedClubsCount: 2,
    }).matchReports,
    "push",
  );
  assert.equal(
    effectiveNotifications({
      prefs: { matchReports: { push: true, email: true } },
      devicePushEnabled: true,
      followedClubsCount: 1,
    }).matchReports,
    "push_and_email",
  );
  assert.equal(
    effectiveNotifications({
      prefs: { matchReports: { push: false, email: true } },
      devicePushEnabled: false,
      followedClubsCount: 1,
    }).matchReports,
    "email",
  );
  assert.equal(
    effectiveNotifications({
      prefs: {
        matchReports: { push: false, email: false },
        newsletter: { email: true },
      },
      devicePushEnabled: true,
      followedClubsCount: 1,
    }).newsletter,
    "email",
  );
  assert.equal(
    effectiveNotifications({
      prefs: null,
      devicePushEnabled: true,
      followedClubsCount: 0,
      fantasyCount: 0,
    }).fantasyDeadline,
    "no_fantasy",
  );
  assert.equal(
    effectiveNotifications({
      prefs: { fantasyDeadline: { push: true, email: true } },
      devicePushEnabled: true,
      followedClubsCount: 0,
      fantasyCount: 1,
    }).fantasyDeadline,
    "push_and_email",
  );
  assert.ok(AI_CONNECTIONS.length >= 2);
});
