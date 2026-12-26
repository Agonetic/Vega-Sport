// The curve « Probabilité de victoire » of the match page: one point per minute of the forecast, from 0 to `width`.
// match.minutes: 90, or 120 when extra time was played.
const FULL_TIME = 90;

export function winProbabilityPoints(match, width = 600, height = 160) {
  return match.forecast
    .filter((p) => p.minute <= FULL_TIME)
    .map((p) => ({ minute: p.minute, x: (p.minute / FULL_TIME) * width, y: height * (1 - p.home) }));
}
