import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { React, compile, renderToStaticMarkup } from "./support/render-component.mjs";
import {
  DEFAULT_HOME_STATE,
  normalizeHomeState,
  encodeHomeState,
  decodeHomeState,
  homeBootstrapGuardScript,
  readBrowserHomeState,
  browserHomeBootstrapMatches,
  mirrorHomeState,
} from "../dashboard/frontend/src/services/home-bootstrap-preferences.js";
const id = (prefix, n) => `${prefix}_${String(n).padStart(6, "0")}`;
const SITE = "2026/2027";
// The home the server makes for a cookie and an address (src/server/home-bootstrap.js).
function served(cookie = "", search = "") {
  const state = decodeHomeState(cookie.slice("vega.home.v1=".length)) || normalizeHomeState({});
  if (state.clientOnly) return { homeReady: false, state: normalizeHomeState({}), resources: { manifest: { defaultSeason: SITE } } };
  state.season = new URLSearchParams(search).get("season") || state.season || SITE;
  return { homeReady: true, state, resources: { manifest: { defaultSeason: SITE } } };
}
function guard({
  cookie = "",
  preferences = null,
  research = null,
  pages = null,
  search = "",
  made = served(cookie, search),
} = {}) {
  const dataset = {};
  const values = {
    "orion.preferences.v1": preferences,
    "statarena.research.v1": research,
  };
  vm.runInNewContext(homeBootstrapGuardScript(made), {
    document: { cookie, documentElement: { dataset } },
    localStorage: { getItem: (k) => values[k] },
    sessionStorage: { getItem: () => pages },
    location: { search },
    URLSearchParams,
  });
  return dataset.homeBootstrapMismatch;
}
test("normalizes canonical state, bounds personal ids and preserves explicit overflow signal", () => {
  const teams = Array.from({ length: 102 }, (_, i) => id("t", 101 - i));
  const state = normalizeHomeState({
    preferences: {
      focus: "all",
      favoriteLeagueIds: [id("l", 2), id("l", 1), id("l", 2)],
    },
    season: "2026/2027",
    personalTeams: teams,
  });
  assert.deepEqual(state.preferences.favoriteLeagueIds, [
    id("l", 1),
    id("l", 2),
  ]);
  assert.equal(state.personalTeams.length, 100);
  assert.equal(state.personalTeams[0], id("t", 0));
  assert.deepEqual(
    normalizeHomeState({
      preferences: {
        favoriteLeagueIds: Array.from({ length: 201 }, (_, i) => id("l", i)),
      },
    }),
    { clientOnly: true },
  );
  assert.deepEqual(decodeHomeState(encodeHomeState(state)), state);
  assert.deepEqual(
    decodeHomeState(
      encodeHomeState({
        preferences: {
          favoriteLeagueIds: Array.from({ length: 201 }, (_, i) => id("l", i)),
        },
      }),
    ),
    { clientOnly: true },
  );
  assert.equal(decodeHomeState("%broken"), null);
});
test("guard matches actual local preference and research selections, with URL season override", () => {
  assert.equal(guard(), undefined);
  const research = {
    version: 1,
    lists: [
      {
        id: "main",
        entries: [
          { kind: "clubs", id: id("t", 1) },
          { kind: "players", id: id("p", 2) },
        ],
      },
    ],
  };
  const preferences = { focus: "all", onboardingComplete: true };
  const state = {
    preferences,
    season: "2026/2027",
    personalTeams: [id("t", 1)],
    personalPlayers: [id("p", 2)],
  };
  const cookie = `vega.home.v1=${encodeHomeState(state)}`;
  assert.equal(
    guard({
      cookie,
      preferences: JSON.stringify(preferences),
      research: JSON.stringify(research),
      pages: JSON.stringify({ "/": "2026/2027" }),
    }),
    undefined,
  );
  assert.equal(
    guard({
      cookie,
      preferences: JSON.stringify(preferences),
      research: JSON.stringify(research),
      pages: JSON.stringify({ "/": "2025/2026" }),
    }),
    "true",
  );
  assert.equal(
    guard({
      cookie,
      preferences: JSON.stringify(preferences),
      research: JSON.stringify(research),
      pages: JSON.stringify({ "/": "2025/2026" }),
      search: "?season=2026%2F2027",
    }),
    undefined,
  );
  assert.equal(guard({ preferences: JSON.stringify(preferences) }), "true");
  assert.equal(guard({ preferences: "{" }), "true");
});

