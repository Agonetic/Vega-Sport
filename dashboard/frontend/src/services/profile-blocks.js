/**
 * The club's squad (/api/teams/{id}/squad), the player's tracked physical figures
 * (/api/players/{id}/physical) and his style (/api/players/{id}/style): the blocks of the
 * pages that showed mock-up figures until 16 Nov 2026. His style's sentences are written by
 * localizeStyleReadings (src/i18n/details-client.js): a zone or a foot is named only when the
 * numbers clearly say so (docs/calculs/05-joueurs/14-blocs-du-profil.md).
 */
import { useResource, json } from "./resources.js";
import { number } from "./format.js";

const missing = (error) =>
  /\bHTTP 404\b/.test(error?.message || "") ? null : Promise.reject(error);
const read = (path, season) =>
  json(`${path}?${new URLSearchParams({ season })}`)
    .then((body) => body?.data ?? null)
    .catch(missing);

export function useClubSquad(id, season, enabled = true) {
  return useResource(
    `club-squad:${id}:${season}`,
    () => read(`/api/teams/${encodeURIComponent(id)}/squad`, season),
    Boolean(enabled && id && season),
  );
}

export function usePlayerPhysical(id, season, enabled = true) {
  return useResource(
    `player-physical:${id}:${season}`,
    () => read(`/api/players/${encodeURIComponent(id)}/physical`, season),
    Boolean(enabled && id && season),
  );
}

export function usePlayerStyle(id, season, enabled = true) {
  return useResource(
    `player-style:${id}:${season}`,
    () => read(`/api/players/${encodeURIComponent(id)}/style`, season),
    Boolean(enabled && id && season),
  );
}

// The age weighted by minutes is shown when the ages known cover 90 % of the minutes played,
// over five full matches at least (11 players × 90 minutes each).
export const AGE_COVERAGE = 0.9;
export const AGE_MINUTES = 5 * 11 * 90;

/** The squad's age weighted by its minutes (an age in whole years is half a year short on average). */
export function weightedAge(minutesByAge) {
  let total = 0,
    known = 0,
    years = 0;
  for (const { age, minutes } of minutesByAge || []) {
    total += minutes;
    if (age != null && age >= 0) {
      known += minutes;
      years += (age + 0.5) * minutes;
    }
  }
  if (total < AGE_MINUTES || known < AGE_COVERAGE * total) return null;
  return { age: years / known, coverage: known / total };
}

/* ------------------------------------------------------------- physical */

export const PHYSICAL_ROWS = {
  distance: {
    label: "Distance parcourue",
    unit: "km / 90 min",
    scale: 1 / 1000,
    digits: 1,
  },
  running: {
    label: "Distance en course",
    unit: "m / 90 min",
    scale: 1,
    digits: 0,
  },
  sprinting: {
    label: "Distance en sprint",
    unit: "m / 90 min",
    scale: 1,
    digits: 0,
  },
  walking: {
    label: "Distance en marche",
    unit: "m / 90 min",
    scale: 1,
    digits: 0,
  },
  sprints: { label: "Sprints", unit: "/ 90 min", scale: 1, digits: 1 },
  topSpeed: {
    label: "Vitesse de pointe",
    unit: "km/h, médiane des matchs",
    scale: 1,
    digits: 1,
  },
};

/** A tracked figure in its unit: « 10,6 », « 1 881 ». */
export function physicalValue(key, value) {
  const row = PHYSICAL_ROWS[key];
  return value == null ? "—" : number(value * row.scale, row.digits);
}

/** The distance per 90 minutes split by pace, in metres (includes walking when tracked). */
export function speedZones(metrics) {
  const get = (key) => metrics.find((m) => m.key === key)?.value ?? null;
  const distance = get("distance"),
    running = get("running"),
    sprinting = get("sprinting"),
    walking = get("walking");
  if (distance == null || running == null || sprinting == null) return null;
  if (walking != null) {
    const rest = Math.max(0, distance - running - sprinting - walking);
    const zones = [
      { label: "Sprint", value: sprinting },
      { label: "Course", value: running },
      { label: "Marche", value: walking },
    ];
    if (rest > 0) zones.push({ label: "Reste de la distance", value: rest });
    return zones;
  }
  const rest = Math.max(0, distance - running - sprinting);
  return [
    { label: "Sprint", value: sprinting },
    { label: "Course", value: running },
    { label: "Reste de la distance", value: rest },
  ];
}

/* ---------------------------------------------------------- match load */

// A short turnaround: the next match three days or fewer after the previous one (Saturday to
// Tuesday). The recent load: the minutes of the 28 days ending on his last match.
export const SHORT_REST_DAYS = 3;
export const LOAD_WINDOW_DAYS = 28;
const DAY_MS = 86400000;

const middle = (values) => {
  const sorted = [...values].sort((a, b) => a - b),
    m = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[m] : (sorted[m - 1] + sorted[m]) / 2;
};

/**
 * His match load over the season's rows (one per match played, with its date and minutes):
 * minutes, starts, full matches, rest between matches, short turnarounds and the last four
 * weeks. Every player has it: it needs no tracking.
 */
export function matchLoad(rows) {
  const seen = new Set();
  const games = (rows || [])
    .filter(
      (row) =>
        row.minutes > 0 &&
        row.date &&
        !seen.has(row.matchId) &&
        seen.add(row.matchId),
    )
    .map((row) => ({
      row,
      day: Date.parse(`${String(row.date).slice(0, 10)}T00:00:00Z`),
    }))
    .filter((game) => Number.isFinite(game.day))
    .sort((a, b) => a.day - b.day);
  if (!games.length) return null;
  const rests = games
    .slice(1)
    .map((game, i) => Math.round((game.day - games[i].day) / DAY_MS));
  const total = (list) => list.reduce((t, game) => t + game.row.minutes, 0);
  const known = games.filter((game) => typeof game.row.starter === "boolean");
  const last = games[games.length - 1].day;
  const recent = games.filter(
    (game) => game.day > last - LOAD_WINDOW_DAYS * DAY_MS,
  );
  const minutes = total(games);
  return {
    matches: games.length,
    minutes,
    perMatch: minutes / games.length,
    starts:
      known.length === games.length
        ? known.filter((game) => game.row.starter).length
        : null,
    full: games.filter((game) => game.row.minutes >= 90).length,
    restMedian: rests.length ? middle(rests) : null,
    shortRest: rests.filter((days) => days <= SHORT_REST_DAYS).length,
    recent: {
      matches: recent.length,
      minutes: total(recent),
      until: games[games.length - 1].row.date,
    },
    games: games.map((game, i) => ({
      date: String(game.row.date).slice(0, 10),
      minutes: game.row.minutes,
      starter: game.row.starter ?? null,
      league: game.row.league || null,
      rest: i ? rests[i - 1] : null,
    })),
  };
}
