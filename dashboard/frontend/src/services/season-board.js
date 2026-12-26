// One row per club, from its results to its projected finish. The table, the
// scatter plot and the club panel all read these rows.
import { outlookRows } from "./league-outlook.js";
import { forecastTable } from "./league-review.js";

const finite = Number.isFinite;
const sum = (list, value = (x) => x) =>
  list.reduce((total, item) => total + value(item), 0);
const NEXT = 5;

// The stored forecast is the home side's. Its three shares are rounded
// separately, so allow for that when checking that they describe one match.
function chances(forecast, home) {
  const { home: h, draw, away } = forecast || {};
  const valid =
    [h, draw, away].every((p) => finite(p) && p >= 0 && p <= 1) &&
    Math.abs(h + draw + away - 1) < 0.01;
  if (!valid) return { win: null, draw: null, loss: null, xpts: null };
  const win = home ? h : away;
  return { win, draw, loss: home ? away : h, xpts: 3 * win + draw };
}

export function seasonBoard({
  matches,
  official = [],
  projection = null,
  venue = "all",
  last = 0,
}) {
  const forecasts = new Map(matches.map((m) => [m.id, m.forecast]));
  const model = new Map(
    (projection?.teams?.length
      ? forecastTable(projection.teams, matches, official)
      : []
    ).map((team) => [team.id, team]),
  );
  return outlookRows(matches, official, venue, last).map((row) => {
    const team = model.get(row.id);
    const upcoming = row.upcoming.map((match) => ({
      ...match,
      ...chances(forecasts.get(match.id), match.home),
    }));
    const ahead = upcoming
      .filter((m) => venue === "all" || m.home === (venue === "home"))
      .slice(0, NEXT);
    return {
      ...row,
      rank: row.position,
      upcoming,
      ahead,
      nextXpts:
        ahead.length && ahead.every((m) => m.xpts != null)
          ? sum(ahead, (m) => m.xpts)
          : null,
      places: team?.places ?? null,
      projectedPoints: finite(team?.projectedPoints)
        ? team.projectedPoints
        : null,
      modelPoints: team?.modelPoints ?? null,
      modelPlayed: team?.modelPlayed ?? null,
    };
  });
}

/** The table's columns that come with the season's matches and its forecast, as the server saw them: the page's HTML
 * opens on the table before the browser has read either. */
export const leagueColumnsKey = (id, season) =>
  `league-columns:${id}:${season}`;
export function leagueColumns(matches, official, projection) {
  const rows = seasonBoard({ matches, official, projection });
  return {
    chart: rows.some((r) => r.xpts != null),
    next: rows.some((r) => r.ahead.length),
    final: rows.some((r) => r.places),
  };
}

/** Rank reads from first to last. Every other column starts with its highest value. */
export function sortBoard(rows, key, direction = "desc") {
  const sign = (direction === "asc" ? -1 : 1) * (key === "rank" ? -1 : 1);
  return rows.slice().sort((a, b) => {
    const known = finite(b[key]) - finite(a[key]);
    if (known || !finite(a[key])) return known || a.rank - b.rank;
    return sign * (b[key] - a[key]) || a.rank - b.rank;
  });
}

/** One points scale for all rows, so positions compare from club to club. */
export function pointsAxis(rows) {
  const values = rows.flatMap((r) => [r.earned, r.xpts]).filter(finite);
  if (!values.length) return null;
  const high = Math.max(...values);
  const step = high > 24 ? 10 : high > 12 ? 5 : 3;
  const min = Math.max(0, Math.floor(Math.min(...values) / 5) * 5);
  const max = Math.max(min + 1, Math.ceil(high + 0.4));
  const ticks = [];
  for (let t = Math.ceil(min / step) * step; t <= max; t += step) ticks.push(t);
  return { ticks, at: (n) => (100 * (n - min)) / (max - min) };
}

/**
 * Cumulative points match by match, then the remaining fixtures' expected
 * points. The simulations also move club strength during the season, so the
 * remainder is scaled to end on the published projection.
 */
