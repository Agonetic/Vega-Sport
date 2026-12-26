const WINDOW = 5;

// Who presses, five minutes at a time: touches in the opponent's last third, home minus away, between -1 and 1.
export function momentum(match) {
  const bars = [];
  for (let from = 0; from < match.minutes; from += WINDOW) {
    const inside = match.touches.filter((x) => x.minute > from && x.minute <= from + WINDOW);
    const home = inside.filter((x) => x.side === 'home').length;
    bars.push({ from, value: inside.length ? (2 * home - inside.length) / inside.length : 0 });
  }
  return bars;
}