test("annual seasons survive cookie and browser bootstrap comparison", () => {
  const state = normalizeHomeState({ season: "2026" });
  assert.equal(decodeHomeState(encodeHomeState(state)).season, "2026");
  globalThis.window = { location: { search: "?season=2026" } };
  globalThis.localStorage = { getItem: () => null };
  globalThis.sessionStorage = {
    getItem: () => JSON.stringify({ "/": "2025" }),
  };
  assert.equal(readBrowserHomeState().season, "2025");
  assert.equal(
    browserHomeBootstrapMatches(state, { defaultSeason: "2024" }),
    true,
  );
  assert.equal(
    browserHomeBootstrapMatches(
      { ...state, season: "2025" },
      { defaultSeason: "2024" },
    ),
    false,
  );
  delete globalThis.window;
  delete globalThis.localStorage;
  delete globalThis.sessionStorage;
});

// The visitor's country (VI-48): their choice is one more preference (orion.preferences.v1 homeCountry),
// mirrored in the home cookie so that the server picks the same matches. Failure modes and expected outcomes:
//  H1 The choice is lost between the browser and the cookie → normalized, encoded and decoded unchanged ("BRA",
//     "none"); absent → "" (no choice), so every cookie written before VI-48 still matches its browser.
//  H2 A malformed choice ("bra", "BR", 12, an object) poisons the whole state (clientOnly) → it is dropped to "",
//     the rest of the state kept.
//  H3 The guard script misses a changed choice → a browser whose saved choice differs from the cookie's is a
//     mismatch (the server's cards would follow another country); the same choice matches.
test("H1–H3 the home country choice: normalized, kept by the cookie, compared by the guard", () => {
  assert.equal(normalizeHomeState({}).preferences.homeCountry, "");
  assert.equal(normalizeHomeState({ preferences: { homeCountry: "BRA" } }).preferences.homeCountry, "BRA");
  assert.equal(normalizeHomeState({ preferences: { homeCountry: "none" } }).preferences.homeCountry, "none");
  for (const bad of ["bra", "BR", 12, { code: "BRA" }, "INT-2"]) {
    const state = normalizeHomeState({ preferences: { homeCountry: bad, focus: "all" } });
    assert.equal(state.clientOnly, undefined, JSON.stringify(bad));
    assert.equal(state.preferences.homeCountry, "");
    assert.equal(state.preferences.focus, "all");
  }
  const state = normalizeHomeState({ preferences: { homeCountry: "BRA" }, season: "2026/2027" });
  assert.deepEqual(decodeHomeState(encodeHomeState(state)), state);
  const cookie = `vega.home.v1=${encodeHomeState(state)}`;
  assert.equal(guard({ cookie, preferences: JSON.stringify({ homeCountry: "BRA" }), pages: JSON.stringify({ "/": "2026/2027" }) }), undefined);
  assert.equal(guard({ cookie, preferences: JSON.stringify({ homeCountry: "FRA" }), pages: JSON.stringify({ "/": "2026/2027" }) }), "true");
  // A cookie written before VI-48 (no homeCountry) and a browser without a choice still match.
  const before = `vega.home.v1=${encodeURIComponent(JSON.stringify({ v: 1, state: { preferences: { focus: "europe", defaultSeason: "", favoriteLeagueIds: [], onboardingComplete: false }, season: "", personalTeams: [], personalPlayers: [] } }))}`;
  assert.equal(guard({ cookie: before, preferences: JSON.stringify({ focus: "europe" }) }), undefined);
});

