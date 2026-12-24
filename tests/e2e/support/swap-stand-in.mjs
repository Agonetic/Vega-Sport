/** The replacement simulator is on the Pro plan (dashboard/shared/plan-access.js): a journey without an account gets
 *  401. Answers of the same shape take its place, invented from the players' ids; everything else stays real. */
export const standInForSwaps = (page) =>
  page.route(/\/api\/forecasts\/swap/, (route) => {
    const query = new URL(route.request().url()).searchParams, id = query.get("in");
    const n = [...id].reduce((total, letter) => total + letter.charCodeAt(0), 0) % 40;
    return route.fulfill({
      headers: { "access-control-allow-origin": "*" },
      json: { season: query.get("season"), role: "winger", out: { id: query.get("out"), name: "Sortant", rate: 0.1 }, in: { id, name: "Entrant", rate: 0.1 + n / 100 }, club: { id: "t_1cpjqO", name: "FC Bayern München", league: { name: "Bundesliga", matches: 34 } }, estimate: { rateGap: n / 100, elo: n / 4, pointsPerMatch: (n / 10 - 1) / 34, pointsPerSeason: n / 10 - 1 }, model: { error: 0.05, eloPerUnit: 20 } },
    });
  });
