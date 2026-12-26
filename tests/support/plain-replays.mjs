// The season replays of analysis-models.js as they were first written: one number drawn at a time, Math.exp for every
// goal, the table compared column by column. Slow and easy to read: the reference the fast ones must equal, digit for digit.
import {
  generator,
  outcomeOf,
} from "../../dashboard/frontend/src/services/analysis-models.js";

const LEVEL_SPREAD = 90,
  LEVEL_SLOPE = 0.655;
const normal = (random) =>
  Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
const points = (own, other) => (own > other ? 3 : own === other ? 1 : 0);

function seasonStart(matches, official) {
  const clubs = [...new Set(matches.flatMap((m) => [m.home.id, m.away.id]))];
  const at = new Map(clubs.map((id, i) => [id, i])),
    zero = () => clubs.map(() => 0);
  const start = {
    at,
    P: zero(),
    G: zero(),
    F: zero(),
    played: zero(),
    left: zero(),
    coming: [],
  };
  for (const match of matches) {
    const h = at.get(match.home.id),
      a = at.get(match.away.id);
    if (["canceled", "abandoned"].includes(match.status)) continue;
    if (match.status !== "finished") {
      start.left[h]++;
      start.left[a]++;
      start.coming.push({ match, h, a, ...match.rates });
      continue;
    }
    for (const [i, own, other] of [
      [h, match.home.score, match.away.score],
      [a, match.away.score, match.home.score],
    ]) {
      start.P[i] += points(own, other);
      start.G[i] += own - other;
      start.F[i] += own;
      start.played[i]++;
    }
  }
  for (const row of official)
    if (at.has(row.id) && row.points !== null)
      start.P[at.get(row.id)] = row.points;
  start.unsure = start.left.map((rest, i) =>
    Math.sqrt(rest / Math.max(1, rest + start.played[i])),
  );
  return start;
}

export function plainStakes(
  matches,
  { targets, clubs, reaches, official = [], runs = 4000, seed = 17 },
) {
  const start = seasonStart(matches, official),
    { at, coming } = start,
    n = start.P.length,
    random = generator(seed);
  const poisson = (floor) => {
    let k = 0;
    for (let p = random(); p > floor; p *= random()) k++;
    return k;
  };
  const asked = coming.filter((game) => targets.includes(game.match.id));
  for (const game of asked)
    game.hits = (clubs || [game.match.home.id, game.match.away.id]).map(
      (id) => [id, [0, 0, 0]],
    );
  for (let run = 0; run < runs; run++) {
    const [P, G, F] = [start.P, start.G, start.F].map((list) => [...list]),
      level = [],
      tie = [];
    const give = (h, a, gh, ga, sign) => {
      P[h] += sign * points(gh, ga);
      P[a] += sign * points(ga, gh);
      G[h] += sign * (gh - ga);
      G[a] += sign * (ga - gh);
      F[h] += sign * gh;
      F[a] += sign * ga;
    };
    const place = (i) => {
      let above = 0;
      for (let k = 0; k < n; k++)
        if (
          k !== i &&
          (P[k] - P[i] || G[k] - G[i] || F[k] - F[i] || tie[k] - tie[i]) > 0
        )
          above++;
      return above;
    };
    for (let i = 0; i < n; i++) {
      level[i] =
        normal(random) * LEVEL_SPREAD * start.unsure[i] * (LEVEL_SLOPE / 400);
      tie[i] = random();
    }
    for (const game of coming) {
      const gap = level[game.h] - level[game.a];
      game.gh = poisson(Math.exp(-game.home * Math.exp(gap)));
      game.ga = poisson(Math.exp(-game.away * Math.exp(-gap)));
      give(game.h, game.a, game.gh, game.ga, 1);
    }
    for (const { h, a, gh, ga, hits } of asked) {
      give(h, a, gh, ga, -1);
      [
        [1, 0],
        [1, 1],
        [0, 1],
      ].forEach(([x, y], r) => {
        give(h, a, x, y, 1);
        for (const [id, count] of hits)
          if (reaches(place(at.get(id)), id)) count[r]++;
        give(h, a, x, y, -1);
      });
      give(h, a, gh, ga, 1);
    }
  }
  return new Map(
    asked.map(({ match, home, away, hits }) => {
      const odds = outcomeOf([home, away]);
      const read = ([id, count]) => {
        const [h, d, a] = count.map((c) => c / runs),
          visiting = id === match.away.id;
        return [
          id,
          {
            now: odds.home * h + odds.draw * d + odds.away * a,
            win: visiting ? a : h,
            draw: d,
            loss: visiting ? h : a,
          },
        ];
      };
      return [match.id, new Map(hits.map(read))];
    }),
  );
}

export function plainOutlook(
  matches,
  { club, shift = 0, official = [], runs = 2500, seed = 21 },
) {
  const start = seasonStart(matches, official),
    me = start.at.get(club),
    n = start.P.length,
    random = generator(seed),
    places = start.P.map(() => 0);
  const goalsAt = (u, rate) => {
    let k = 0,
      p = Math.exp(-rate),
      sum = p;
    while (u > sum && k < 15) {
      k++;
      p *= rate / k;
      sum += p;
    }
    return k;
  };
  let total = 0;
  for (let run = 0; run < runs; run++) {
    const P = [...start.P],
      G = [],
      level = [];
    for (let i = 0; i < n; i++) {
      G[i] = start.G[i] + start.F[i] / 1000 + random() / 1e6;
      level[i] =
        normal(random) * LEVEL_SPREAD * start.unsure[i] * (LEVEL_SLOPE / 400);
    }
    for (const { h, a, home, away } of start.coming) {
      const own = h === me ? shift / 2 : a === me ? -shift / 2 : 0,
        gap = Math.exp(level[h] - level[a]),
        gh = goalsAt(random(), Math.max(0.12, home + own) * gap),
        ga = goalsAt(random(), Math.max(0.12, away - own) / gap);
      P[h] += points(gh, ga);
      P[a] += points(ga, gh);
      G[h] += gh - ga + gh / 1000;
      G[a] += ga - gh + ga / 1000;
    }
    places[
      P.filter((_, i) => i !== me && (P[i] - P[me] || G[i] - G[me]) > 0).length
    ]++;
    total += P[me];
  }
  return { places: places.map((count) => count / runs), points: total / runs };
}
