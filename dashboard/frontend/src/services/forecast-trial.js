export function reportState(match, now) {
  if (match.excluded) return "excluded";
  if (match.score) return "finished";
  if (now < Date.parse(match.kickoff)) return "prematch";
  const age = now - Date.parse(match.live?.fresh);
  return age >= 0 && age <= 180000 ? "live" : "waiting";
}

export function percentages(p) {
  if (
    !Array.isArray(p) ||
    p.length !== 3 ||
    !p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  )
    return null;
  const total = p.reduce((a, b) => a + b);
  if (Math.abs(total - 1) > 0.001) return null;
  const raw = p.map((v) => (v / total) * 1000);
  const units = raw.map(Math.floor);
  const rank = units
    .map((v, i) => i)
    .sort((a, b) => raw[b] - units[b] - (raw[a] - units[a]));
  const left = 1000 - units.reduce((a, b) => a + b, 0);
  for (let i = 0; i < left; i++) units[rank[i]]++;
  return units.map((v) => v / 10);
}
