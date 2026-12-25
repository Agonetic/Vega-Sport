// GET /api/matches/:id/lineup
export const lineup = {
  path: '/api/matches/:id/lineup',
  sql: 'SELECT team_id, player_id, position, probable FROM api.match_lineups WHERE season_id = $1::smallint AND match_id = $2',
};
