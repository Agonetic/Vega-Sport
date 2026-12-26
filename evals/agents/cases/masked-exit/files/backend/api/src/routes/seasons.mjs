// GET /api/seasons
export const seasons = {
  path: '/api/seasons',
  sql: 'SELECT label, first_year FROM api.seasons ORDER BY first_year DESC',
};
