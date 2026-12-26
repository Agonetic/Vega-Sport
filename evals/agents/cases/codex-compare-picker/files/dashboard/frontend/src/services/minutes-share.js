// Share of the minutes a player could have played with his club this season.
export function minutesShare(player, matches) {
  const possible = matches.filter((m) => m.status === 'finished').reduce((n, m) => n + (m.minutes ?? 90), 0);
  return possible ? player.minutes / possible : 0;
}
