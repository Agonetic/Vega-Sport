// Age on the day of the match, not today.
export function ageOn(birth, day) {
  const [y, m, d] = birth.split('-').map(Number);
  const [Y, M, D] = day.split('-').map(Number);
  return Y - y - (M < m || (M === m && D < d) ? 1 : 0);
}
