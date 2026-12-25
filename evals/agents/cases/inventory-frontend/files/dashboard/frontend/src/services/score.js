// The score of a match, with the shoot-out apart: « 1–1 (4–2 t.a.b.) ».
export function scoreLabel({ home, away, penalties }) {
  if (home == null || away == null) return '–';
  return `${home}–${away}${penalties ? ` (${penalties.home}–${penalties.away} t.a.b.)` : ''}`;
}
