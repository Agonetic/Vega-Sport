// GET /api/players?season=&q=   (q arrives folded: lower case, no accents)
export const players = {
  path: '/api/players',
  sql: `SELECT player_id AS id, name, club FROM api.player_directory
        WHERE season_id = $1::smallint AND name_folded LIKE '%' || $2 || '%'
        ORDER BY minutes DESC, player_id LIMIT 20`,
};

// GET /api/players/:id?season=
export const player = {
  path: '/api/players/:id',
  sql: `SELECT player_id AS id, name, club, minutes, goals, assists, xg
        FROM api.player_ranking WHERE season_id = $1::smallint AND player_id = $2`,
};
