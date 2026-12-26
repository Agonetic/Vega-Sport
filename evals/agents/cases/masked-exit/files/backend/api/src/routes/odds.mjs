// GET /api/matches/:id/odds
export const odds = {
  path: '/api/matches/:id/odds',
  sql: 'SELECT home, draw, away, captured_at FROM api.market_odds WHERE season_id = $1::smallint AND match_id = $2 ORDER BY captured_at DESC LIMIT 1',
};
