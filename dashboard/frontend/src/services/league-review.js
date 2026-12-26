import { standingsFromFixtures } from "./competition-standings.js";
import { matchStandingsClubs } from "./standings-clubs.js";
import { matchChances } from "../../../shared/match-outcome.js";
import { pointsDeducted } from "./points-deducted.js";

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
    xpts: matchChances(match, home ? "home" : "away", xg, xga)?.xpts ?? null,
  };
}

// Keep official rank and any points adjustments. Venue tables count only
// matches played on that side. The same validated, deduplicated games feed
// form and cumulative points.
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
  const taken = published ? pointsDeducted(official) : new Map();
  return (published ? official : rows).map((team, i) => {
    const id = byId.has(team.id) ? team.id : clubs[i]?.id || team.id;
    const source = byId.get(id);
    const log = (source?.log || [])
      .sort(chronological)
      .map((m) => perspective(m, id));
    const upcoming = (source?.upcoming || [])
      .sort(chronological)
      .map((m) => perspective(m, id));
    return {
      ...source,
      ...team,
      id,
      position: team.position ?? i + 1,
      log,
      upcoming,
      deducted: taken.get(team.id) ?? 0,
    };
  });
}

// Keep the model's starting totals apart from the latest published standings:
// `modelPoints` where the two differ, null where they agree.
export function forecastTable(teams, matches, official) {
  const review = leagueReview(matches, official);
  const byId = new Map(review.map((r) => [r.id, r]));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  return teams.map((team) => {
    const row = byId.get(team.id);
    const same = row?.played === team.played && row?.points === team.points;
    const ahead =
      official?.length &&
      row?.played >= team.played &&
      Number.isFinite(row.points);
    const p = team.places;
    // Each published share is rounded independently to four decimals.
    const valid =
      Array.isArray(p) &&
      p.length === teams.length &&
      p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
      Math.abs(sum(p) - 1) <= teams.length * 0.00005 + 1e-10;
    return {
      ...team,
      modelPoints: ahead && !same ? team.points : null,
      modelPlayed: team.played,
      places: valid ? p : null,
    };
  });
}
