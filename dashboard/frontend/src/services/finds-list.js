// The players of « Pépites »: the API's season list, kept by the site with only what the tool reads
// (app/api/finds, docs/FAILURE_MODES_TOOLS.md SP-6 to SP-9).
import { EUROPE_FOCUS } from "../../../shared/competition-scope.js";
import { again } from "./again.js";
import { PROFILES } from "./finds.js";
import { SOURCES } from "./true-level.js";

export const FIVE = EUROPE_FOCUS.slice(0, 5);
export const LEAST = 90;

/** « 2026/2027 » for the « 2026-2027 » of an address, "" for anything else. */
export function seasonAsked(text) {
  const [, from, to] = /^(20\d{2})-(20\d{2})$/.exec(text || "") || [];
  return from && +to === +from + 1 ? `${from}/${to}` : "";
}

/** The season and the role of /api/finds/<season>/<role>, or null. */
export function asksFor(text, role) {
  const season = seasonAsked(text);
  return season && Object.hasOwn(PROFILES, role || "")
    ? { season, role }
    : null;
}

/** A list the site keeps (src/server/kept-list.js). Asked once: the API itself comes next. */
export const site = async (url) => {
  const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};
export const keptUrl = (tool, season, role) =>
  `/api/${tool}/${season.replace("/", "-")}${role ? `/${role}` : ""}`;

/** Every player of the role in the five leagues, with his season's totals. */
export const findsQuery = (season, role) =>
  "/api/read/players?" +
  new URLSearchParams({
    season,
    leagues: FIVE.map((l) => l.id).join(","),
    detail: "profile",
    whole: "1",
    basis: "total",
    sort: "name",
    direction: "asc",
    minutes: "0",
    page: "1",
    limit: "100",
    group: role,
  });

export const eligible = (players) =>
  players.map((p) => p.profile).filter((p) => p?.minutes >= LEAST);

const measures = (role) => [
  ...new Set(
    Object.values(PROFILES[role])
      .flat()
      .flatMap((key) => SOURCES[key] || [key]),
  ),
];

/** The API's players as the site keeps them: a player a row, his measures in the order of `keys`. */
export function pack(players, role) {
  const list = players && eligible(players),
    keys = measures(role);
  if (!list) throw new Error("No answer");
  if (!list.length)
    throw Object.assign(new Error("No players"), { absent: true });
  return {
    keys,
    players: list.map((p) => [
      p.id,
      p.name,
      p.imageUrl,
      p.teams?.at(-1),
      p.minutes,
      p.matches,
      keys.map((key) => {
        const { sum, minutes, count } = p.stats?.[key] || {};
        // Most measures are known on every match: their play is the player's own.
        return minutes === p.minutes && count === p.matches
          ? sum
          : [sum, minutes, count];
      }),
    ]),
  };
}

export function unpack(body) {
  if (!body?.players?.length) throw new Error("No players");
  return body.players.map(
    ([id, name, imageUrl, team, minutes, matches, stats]) => ({
      id,
      name,
      imageUrl,
      teams: team ? [team] : [],
      minutes,
      stats: Object.fromEntries(
        body.keys.map((key, i) => {
          const [sum, play, count] = Array.isArray(stats[i])
            ? stats[i]
            : [stats[i], minutes, matches];
          return [key, { sum, minutes: play, count }];
        }),
      ),
    }),
  );
}

/** The site's list; the API's own when the site has none. */
export const readFinds = (season, role, { site: kept = site, api }) =>
  kept(keptUrl("finds", season, role))
    .then(unpack)
    .catch(() =>
      again(() => api(findsQuery(season, role))).then((body) =>
        eligible(body.data?.players || []),
      ),
    );
