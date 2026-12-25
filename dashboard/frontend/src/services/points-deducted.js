/**
 * The points a league took from its clubs, off its official table: what the
 * wins and draws are worth less what the table gives, whatever the matches it
 * counts. Where half the clubs or more lack points, the league counts them by
 * another rule (halved before a play-off): nothing was taken. The projection
 * starts from the same rule (backend/vega/forecast.py, DEDUCTIONS).
 */
export function pointsDeducted(rows = []) {
  const taken = new Map();
  for (const r of rows) {
    if (r.wins + r.draws + r.losses !== r.played) return new Map();
    const count = 3 * r.wins + r.draws - r.points;
    if (count > 0) taken.set(r.id, count);
  }
  return 2 * taken.size < rows.length ? taken : new Map();
}
