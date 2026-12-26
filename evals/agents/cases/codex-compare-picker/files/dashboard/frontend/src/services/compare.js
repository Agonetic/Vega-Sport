const per90 = (r, k) => (r.minutes ? (90 * r[k]) / r.minutes : 0);

// One line per figure: [key, player a, player b], per 90 minutes.
export function compareRows(a, b) {
  return ['goals', 'assists', 'xg'].map((k) => [k, +per90(a, k).toFixed(2), +per90(b, k).toFixed(2)]);
}
