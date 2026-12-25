// « 4-2-3-1 » → the lines of the pitch, goalkeeper first, each with its share of the width.
export function lines(formation) {
  return [1, ...formation.split('-').map(Number)].map((n, i, all) => ({ depth: i / all.length, spots: Array.from({ length: n }, (_, k) => (k + 1) / (n + 1)) }));
}
