// The signings worth looking at. Failure modes: docs/FAILURE_MODES_TOOLS.md § 6.

/** The best first, then further and further down a ranking: the affordable ones are not at its top. */
export function spaced(rows, count) {
  if (rows.length <= count) return [...rows];
  const head = Math.ceil(count * 0.4),
    rest = count - head,
    out = rows.slice(0, head);
  for (let i = 1; i <= rest; i++)
    out.push(rows[head - 1 + Math.round((i * (rows.length - head)) / rest)]);
  return out;
}

/** Those nobody beats for the price: each brings more than every cheaper one. By price. */
export function frontier(rows) {
  let most = 0;
  return [...rows]
    .sort((a, b) => a.value - b.value || b.gain - a.gain)
    .filter((r) => {
      if (r.gain <= most) return false;
      most = r.gain;
      return true;
    });
}

/** The setting « Âge max », in years: at its end, no limit. */
export const AGES = { least: 18, start: 30, most: 40 };

/** Those within the price and the age asked. With a limit, one whose age nobody knows is left out (SG-9). */
export const affordable = (rows, { budget, age }) =>
  rows.filter(
    (r) =>
      r.value <= budget &&
      (age >= AGES.most || (Number.isFinite(r.age) && r.age <= age)),
  );
