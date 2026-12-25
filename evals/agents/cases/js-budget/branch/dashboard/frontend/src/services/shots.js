// The filters of the shot map. A shot is { id, x, y, xg, goal, onTarget, head, minute, period }.
const TESTS = {
  all: () => true,
  goals: (s) => s.goal,
  onTarget: (s) => s.goal || s.onTarget,
  headers: (s) => s.head,
  openPlay: (s) => !s.penalty && !s.freeKick,
};

export const FILTERS = Object.keys(TESTS);

export const filterShots = (shots, filter) => shots.filter(TESTS[filter] ?? TESTS.all);

// « 14 tirs · 1,8 xG »
export function shotSummary(shots, lang = 'fr') {
  const xg = shots.reduce((sum, s) => sum + (s.xg ?? 0), 0);
  return { count: shots.length, xg: xg.toLocaleString(lang, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) };
}

// Where the shots come from: six-yard box, penalty area or further out.
export function shotsByZone(shots) {
  const zones = { sixYards: 0, penaltyArea: 0, outside: 0 };
  for (const { x, y } of shots) {
    const wide = Math.abs(y - 34);
    if (x >= 99.5 && wide <= 9.16) zones.sixYards += 1;
    else if (x >= 88.5 && wide <= 20.16) zones.penaltyArea += 1;
    else zones.outside += 1;
  }
  return zones;
}

// The shooters of a match, the most dangerous first.
export function shotsByPlayer(shots) {
  const players = new Map();
  for (const { player, xg = 0, goal } of shots) {
    const p = players.get(player) ?? { player, shots: 0, goals: 0, xg: 0 };
    players.set(player, { ...p, shots: p.shots + 1, goals: p.goals + (goal ? 1 : 0), xg: p.xg + xg });
  }
  return [...players.values()].sort((a, b) => b.xg - a.xg || b.shots - a.shots);
}
