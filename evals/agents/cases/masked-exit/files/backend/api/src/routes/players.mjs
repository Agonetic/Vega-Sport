// GET /api/players/:id
export const players = {
  path: '/api/players/:id',
  sql: 'SELECT name, height_cm, club FROM api.players WHERE player_id = $1',
};
