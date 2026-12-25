// GET /api/players/:id/injuries
export const injuries = {
  path: '/api/players/:id/injuries',
  sql: 'SELECT since, until, reason FROM api.injuries WHERE player_id = $1 ORDER BY since DESC',
};
