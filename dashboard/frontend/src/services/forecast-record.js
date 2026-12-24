// Can the site's percentages be believed? The forecasts at kick-off against what happened.
// Failure modes: docs/FAILURE_MODES_TOOLS.md § 3.
import { generator } from "./analysis-models.js";

const mean = (list, of) => list.reduce((t, x) => t + of(x), 0) / list.length;
const Z95 = 1.96;

/** The compact file (dashboard/scripts/build-forecast-record.mjs), as matches. */
export const readRecord = ({ clubs, leagues, matches }) =>
  matches.map(([id, date, league, home, away, gh, ga, ...chances]) => ({
    id,
    date,
    league: leagues[league],
    home: clubs[home][0],
    away: clubs[away][0],
    homeName: clubs[home][1],
    awayName: clubs[away][1],
    goals: [gh, ga],
    result: gh > ga ? 0 : gh === ga ? 1 : 2,
    chances: chances.map((p) => p / 1000),
  }));

/** The three chances of each match in bands: what was said, what happened, its 95 % range. */
export function calibration(list, bands = 10) {
  const out = Array.from({ length: bands }, (_, i) => ({
    from: i / bands,
    to: (i + 1) / bands,
    count: 0,
    said: 0,
    hits: 0,
  }));
  for (const m of list)
    m.chances.forEach((p, i) => {
      const band = out[Math.min(bands - 1, Math.floor(p * bands))];
      band.count++;
      band.said += p;
      band.hits += m.result === i ? 1 : 0;
    });
  return out.map(({ said, hits, ...band }) => {
    const n = band.count;
    if (!n) return { ...band, said: null, happened: null, low: 0, high: 1 };
    // Wilson's range: it stays inside 0 and 1.
    const p = hits / n,
      z = Z95 ** 2 / n,
      middle = (p + z / 2) / (1 + z),
      half = (Z95 * Math.sqrt((p * (1 - p)) / n + z / (4 * n))) / (1 + z);
    return {
      ...band,
      said: said / n,
      happened: p,
      low: Math.max(0, Math.min(p, middle - half)),
      high: Math.min(1, Math.max(p, middle + half)),
    };
  });
}

/** How often a model whose percentages are all true would look further off on these matches. */
export function doubt(list, runs = 400, seed = 9) {
  const bands = 10,
    at = list.map((m) =>
      m.chances.map((p) => Math.min(bands - 1, Math.floor(p * bands))),
    ),
    due = new Float64Array(bands),
    spread = new Float64Array(bands);
  list.forEach((m, k) =>
    m.chances.forEach((p, i) => {
      due[at[k][i]] += p;
      spread[at[k][i]] += p * (1 - p);
    }),
  );
  const off = (result) => {
    const hits = new Float64Array(bands);
    list.forEach((m, k) => hits[at[k][result(m, k)]]++);
    return hits.reduce(
      (t, h, b) => t + (spread[b] ? (h - due[b]) ** 2 / spread[b] : 0),
      0,
    );
  };
  const own = off((m) => m.result),
    random = generator(seed);
  let worse = 0;
  for (let i = 0; i < runs; i++)
    if (
      off(({ chances }) => {
        const u = random();
        return u < chances[0] ? 0 : u < chances[0] + chances[1] ? 1 : 2;
      }) >= own
    )
      worse++;
  return (worse + 1) / (runs + 1);
}

/** The surprise of a result: 0 for a sure thing that came, more the less likely it was. */
export const loss = (chances, result) =>
  -Math.log(Math.max(0.001, chances[result]));

/** The mean loss beside that of the outcomes' own frequencies, and how often the likeliest came. */
export function scores(list) {
  const often = [0, 1, 2].map((i) => mean(list, (m) => +(m.result === i))),
    own = mean(list, (m) => loss(m.chances, m.result)),
    base = mean(list, (m) => loss(often, m.result));
  return {
    loss: own,
    base,
    gain: 1 - own / base,
    right: mean(list, (m) => +(m.chances[m.result] === Math.max(...m.chances))),
    often,
  };
}

export const surprises = (list, count = 6) =>
  [...list]
    .sort((a, b) => a.chances[a.result] - b.chances[b.result])
    .slice(0, count);

/** Each club's points beside those its forecasts gave it, in standard errors (`z`), and how many
 * clubs chance alone puts past two of them. */
export function defiant(list, { least = 10 } = {}) {
  const clubs = new Map();
  for (const m of list)
    [
      [m.home, m.homeName, 0, 2],
      [m.away, m.awayName, 2, 0],
    ].forEach(([id, name, win]) => {
      const c = clubs.get(id) || {
        id,
        name,
        matches: 0,
        points: 0,
        due: 0,
        spread: 0,
      };
      const p = m.chances[win],
        d = m.chances[1],
        due = 3 * p + d;
      c.matches++;
      c.points += m.result === win ? 3 : m.result === 1 ? 1 : 0;
      c.due += due;
      c.spread += 9 * p + d - due ** 2;
      clubs.set(id, c);
    });
  const rows = [...clubs.values()]
    .filter((c) => c.matches >= least)
    .map(({ spread, ...c }) => ({
      ...c,
      gap: c.points - c.due,
      z: (c.points - c.due) / Math.sqrt(spread),
    }))
    .sort((a, b) => b.z - a.z);
  return { clubs: rows, expected: rows.length * 0.0455 };
}

/** One of three percentages set to `value`; the two others share the rest as they did. */
export function share(parts, at, value) {
  const out = [...parts],
    [a, b] = [0, 1, 2].filter((i) => i !== at),
    rest = 100 - value,
    held = parts[a] + parts[b];
  out[at] = value;
  out[a] = Math.round(held ? (rest * parts[a]) / held : rest / 2);
  out[b] = rest - out[a];
  return out;
}

/** The same chances said with more boldness (above 1) or less: the gaps widen or narrow. */
export function bolder(chances, k) {
  if (k === 1) return chances;
  const raised = chances.map((p) => Math.max(0.001, p) ** k),
    total = raised.reduce((a, b) => a + b, 0);
  return raised.map((p) => p / total);
}

/** The mean loss before and after, and whether the matches tell them apart: 1 better, −1 worse. */
export function boldness(list, k) {
  const gains = list.map(
      (m) => loss(m.chances, m.result) - loss(bolder(m.chances, k), m.result),
    ),
    gain = mean(gains, (g) => g),
    half =
      Z95 *
      Math.sqrt(mean(gains, (g) => (g - gain) ** 2) / (gains.length - 1 || 1)),
    before = mean(list, (m) => loss(m.chances, m.result));
  return {
    before,
    after: before - gain,
    verdict: Math.abs(gain) > half ? Math.sign(gain) : 0,
  };
}

export { track, trackTable } from "./forecast-track.js";
