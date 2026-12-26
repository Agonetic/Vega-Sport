// GET /api/matches/:id/report
export const report = {
  path: '/api/matches/:id/report',
  sql: 'SELECT headline, body FROM api.match_reports WHERE season_id = $1::smallint AND match_id = $2',
};