// The returning visitor (25 December 2026). Their cookie names the season of the last home, the site's when they chose
// none, and a new tab remembers none: the guard compared the two, saw a difference and masked the right home until the
// page had started (5.5 s on a slow phone instead of 1.7 s). Failure modes and expected outcomes:
//  RH-1 The site's own season is taken for a choice → a new tab, with the cookie of any age, shows the server's home.
//  RH-2 A home that is not the visitor's shows, then changes under their eyes → masked from the first byte: another
//       season (remembered by the tab, or left in the cookie by another one), other competitions, another country,
//       « importance », other favourites, unreadable storage.
//  RH-3 The page is older than the cookie (kept by the browser, or a choice made since in another tab) → the guard
//       compares what the home was made for, not the cookie: masked.
//  RH-4 The guard and the page, once started, disagree: the home is masked late, or shown then hidden → same answer.
//  RH-5 A chosen « location », which changes nothing, and the shared home made without a choice → not masked.
//  RH-6 From 186 favourites the cookie said « too much » and the server made no home → 100 clubs, 100 players and 200
//       competitions (the site's limits) fit; a cookie written before stays read; the code before this one, given a new
//       cookie (a return to an older release), sees no favourites: the guard masks, nothing wrong is shown.
//  RH-7 A star given on another page left the cookie as it was, so the next home was the old one → the cookie follows
//       any choice, on any page. Someone who has chosen nothing gets no cookie from it.
//  RH-8 The guard runs after the home it masks, or on pages without one → it is in the two home pages, before the home.
//  RH-9 A link to « all competitions » opened by someone who keeps Europe → the shared home (Europe's matches) was shown,
//       then taken away for every competition's: it is masked. A link that shows the same home masks nothing.
const leagues = (...n) => n.map((i) => id("l", i));
const list = (entries) => JSON.stringify({ version: 1, lists: [{ id: "main", entries }] });
const stars = (clubs, players) => [
  ...Array.from({ length: clubs }, (_, i) => ({ kind: "clubs", id: id("t", i) })),
  ...Array.from({ length: players }, (_, i) => ({ kind: "players", id: id("p", i) })),
];
const cookieOf = (state) => `vega.home.v1=${encodeHomeState(state)}`;
/** The cookie as it was written until 25 December 2026: whole ids, in lists. */
const olderCookieOf = (state) => `vega.home.v1=${encodeURIComponent(JSON.stringify({ v: 1, state: normalizeHomeState(state) }))}`;

test("RH-1 a returning visitor who chose no season sees the server's home, in a new tab as in the same one", () => {
  for (const cookie of [cookieOf({ season: SITE }), olderCookieOf({ season: SITE }), cookieOf({}), ""])
    for (const pages of [null, JSON.stringify({ "/": SITE }), JSON.stringify({ "/joueurs": "2024/2025" })])
      assert.equal(guard({ cookie, pages }), undefined, `${cookie} ${pages}`);
  // With their favourites and competitions too.
  const state = { preferences: { onboardingComplete: true, favoriteLeagueIds: leagues(1, 2) }, season: SITE, personalTeams: [id("t", 0)] };
  for (const cookie of [cookieOf(state), olderCookieOf(state)])
    assert.equal(guard({ cookie, preferences: JSON.stringify(state.preferences), research: list(stars(1, 0)) }), undefined);
});

test("RH-2 a home made for another choice is masked from the first byte", () => {
  const cookie = cookieOf({ season: SITE });
  assert.equal(guard({ cookie, pages: JSON.stringify({ "/": "2024/2025" }) }), "true", "the tab is on a past season");
  assert.equal(guard({ cookie: cookieOf({ season: "2024/2025" }) }), "true", "another tab left a past season in the cookie");
  assert.equal(guard({ cookie: cookieOf({ season: "2024/2025" }), pages: JSON.stringify({ "/": "2024/2025" }) }), undefined);
  for (const preferences of [
    { favoriteLeagueIds: leagues(1) },
    { focus: "all", onboardingComplete: true },
    { homeCountry: "BRA" },
    { homePriority: "importance" },
  ])
    assert.equal(guard({ cookie, preferences: JSON.stringify(preferences) }), "true", JSON.stringify(preferences));
  assert.equal(guard({ cookie, research: list(stars(1, 0)) }), "true", "a club starred since");
  assert.equal(guard({ cookie, research: "{" }), "true", "unreadable storage");
});

test("RH-3 an older page is compared with what it was made for, not with the cookie", () => {
  const preferences = { favoriteLeagueIds: leagues(1) };
  const now = { cookie: cookieOf({ preferences, season: SITE }), preferences: JSON.stringify(preferences) };
  assert.equal(guard(now), undefined);
  assert.equal(guard({ ...now, made: served() }), "true");
});

