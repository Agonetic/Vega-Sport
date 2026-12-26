// Minutes played by each man of the sheet. A starter who stays plays the whole match.
export function minutesPlayed(match, player) {
  const from = player.starter ? 0 : player.in;
  if (from == null) return 0;
  return (player.out ?? match.minutes) - from;
}
