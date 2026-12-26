export const HOME_STATE_COOKIE = "vega.home.v1";
export const DEFAULT_HOME_STATE = Object.freeze({
  preferences: Object.freeze({
    focus: "europe",
    defaultSeason: "",
    favoriteLeagueIds: Object.freeze([]),
    onboardingComplete: false,
    homeCountry: "",
    homePriority: "",
  }),
  season: "",
  personalTeams: Object.freeze([]),
  personalPlayers: Object.freeze([]),
});

// Return clientOnly when a valid, bounded representation cannot preserve intent.
export function normalizeHomeState(input) {
  const fallback = {
    preferences: {
      focus: "europe",
      defaultSeason: "",
      favoriteLeagueIds: [],
      onboardingComplete: false,
      homeCountry: "",
      homePriority: "",
    },
    season: "",
    personalTeams: [],
    personalPlayers: [],
  };
  if (!input || typeof input !== "object" || Array.isArray(input))
    return fallback;
  const p =
    input.preferences && typeof input.preferences === "object"
      ? input.preferences
      : {};
  const season = (value) =>
    typeof value === "string" && /^\d{4}(?:\/\d{4})?$/.test(value) ? value : "";
  const collect = (value, pattern, max, truncate = false) => {
    if (!Array.isArray(value)) return [];
    if (value.some((id) => typeof id !== "string" || !pattern.test(id)))
      return null;
    const ids = [...new Set(value)].sort();
    return ids.length > max && !truncate ? null : ids.slice(0, max);
  };
  const favoriteLeagueIds = collect(
    p.favoriteLeagueIds,
    /^l_(?:[A-Za-z0-9]{6}|v\d{7})$/,
    200,
  );
  const personalTeams = collect(
    input.personalTeams,
    /^t_(?:[A-Za-z0-9]{6}|v\d{7})$/,
    100,
    true,
  );
  const personalPlayers = collect(
    input.personalPlayers,
    /^p_(?:[A-Za-z0-9]{6}|v\d{7})$/,
    100,
    true,
  );
  if (
    !favoriteLeagueIds ||
    !personalTeams ||
    !personalPlayers ||
    (p.defaultSeason && !season(p.defaultSeason)) ||
    (input.season && !season(input.season))
  )
    return { clientOnly: true };
  return {
    preferences: {
      focus: p.focus === "all" ? "all" : "europe",
      defaultSeason: season(p.defaultSeason),
      favoriteLeagueIds,
      onboardingComplete: p.onboardingComplete === true,
      // The visitor's country (VI-48): a base country code, "none", or "" (no choice). A malformed one is no choice.
      homeCountry:
        typeof p.homeCountry === "string" &&
        /^(?:[A-Z]{3}|none)$/.test(p.homeCountry)
          ? p.homeCountry
          : "",
      homePriority:
        p.homePriority === "location" || p.homePriority === "importance"
          ? p.homePriority
          : "",
    },
    season: season(input.season),
    personalTeams,
    personalPlayers,
  };
}
// The ids travel without their kind, joined by dots: as JSON, 186 favourites filled the cookie and its owner had no
// server home at all. The code before this form reads them as none, and its guard then masks the home.
export function encodeHomeState(value) {
  const state = normalizeHomeState(value);
  const short = (ids) => ids.map((id) => id.slice(2)).join(".");
  const result = encodeURIComponent(
    JSON.stringify(
      state.clientOnly
        ? { v: 1, clientOnly: true }
        : {
            v: 1,
            state: {
              ...state,
              preferences: {
                ...state.preferences,
                favoriteLeagueIds: short(state.preferences.favoriteLeagueIds),
              },
              personalTeams: short(state.personalTeams),
              personalPlayers: short(state.personalPlayers),
            },
          },
    ),
  );
  return result.length <= 3500
    ? result
    : encodeURIComponent(JSON.stringify({ v: 1, clientOnly: true }));
}
export function decodeHomeState(value) {
  // A list of whole ids: a cookie written before the short form.
  const whole = (ids, kind) =>
    typeof ids === "string"
      ? ids
          .split(".")
          .filter(Boolean)
          .map((id) => `${kind}_${id}`)
      : ids;
  try {
    const data = JSON.parse(decodeURIComponent(value));
    if (!data || data.v !== 1) return null;
    if (data.clientOnly === true) return { clientOnly: true };
    const state = data.state;
    if (!state || typeof state !== "object" || Array.isArray(state))
      return null;
    return normalizeHomeState({
      ...state,
      preferences: {
        ...state.preferences,
        favoriteLeagueIds: whole(state.preferences?.favoriteLeagueIds, "l"),
      },
      personalTeams: whole(state.personalTeams, "t"),
      personalPlayers: whole(state.personalPlayers, "p"),
    });
  } catch {
    return null;
  }
}
export function mirrorHomeState(state) {
  if (typeof document === "undefined") return;
  const value = encodeHomeState(state);
  // Nothing chosen and no cookie yet: the server's own home is already the right one.
  if (
    value === encodeHomeState(DEFAULT_HOME_STATE) &&
    !document.cookie.includes(`${HOME_STATE_COOKIE}=`)
  )
    return;
  document.cookie = `${HOME_STATE_COOKIE}=${value}; Path=/; Max-Age=31536000; SameSite=Lax${location.protocol === "https:" ? "; Secure" : ""}`;
}

