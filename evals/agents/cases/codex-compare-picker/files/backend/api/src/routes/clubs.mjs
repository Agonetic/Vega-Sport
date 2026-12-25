// GET /api/clubs/:id?season=
export const club = {
  path: '/api/clubs/:id',
  sql: `SELECT club_id AS id, name, city, stadium, high_recoveries, defensive_actions, opponent_passes, minutes
        FROM api.club_season WHERE season_id = $1::smallint AND club_id = $2`,
};

// GET /api/clubs/:id/matches?season=
export const clubMatches = {
  path: '/api/clubs/:id/matches',
  sql: `SELECT match_id AS id, status, kickoff, home, away, score, minutes
        FROM api.club_matches WHERE season_id = $1::smallint AND club_id = $2 ORDER BY kickoff`,
};
