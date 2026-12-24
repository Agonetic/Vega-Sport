// Compact profiles don't include match IDs for each stat. Two partial sums
// can have the same count and still cover different matches.
export function technicalRates({ stats, ratios, matches, minutes }) {
  const full = (entry) =>
    matches > 0 &&
    minutes > 0 &&
    entry?.count === matches &&
    entry.minutes === minutes;
  const total = (key) => (full(stats[key]) ? stats[key].sum : null);
  const rate = (numerator, denominator, scale = 100) =>
    Number.isFinite(numerator) &&
    Number.isFinite(denominator) &&
    denominator > 0
      ? { numerator, denominator, value: (scale * numerator) / denominator }
      : null;
  const paired = (entry) =>
    full(entry) ? rate(entry.numerator, entry.denominator) : null;
  // The API skips games with zero attempts in the ratio accumulator.
  // Complete event totals still cover those appearances.
  const won = total("duelsWon");
  const lost = total("duelsLost");
  return {
    xgPerShot: rate(total("xg"), total("shots"), 1),
    shotAccuracy: rate(total("shotsOnTarget"), total("shots")),
    xgotPerTarget: rate(total("xgot"), total("shotsOnTarget"), 1),
    conversion: rate(total("goals"), total("shots")),
    passAccuracy:
      paired(ratios?.passAccuracy) ??
      rate(total("passesAccurate"), total("passesAttempted")),
    xaPer100: rate(total("xa"), total("passesAttempted")),
    dribblesPer100: rate(total("dribbles"), total("touches")),
    duelRate:
      paired(ratios?.duelRate) ??
      (Number.isFinite(lost) ? rate(won, won + lost) : null),
  };
}
