// A percentage's own record (docs/FAILURE_MODES_TOOLS.md, FR-9): all a match page needs of it.
const NEARBY = 5,
  ENOUGH = 100;
/** By whole percentage: how many chances were said within five points of it, and came true. */
export function trackTable(list) {
  const table = Array.from({ length: 101 }, () => [0, 0]);
  for (const m of list)
    m.chances.forEach((p, i) => {
      const at = Math.round(100 * p);
      for (
        let k = Math.max(0, at - NEARBY);
        k <= Math.min(100, at + NEARBY);
        k++
      ) {
        table[k][0]++;
        table[k][1] += +(m.result === i);
      }
    });
  return table;
}

/** What became of the times the site said about this chance; null when they are too few. */
export function track(table, chance) {
  const [count, hits] = table?.[Math.round(100 * chance)] || [0];
  return count >= ENOUGH ? { count, happened: hits / count } : null;
}
