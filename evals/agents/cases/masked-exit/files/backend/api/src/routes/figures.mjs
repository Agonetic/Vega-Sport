// GET /api/matches/:id/goals
export const figures = {
  path: '/api/matches/:id/goals',
  sql: 'SELECT player_id, xg, body_part FROM api.goal_figures WHERE season_id = $1::smallint AND match_id = $2',
};
