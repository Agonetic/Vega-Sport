import { standingsFromFixtures } from "./competition-standings.js";
import { matchStandingsClubs } from "./standings-clubs.js";
import { outcomeChances } from "./match-points.js";

const chronological = (a, b) =>
  String(a.date || "z").localeCompare(String(b.date || "z")) ||
  String(a.time_utc || "").localeCompare(String(b.time_utc || ""));

function perspective(match, id) {
  const home = match.home_team.id === id;
  const gf = home ? match.score_home : match.score_away;
  const ga = home ? match.score_away : match.score_home;
  const xg = home ? match.xg_home : match.xg_away;
  const xga = home ? match.xg_away : match.xg_home;
  return {
    id: match.id,
    date: match.date,
    home,
    opponent: home ? match.away_team : match.home_team,
    gf,
    ga,
    xg,
    xga,
    points:
      match.status !== "finished" ? null : gf > ga ? 3 : gf === ga ? 1 : 0,
    xpts: outcomeChances(xg, xga)?.xpts ?? null,
  };
}

// Keep official rank and any points adjustments. Venue tables count only
// matches played on that side. The same validated, deduplicated games feed
// form, cumulative points and the expected-points total.
export function leagueReview(matches, official = [], split = "all") {
  const { rows } = standingsFromFixtures(matches, {
    venue: split,
    keepLog: true,
  });
  const byId = new Map(rows.map((r) => [r.id, r]));
  const published = split === "all" && official.length > 0;
  const clubs =
    published && official.some((r) => !byId.has(r.id))
      ? matchStandingsClubs(official, matches)
      : [];
  return (published ? official : rows).map((team, i) => {
    const id = byId.has(team.id) ? team.id : clubs[i]?.id || team.id;
    const source = byId.get(id);
    const log = (source?.log || [])
      .sort(chronological)
      .map((m) => perspective(m, id));
    const upcoming = (source?.upcoming || [])
      .sort(chronological)
      .map((m) => perspective(m, id));
    const complete =
      log.length === team.played && log.every((m) => m.xpts != null);
    const xpts = complete ? log.reduce((sum, m) => sum + m.xpts, 0) : null;
    return {
      ...source,
      ...team,
      id,
      position: team.position ?? i + 1,
      log,
      upcoming,
      xpts,
      gap: xpts == null ? null : team.points - xpts,
    };
  });
}
