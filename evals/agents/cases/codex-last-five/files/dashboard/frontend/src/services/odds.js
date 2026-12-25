// Bookmakers keep a margin: the three inverse odds add up to more than 1. Shares are brought back to 100 %.
export function shares(odds) {
  const raw = [odds.home, odds.draw, odds.away].map((o) => 1 / o);
  const sum = raw.reduce((a, b) => a + b, 0);
  return raw.map((x) => Math.round((1000 * x) / sum) / 10);
}
