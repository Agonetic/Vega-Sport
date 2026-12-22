// Players' and nations' levels read over time and by line.
// Failure modes: tests/analysis-pages.test.mjs.
const finite = Number.isFinite;
const mean = (list) =>
  list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;

/** A player's age on 1 January of the season, its middle. */
export function ageInSeason(birthDate, season) {
  const end = /^\d{4}\/(\d{4})$/.exec(season || "")?.[1];
  const born = Date.parse(birthDate || "");
  if (!end || !finite(born)) return null;
  return (Date.UTC(+end, 0, 1) - born) / (365.25 * 86_400_000);
}

/** Each line, the positions it reads and how many starters it has. */
export const LINES = [
  ["goal", ["goalkeeper"], 1],
  ["defence", ["centre_back", "full_back"], 4],
  ["midfield", ["defensive_midfielder", "central_midfielder"], 3],
  [
    "attack",
    ["attacking_midfielder", "winger", "wide_midfielder", "centre_forward"],
    3,
  ],
];

const ranked = (players, positions) =>
  players
    .filter((p) => positions.includes(p.positionKey) && finite(p.score))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));

/** A squad by line: the mean score of its best players there, null with nobody. */
export const nationLines = (players) =>
  LINES.map(([key, positions, count]) => {
    const best = ranked(players, positions).slice(0, count);
    return { key, players: best, score: mean(best.map((p) => p.score)) };
  });

/** Whether each line has all its starters. */
export const fullLines = (lines) =>
  lines.map((line, i) => line.players.length === LINES[i][2]);

/**
 * One nation's rank in each line among the nations that have that line complete:
 * [{key, rank, count}], rank null when its own is not. Null without the nation.
 */
export function lineRanks(nations, id) {
  const read = nations.map((n) => {
    const lines = nationLines(n.players);
    return { id: n.id, lines, full: fullLines(lines) };
  });
  const own = read.find((n) => n.id === id);
  if (!own) return null;
  return LINES.map(([key], i) => {
    const known = read.filter((n) => n.full[i]);
    return {
      key,
      rank: own.full[i]
        ? 1 +
          known.filter((n) => n.lines[i].score > own.lines[i].score + 1e-9)
            .length
        : null,
      count: known.length,
    };
  });
}

/** The nations' Elo joins two scales before this date. */
export const ELO_START = "2021-09-01";

/** The nation's Elo since then, in date order. */
export const eloSince = (points) =>
  (points || [])
    .filter((p) => p.date >= ELO_START && finite(p.elo))
    .sort((a, b) => a.date.localeCompare(b.date));

/** What each match added to the nation's Elo: [{match, gain, elo}], oldest first. */
export function eloGains(id, points, matches) {
  const line = eloSince(points),
    days = new Map();
  for (const m of matches || []) {
    if (m.home?.id !== id && m.away?.id !== id) continue;
    if (!finite(m.homeScore) || !finite(m.awayScore)) continue;
    days.set(m.date, [...(days.get(m.date) || []), m]);
  }
  const gains = [];
  line.forEach((point, i) => {
    const played = days.get(point.date);
    if (!i || played?.length !== 1 || line[i - 1].date === point.date) return;
    gains.push({
      match: played[0],
      gain: point.elo - line[i - 1].elo,
      elo: point.elo,
    });
  });
  return gains;
}

const WIDE = ["winger", "attacking_midfielder", "wide_midfielder"];

/** The ranking position whose players the swap model accepts for this role of its own. */
export const swapPosition = (role, position) =>
  !role || (role === "winger" && WIDE.includes(position)) ? position : role;

/** Of the peers with a season on record by a player's age that season (half a year apart at
 * most), how many had already scored higher: {known, ahead}. */
export function aheadAtAge(curves, id, season) {
  const now = curves?.get(id)?.find((p) => p.season === season);
  if (!now) return null;
  let known = 0,
    ahead = 0;
  for (const [key, points] of curves) {
    if (key === id) continue;
    const before = points.filter((p) => p.age <= now.age + 0.5);
    if (before.length) known++;
    if (before.some((p) => p.score > now.score)) ahead++;
  }
  return { known, ahead };
}
