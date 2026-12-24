/**
 * A club's plan against an opponent (Pro, dashboard/shared/plan-access.js): what to attack, what to defend, who to
 * watch. Worked out here, never in the browser: a visitor without the plan receives neither the result nor the method
 * (reserved-analyses.js). The page sends the two clubs' last matches and adds the live figures (services/match-plan.js).
 */
import { isNumber } from "../services/format.js";

const other = (side) => (side === "home" ? "away" : "home");
const valid = (value) => isNumber(value) && value >= 0;
const ratio = (a, b) => (valid(a) && valid(b) && b > 0 ? a / b : null);
const stat = (game, key, side = game.side) =>
  game.match.stats?.find((r) => r.key === key)?.[side];

// Same approximation as the club profile. Defensive action locations are
// unavailable, so this is deliberately not labelled as event-level PPDA.
function pressure(game, side) {
  const actions = ["matchstats.headers.tackles", "interceptions", "fouls"].map(
    (k) => stat(game, k, side),
  );
  return actions.every(valid)
    ? ratio(
        stat(game, "own_half_passes", other(side)),
        actions.reduce((a, b) => a + b),
      )
    : null;
}

function read(game, key, against) {
  if (game.match.coverage?.teamStatsReliable === false) return null;
  const side = against ? other(game.side) : game.side;
  const get = (k) => stat(game, k, side);
  switch (key) {
    case "press":
      return pressure(game, side);
    case "long": {
      const share = ratio(get("long_balls_accurate"), get("accurate_passes"));
      return valid(share) && share <= 1 ? share * 100 : null;
    }
    case "territory": {
      const own = get("opposition_half_passes");
      const rival = stat(game, "opposition_half_passes", other(side));
      return valid(own) && valid(rival) && own + rival > 0
        ? (100 * own) / (own + rival)
        : null;
    }
    case "cross":
      return get("accurate_crosses");
    case "quality":
      return ratio(get("expected_goals"), get("total_shots"));
    case "box":
      return get("shots_inside_box");
    case "set":
      return get("expected_goals_set_play");
  }
}

function quantile(values, q) {
  if (!values.length) return null;
  const index = (values.length - 1) * q;
  const lo = values[Math.floor(index)];
  return lo + (values[Math.ceil(index)] - lo) * (index % 1);
}

function sample(games, key, against = false) {
  const series = games.map((game) => {
    const value = read(game, key, against);
    return { match: game.match.id, value: valid(value) ? value : null };
  });
  const values = series
    .map((p) => p.value)
    .filter(valid)
    .sort((a, b) => a - b);
  return {
    series,
    values,
    count: values.length,
    median: quantile(values, 0.5),
  };
}

function longBallSplit(us, them) {
  const press = sample(us, "press");
  if (press.count < 3 || !press.median) return null;
  const similar = [],
    rest = [];
  for (const game of them) {
    const faced = read(game, "press", true);
    if (!valid(faced)) continue;
    (Math.abs(faced - press.median) <= 0.2 * press.median
      ? similar
      : rest
    ).push(game);
  }
  const subject = sample(similar, "long");
  const baseline = sample(rest, "long");
  return subject.count >= 3 && baseline.count >= 3
    ? { subject, baseline, pressure: press.median }
    : null;
}

// Cliff's delta across all observed match pairs. The badge describes effect
// size and repeatability in these games, never odds or statistical confidence.
function signal(key, subject, baseline, pressure = null) {
  if (Math.min(subject.count, baseline.count) < 3) return null;
  const direction = Math.sign(subject.median - baseline.median);
  let balance = 0;
  for (const a of subject.values)
    for (const b of baseline.values) balance += Math.sign(a - b);
  const delta = balance / (subject.count * baseline.count);
  if (direction * delta < 0.15) return null;
  const hits = subject.values.filter(
    (v) => Math.sign(v - baseline.median) === direction,
  ).length;
  const n = Math.min(subject.count, baseline.count);
  const strength =
    n >= 8 && Math.abs(delta) >= 0.47 && hits >= subject.count * 0.7
      ? "strong"
      : n >= 5 && Math.abs(delta) >= 0.33 && hits >= subject.count * 0.6
        ? "moderate"
        : "mixed";
  return {
    key,
    subject,
    baseline,
    higher: direction > 0,
    hits,
    delta,
    strength,
    pressure,
  };
}

