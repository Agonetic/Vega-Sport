// « Occasions au fil du match »: the xG of each team by quarter of an hour. Added time counts in the quarter it extends.
const QUARTERS = 6;

export function chancesByQuarter(match) {
  const bars = Array.from({ length: QUARTERS }, (_, i) => ({ from: i * 15, to: (i + 1) * 15, home: 0, away: 0 }));
  for (const shot of match.shots) {
    const bar = bars[Math.ceil(shot.minute / 15) - 1];
    if (bar) bar[shot.side] += shot.xg;
  }
  return bars;
}
