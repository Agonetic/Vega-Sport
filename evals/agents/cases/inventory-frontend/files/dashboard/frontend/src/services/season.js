// A European season starts in July: 2026/27.
export function seasonOf(day) {
  const [y, m] = day.split('-').map(Number);
  const start = m >= 7 ? y : y - 1;
  return `${start}/${String(start + 1).slice(2)}`;
}
