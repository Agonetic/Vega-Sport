export const goalDifference = (r) => r.goals_for - r.goals_against;

// Points, then goal difference, then goals scored. Leagues with head-to-head first send their own order.
export function sortTable(rows, ownOrder = false) {
  if (ownOrder) return rows;
  return [...rows].sort((a, b) => b.points - a.points || goalDifference(b) - goalDifference(a) || b.goals_for - a.goals_for);
}
