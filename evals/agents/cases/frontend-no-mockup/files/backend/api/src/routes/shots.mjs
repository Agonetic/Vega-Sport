// GET /api/matches/:id/shots
export const shots = {
  path: '/api/matches/:id/shots',
  sql: 'SELECT minute, team_id, player_id, x, y, xg FROM api.match_shots WHERE season_id = $1::smallint AND match_id = $2',
};
