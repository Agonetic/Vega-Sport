// The club with the two above and the two below; five lines even at the top or the bottom.
export function around(table, clubId, size = 5) {
  const i = table.findIndex((r) => r.club.id === clubId);
  if (i < 0) return table.slice(0, size);
  const from = Math.max(0, Math.min(i - Math.floor(size / 2), table.length - size));
  return table.slice(from, from + size);
}
