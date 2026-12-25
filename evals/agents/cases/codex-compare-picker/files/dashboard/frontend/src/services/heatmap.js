const COLS = 12;
const ROWS = 8;

// Touches by zone of the pitch, attack to the right. Positions are in percent of the pitch.
export function heatmap(touches) {
  const zones = Array.from({ length: ROWS }, () => Array(COLS).fill(0));
  for (const { x, y } of touches) zones[Math.min(ROWS - 1, Math.floor((y / 100) * ROWS))][Math.min(COLS - 1, Math.floor((x / 100) * COLS))] += 1;
  const top = Math.max(1, ...zones.flat());
  return zones.map((row) => row.map((n) => n / top));
}