export function gamePlan(clubs, { side = "home", limit = 10 } = {}) {
  const us = clubs[side]?.forms?.slice(0, limit).reverse();
  const them = clubs[other(side)]?.forms?.slice(0, limit).reverse();
  if (!us?.length || !them?.length || clubs.home.id === clubs.away.id)
    return { attack: [], defence: [] };
  const againstUs = (key) =>
    signal(key, sample(them, key), sample(us, key, true));
  const split = longBallSplit(us, them);
  const direct = split
    ? signal("long", split.subject, split.baseline, split.pressure)
    : againstUs("long");

  function phase(attacking) {
    const style = attacking
      ? [againstUs("press"), againstUs("territory")]
      : [direct, againstUs("cross")];
    const chances = ["box", "quality", "set"].map((key) =>
      signal(key, sample(them, key, attacking), sample(us, key, !attacking)),
    );
    // Keep at least one route of play and one chance pattern when both exist.
    // Small subgroups cannot bury a repeatable pattern from the full window.
    const rank = { strong: 2, moderate: 1, mixed: 0 };
    const byStrength = (a, b) =>
      rank[b.strength] - rank[a.strength] ||
      Math.abs(b.delta) - Math.abs(a.delta);
    const routes = style.filter(Boolean).sort(byStrength);
    const chancesRanked = chances.filter(Boolean).sort(byStrength);
    return [
      routes[0],
      chancesRanked[0],
      ...[...routes.slice(1), ...chancesRanked.slice(1)].sort(byStrength),
    ]
      .filter(Boolean)
      .slice(0, 3)
      .sort(byStrength);
  }
  return { attack: phase(true), defence: phase(false) };
}

/** The usual range of a club's chance quality against this defence; a live rate outside it calls for a change. */
export function qualityRange(clubs, { side = "home", limit = 10 } = {}) {
  const attack = sample(clubs[side].forms.slice(0, limit), "quality");
  const defence = sample(
    clubs[other(side)].forms.slice(0, limit),
    "quality",
    true,
  );
  if (Math.min(attack.count, defence.count) < 5) return null;
  return {
    low: Math.min(
      quantile(attack.values, 0.25),
      quantile(defence.values, 0.25),
    ),
    high: Math.max(
      quantile(attack.values, 0.75),
      quantile(defence.values, 0.75),
    ),
  };
}

/** A club's most dangerous players over its last matches, the first one first; the page keeps the first available. */
export function oppositionThreats({ club, appearances, limit = 10 }) {
  const matches = new Set(club.forms.slice(0, limit).map((f) => f.match.id));
  const players = new Map();
  for (const row of appearances || []) {
    const { playerId: id, minutes, xg, xa, goals } = row;
    if (
      !matches.has(row.matchId) ||
      !id ||
      !valid(xg) ||
      !valid(xa) ||
      !valid(minutes) ||
      minutes === 0
    )
      continue;
    const p = players.get(id) || {
      id,
      minutes: 0,
      xg: 0,
      xa: 0,
      goals: 0,
      matches: 0,
    };
    p.minutes += minutes;
    p.xg += xg;
    p.xa += xa;
    p.goals = valid(goals) && p.goals !== null ? p.goals + goals : null;
    p.matches++;
    players.set(id, p);
  }
  return [...players.values()]
    .filter((p) => p.matches >= 3 && p.minutes >= 180 && p.xg + p.xa > 0)
    .sort((a, b) => b.xg + b.xa - (a.xg + a.xa));
}

/** Every reading the page can ask for: both sides, over 5 and 10 matches. */
export function matchPlan({ clubs, appearances }) {
  return Object.fromEntries(
    ["home", "away"].map((side) => [
      side,
      Object.fromEntries(
        [5, 10].map((limit) => [
          limit,
          {
            plan: gamePlan(clubs, { side, limit }),
            range: qualityRange(clubs, { side, limit }),
            threats: oppositionThreats({
              club: clubs[side],
              appearances: appearances?.[side],
              limit,
            }),
          },
        ]),
      ),
    ]),
  );
}