function readStoredHomeState(normalize) {
  try {
    const prefsRaw = localStorage.getItem("orion.preferences.v1");
    const preferences = prefsRaw ? JSON.parse(prefsRaw) : {};
    const pageRaw = sessionStorage.getItem("statarena:page-seasons:v1");
    const pages = pageRaw ? JSON.parse(pageRaw) : {};
    const researchRaw = localStorage.getItem("statarena.research.v1");
    const research = researchRaw ? JSON.parse(researchRaw) : null;
    const lists =
      research?.version === 1 && Array.isArray(research.lists)
        ? research.lists.slice(0, 50)
        : [];
    const seen = new Set(),
      entries = [];
    for (const list of lists) {
      if (
        typeof list?.id !== "string" ||
        !/^[\w-]{1,80}$/.test(list.id) ||
        seen.has(list.id)
      )
        continue;
      seen.add(list.id);
      for (const entry of (Array.isArray(list.entries)
        ? list.entries
        : []
      ).slice(0, 5000)) {
        if (
          (entry?.kind === "clubs" &&
            /^t_[A-Za-z0-9]+$/.test(entry.id || "")) ||
          (entry?.kind === "players" && /^p_[A-Za-z0-9]+$/.test(entry.id || ""))
        )
          entries.push(entry);
      }
    }
    return normalize({
      preferences,
      season: pages && typeof pages === "object" ? pages["/"] : "",
      personalTeams: entries.filter((x) => x.kind === "clubs").map((x) => x.id),
      personalPlayers: entries
        .filter((x) => x.kind === "players")
        .map((x) => x.id),
    });
  } catch {
    return { clientOnly: true };
  }
}
export function readBrowserHomeState() {
  if (typeof window === "undefined") return { clientOnly: true };
  return readStoredHomeState(normalizeHomeState);
}
/** Whether the browser's own state (`actual`) shows the home the server made for `expected`. */
function sameHome(actual, expected, defaultSeason, search) {
  if (actual.clientOnly || expected.clientOnly) return false;
  const params = new URLSearchParams(search);
  const explicit = params.get("season");
  // The address's « all competitions » wins over the kept choice, for the server as for the page.
  const focus = /^(?:all|europe)$/.exec(params.get("focus"))?.[0];
  const effective = (s, season) => ({
    ...s,
    preferences: {
      ...s.preferences,
      onboardingComplete:
        (focus || s.preferences.focus) === "all" &&
        s.preferences.onboardingComplete === true,
      // « location » is what no choice gives too (home-priority.js), and the shared home is made without one.
      homePriority:
        s.preferences.homePriority === "location"
          ? ""
          : s.preferences.homePriority,
    },
    season: season || defaultSeason || "",
  });
  return (
    JSON.stringify(effective(actual, explicit || actual.season)) ===
    JSON.stringify(effective(expected, expected.season))
  );
}
export function browserHomeBootstrapMatches(
  bootstrapState,
  manifest,
  search = typeof window === "undefined" ? "" : window.location.search,
) {
  return (
    Boolean(manifest) &&
    sameHome(
      readBrowserHomeState(),
      normalizeHomeState(bootstrapState),
      manifest.defaultSeason,
      search,
    )
  );
}
function guardHomeBootstrap(normalize, read, same, state, defaultSeason) {
  let matches = false;
  try {
    matches = same(
      read(normalize),
      normalize(state),
      defaultSeason,
      location.search,
    );
  } catch {}
  if (!matches) document.documentElement.dataset.homeBootstrapMismatch = "true";
}
/**
 * The script that comes just before a server's home, "" without one: it masks that home when this browser shows
 * another. It asks what the page asks once hydrated (ResourceBootstrap), with the state the home was made for: the
 * cookie may have changed since (a page kept by the browser), and does not say the site's own season.
 */
export function homeBootstrapGuardScript(bootstrap) {
  if (!bootstrap?.homeReady) return "";
  const made = [bootstrap.state, bootstrap.resources.manifest.defaultSeason]
    .map((value) => JSON.stringify(value ?? "").replace(/</g, "\\u003c"))
    .join();
  return `(${guardHomeBootstrap})(${normalizeHomeState},${readStoredHomeState},${sameHome},${made});`;
}
