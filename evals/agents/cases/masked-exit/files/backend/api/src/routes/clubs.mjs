// GET /api/clubs/:id
export const clubs = {
  path: '/api/clubs/:id',
  sql: 'SELECT name, colour_home, colour_away FROM api.clubs WHERE club_id = $1',
};
