// Keep the shared array contract for the home page and the server-side seed.
// The publication timestamp and model version belong to this particular score.
export function awardRows({ rows, method }) {
  return Array.isArray(rows)
    ? rows.map((row) => ({
        ...row,
        rankingSource: "award",
        awardMethod: method,
      }))
    : null;
}