export function seasonPath(row) {
  const { log, upcoming, projectedPoints } = row;
  if (!log.length || log.length !== row.played) return [];
  let points = 0,
    expected = log.every((m) => finite(m.xpts)) ? 0 : null;
  const path = [{ points, expected, future: false }];
  for (const match of log) {
    points += match.points;
    if (expected != null) expected += match.xpts;
    path.push({ match, points, expected, future: false });
  }
  // The official total may include a points deduction.
  points = path.at(-1).points = row.points;
  const remaining = upcoming.every((m) => m.xpts != null)
    ? sum(upcoming, (m) => m.xpts)
    : 0;
  if (projectedPoints == null || projectedPoints < points || !remaining)
    return path;
  const scale = (projectedPoints - points) / remaining;
  for (const match of upcoming) {
    points += match.xpts * scale;
    path.push({ match, points, expected: null, future: true });
  }
  return path;
}

/** The matches that moved a club furthest from its expected points. */
export function swings(row, count = 4) {
  return row.log
    .filter((m) => finite(m.xpts))
    .map((m) => ({ ...m, swing: m.points - m.xpts }))
    .sort((a, b) => Math.abs(b.swing) - Math.abs(a.swing))
    .slice(0, count);
}

const FAMILY = {
  cl: "cl",
  "cl-q": "cl",
  el: "europe",
  "el-q": "europe",
  ecl: "europe",
  "relegation-po": "relegation",
};
const EUROPE = new Set(["cl", "cl-q", "el", "el-q", "ecl"]);

/** Indexes where the stakes change, for a wider gap between places. */
export function placeBreaks(zones) {
  const family = zones.map((zone) => FAMILY[zone] ?? zone ?? null);
  return new Set(
    family.flatMap((zone, i) => (i && zone !== family[i - 1] ? [i] : [])),
  );
}

/** A club's odds, over the zones its league really has. */
export function outcomes(places, zones = []) {
  if (!places) return [];
  const over = (test) => sum(places.filter((_, i) => test(zones[i])));
  const has = (key) => zones.includes(key);
  const list = [{ key: "title", share: places[0] }];
  if (has("promotion"))
    list.push({ key: "promotion", share: over((z) => z === "promotion") });
  else list.push({ key: "top4", share: sum(places.slice(0, 4)) });
  if (has("promotion-po"))
    list.push({
      key: "promotion-po",
      share: over((z) => z === "promotion-po"),
    });
  if (zones.some((z) => EUROPE.has(z)))
    list.push({ key: "europe", share: over((z) => EUROPE.has(z)) });
  if (has("relegation"))
    list.push({ key: "relegation", share: over((z) => z === "relegation") });
  return list;
}

/** 1 for the best value. Clubs level on a value share a rank. */
export function rankIn(values, value, lowerIsBetter = false) {
  if (!finite(value)) return null;
  return (
    1 +
    values.filter(
      (v) => finite(v) && (lowerIsBetter ? value - v : v - value) > 1e-9,
    ).length
  );
}

const VENUES = ["home", "away"];
const SORTS = ["xpts", "gap", "next", "final"];
/** The address keeps the parts already shared: #away/xpts/5/t_… */
export function readBoard(hash, search) {
  const parts = String(hash || "")
    .replace(/^#/, "")
    .split("/");
  const clubs = [...new Set(parts.filter((p) => /^t_\w+$/.test(p)))];
  const projection =
    new URLSearchParams(search || "").get("view") === "projection";
  return {
    view: parts.includes("scatter") ? "scatter" : "table",
    venue: VENUES.find((v) => parts.includes(v)) || "all",
    last: parts.includes("5") ? 5 : parts.includes("10") ? 10 : 0,
    sort:
      SORTS.find((key) => parts.includes(key)) ||
      (projection ? "final" : "rank"),
    club: clubs[0] ?? null,
    versus: clubs[1] ?? null,
  };
}
export function boardHash({ view, venue, last, sort, club, versus }) {
  const parts = [
    view === "scatter" && view,
    venue !== "all" && venue,
    sort !== "rank" && sort,
    last,
    club,
    club && versus,
  ].filter(Boolean);
  return parts.length ? "#" + parts.join("/") : "";
}
