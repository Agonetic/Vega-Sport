// GET /api/standings/:competition?season=
export const standings = {
  path: '/api/standings/:competition',
  sql: `SELECT club, played, points, goals_for, goals_against
        FROM api.standings WHERE season_id = $1::smallint AND competition_id = $2 ORDER BY rank`,
};
