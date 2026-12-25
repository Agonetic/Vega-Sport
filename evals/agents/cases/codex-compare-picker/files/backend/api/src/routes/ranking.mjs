// GET /api/ranking?season=&page=
export const ranking = {
  path: '/api/ranking',
  sql: `SELECT player_id AS id, name, club, position, minutes, goals, assists, xg
        FROM api.player_ranking WHERE season_id = $1::smallint
        ORDER BY goals DESC, xg DESC, player_id LIMIT 30 OFFSET 30 * $2::int`,
};