test("RH-4 the guard answers what the page answers once started", () => {
  const states = [
    {},
    { season: SITE },
    { season: "2024/2025" },
    { preferences: { favoriteLeagueIds: leagues(1, 2) } },
    { preferences: { homeCountry: "none", homePriority: "location" } },
    { preferences: { homePriority: "importance", onboardingComplete: true } },
    { preferences: { focus: "all", onboardingComplete: true }, personalTeams: [id("t", 0)] },
    { personalTeams: [id("t", 0)], personalPlayers: [id("p", 0)] },
  ];
  let masked = 0;
  try {
    for (const server of states)
      for (const browser of states)
        for (const search of ["", "?season=2024%2F2025"]) {
          const made = served(cookieOf(server), search);
          const stored = {
            preferences: JSON.stringify(browser.preferences || {}),
            research: list([
              ...(browser.personalTeams || []).map((entry) => ({ kind: "clubs", id: entry })),
              ...(browser.personalPlayers || []).map((entry) => ({ kind: "players", id: entry })),
            ]),
            pages: JSON.stringify(browser.season ? { "/": browser.season } : {}),
          };
          globalThis.window = { location: { search } };
          globalThis.localStorage = { getItem: (key) => (key === "orion.preferences.v1" ? stored.preferences : stored.research) };
          globalThis.sessionStorage = { getItem: () => stored.pages };
          const started = browserHomeBootstrapMatches(made.state, made.resources.manifest);
          assert.equal(guard({ ...stored, search, made }), started ? undefined : "true", JSON.stringify([server, browser, search]));
          if (!started) masked++;
        }
  } finally {
    delete globalThis.window;
    delete globalThis.localStorage;
    delete globalThis.sessionStorage;
  }
  assert.ok(masked > 40 && masked < 120, `${masked} of 128 masked`);
});

test("RH-5 « location » chosen or not is the same home", () => {
  assert.equal(guard({ preferences: JSON.stringify({ homePriority: "location" }) }), undefined);
});

test("RH-9 the competitions named by the address decide, as on the page", () => {
  // The proxy gives the shared home, made for nobody, to a cookie without a personal choice.
  const europe = JSON.stringify({ focus: "europe", onboardingComplete: true });
  const every = JSON.stringify({ focus: "all", onboardingComplete: true });
  const link = (search, preferences, cookie = "") => guard({ search, preferences, made: served(cookie, search) });
  assert.equal(link("?focus=all", europe), "true", "Europe's home, then every competition's");
  assert.equal(link("?focus=all", null), undefined, "nothing chosen yet: Europe's matches on both sides");
  assert.equal(link("?focus=europe", europe), undefined);
  assert.equal(link("", europe), undefined);
  assert.equal(link("?focus=elsewhere", europe), undefined, "neither the server nor the page follows it");
  const kept = cookieOf({ preferences: JSON.parse(every), season: SITE });
  for (const search of ["", "?focus=all", "?focus=europe"]) assert.equal(link(search, every, kept), undefined, search);
});

test("RH-6 the cookie holds the site's limits, and is read across releases", () => {
  for (const n of [0, 1, 50, 186, 200, 500]) {
    const state = normalizeHomeState({
      preferences: { favoriteLeagueIds: leagues(1), homeCountry: "FRA" },
      season: SITE,
      personalTeams: stars(n / 2, 0).map((x) => x.id),
      personalPlayers: stars(0, n - n / 2).map((x) => x.id),
    });
    const value = encodeHomeState(state);
    assert.ok(value.length <= 3500, `${n}: ${value.length}`);
    assert.deepEqual(decodeHomeState(value), state, `${n} favourites`);
    assert.equal(guard({ cookie: `vega.home.v1=${value}`, preferences: JSON.stringify(state.preferences), research: list(stars(n / 2, n - n / 2)) }), undefined);
    // Written before the short form.
    assert.deepEqual(decodeHomeState(olderCookieOf(state).slice("vega.home.v1=".length)), state);
  }
  const full = normalizeHomeState({
    preferences: { favoriteLeagueIds: Array.from({ length: 200 }, (_, i) => id("l", i)) },
    personalTeams: stars(100, 0).map((x) => x.id),
    personalPlayers: stars(0, 100).map((x) => x.id),
  });
  assert.deepEqual(decodeHomeState(encodeHomeState(full)), full);
  // Vega's own ids.
  const own = normalizeHomeState({ personalTeams: ["t_v0000001", id("t", 1)], personalPlayers: ["p_v0000002"] });
  assert.deepEqual(decodeHomeState(encodeHomeState(own)), own);
  // A damaged id is refused, as before.
  assert.deepEqual(decodeHomeState(encodeURIComponent(JSON.stringify({ v: 1, state: { personalTeams: "abc" } }))), { clientOnly: true });
  // The reading of the release before: `normalizeHomeState` on the cookie's own state.
  const before = normalizeHomeState(JSON.parse(decodeURIComponent(encodeHomeState(full))).state);
  assert.deepEqual(before, normalizeHomeState({}));
});

