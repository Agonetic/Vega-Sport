// GET /api/matches/:id/halves
export const halves = {
  path: '/api/matches/:id/halves',
  sql: 'SELECT half, home_goals, away_goals FROM api.match_halves WHERE season_id = $1::smallint AND match_id = $2 ORDER BY half',
  shape: (rows) => ({ halves: rows.map((r) => ({ half: r.half, home: r.home_goals, away: r.away_goals })) }),
};