test("RH-7 the cookie follows a choice made on any page, and none is given to who has chosen nothing", async () => {
  const stored = new Map();
  const ready = { preferencesReady: true, preferences: {}, season: "" };
  const { default: PreferencesSync } = await compile("components/PreferencesSync.jsx", {
    react: { useEffect: (run) => void run(), useRef: (value) => ({ current: value }) },
    "../hooks/FootballContext.jsx": { useFootballData: () => ready },
    "../hooks/ResearchContext.jsx": { useResearch: () => ({ ready: true, data: {} }) },
    "../services/user-preferences.js": { connectPreferences: () => () => {}, preferencesChanged() {}, toContract() {}, fromContract() {} },
    "../services/local-preferences.js": {},
    "../services/fantasy-squads.js": {},
    "../services/home-bootstrap-preferences.js": { mirrorHomeState, readBrowserHomeState },
  });
  try {
    globalThis.window = { setTimeout: () => 0, clearTimeout() {}, location: { search: "" } };
    globalThis.document = { cookie: "", addEventListener() {}, visibilityState: "visible" };
    globalThis.location = { protocol: "https:" };
    globalThis.localStorage = { getItem: (key) => stored.get(key) ?? null };
    globalThis.sessionStorage = { getItem: () => null };
    PreferencesSync();
    assert.equal(document.cookie, "", "nothing chosen");
    stored.set("statarena.research.v1", list(stars(1, 1)));
    PreferencesSync();
    const cookie = document.cookie.split(";")[0];
    assert.equal(guard({ cookie, research: stored.get("statarena.research.v1") }), undefined);
    assert.deepEqual(decodeHomeState(cookie.slice("vega.home.v1=".length)).personalTeams, [id("t", 0)]);
    stored.clear();
    PreferencesSync();
    assert.equal(guard({ cookie: document.cookie.split(";")[0] }), undefined, "the last star taken back");
  } finally {
    for (const name of ["window", "document", "location", "localStorage", "sessionStorage"]) delete globalThis[name];
  }
});

test("RH-8 the guard comes just before the server's home, and only with one", async () => {
  const made = served(cookieOf({ season: SITE }));
  globalThis.React = React; // the pages do not import it
  for (const file of ["home/[country]/page.jsx", "home-dynamic/page.jsx"]) {
    let bootstrap = made;
    const up = file.startsWith("home/") ? "../../../../../../" : "../../../../../";
    const { default: Page } = await compile(`../app/(locale)/loc/[lang]/${file}`, {
      "next/headers": { cookies: async () => new Map(), headers: async () => new Map() },
      [`${up}src/views/OverviewPage.jsx`]: { __esModule: true, default: () => React.createElement("main", { "data-server-home": true }) },
      [`${up.slice(3)}providers.jsx`]: { __esModule: true, default: ({ children }) => children },
      [`${up}src/server/home-bootstrap.js`]: { prepareHomeBootstrap: async () => bootstrap },
      [`${up}src/services/home-bootstrap-preferences.js`]: { HOME_STATE_COOKIE: "vega.home.v1", decodeHomeState, homeBootstrapGuardScript },
      [`${up}src/server/seo.js`]: { safeJsonLd: JSON.stringify, websiteJsonLd: () => ({}) },
      [`${up}src/i18n/config.js`]: await import("../dashboard/frontend/src/i18n/config.js"),
      [`${up}src/i18n/engine.js`]: {},
    });
    const draw = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ lang: "fr", country: "FR" }), searchParams: Promise.resolve({}) }));
    const html = await draw();
    const at = html.indexOf(homeBootstrapGuardScript(made));
    assert.ok(at > 0 && at < html.indexOf("<main"), file);
    for (bootstrap of [null, { ...made, homeReady: false }]) assert.ok(!(await draw()).includes("homeBootstrapMismatch"), file);
  }
  delete globalThis.React;
});
