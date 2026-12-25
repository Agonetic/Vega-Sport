import { standingsFromFixtures } from "./competition-standings.js";
import { matchStandingsClubs } from "./standings-clubs.js";
import { outcomeChances } from "./match-points.js";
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
    const complete =
      log.length === team.played && log.every((m) => m.xpts != null);
    const xpts = complete ? log.reduce((sum, m) => sum + m.xpts, 0) : null;
    const deducted = taken.get(team.id) ?? 0;
    return {
      ...source,
      ...team,
      id,
      position: team.position ?? i + 1,
      log,
      upcoming,
      xpts,
      deducted,
      // Beside what the chances were worth: the points won on the pitch.
      gap: xpts == null ? null : team.points + deducted - xpts,
    };
  });
}

// Keep the latest published standings and the model's starting totals
// separate. Only attach form and xPts for a complete observed schedule.
export function forecastTable(teams, matches, official) {
  const review = leagueReview(matches, official);
  const byId = new Map(review.map((r) => [r.id, r]));
  const sum = (values) => values.reduce((a, b) => a + b, 0);
  return teams.map((team) => {
    const row = byId.get(team.id);
    const same = row?.played === team.played && row?.points === team.points;
    const current =
      same ||
      (official?.length &&
        row?.played >= team.played &&
        Number.isFinite(row.points))
        ? row
        : null;
    // A results feed can still be on exactly the previous, simulated
    // matchday. Show that dated series, but don't publish it as current xPts.
    const complete = current && current.log.length === current.played;
    const atForecast =
      current &&
      current.log.length === team.played &&
      // The projection starts from the official points, or from the results
      // where it was computed before that.
      [0, current.deducted].includes(
        current.log.reduce((total, m) => total + m.points, 0) - team.points,
      );

    const p = team.places;
    // Each published share is rounded independently to four decimals.
    const valid =
      Array.isArray(p) &&
      p.length === teams.length &&
      p.every((v) => Number.isFinite(v) && v >= 0 && v <= 1) &&
      Math.abs(sum(p) - 1) <= teams.length * 0.00005 + 1e-10;
    return {
      ...team,
      played: current?.played ?? team.played,
      points: current?.points ?? team.points,
      modelPoints: current && !same ? team.points : null,
      modelPlayed: team.played,
      position: current?.position ?? null,
      log: complete || atForecast ? current.log : [],
      xpts: complete ? current.xpts : null,
      upcoming: row?.upcoming ?? [],
      places: valid ? p : null,
      title: valid ? p[0] : null,
      top4: valid ? sum(p.slice(0, 4)) : null,
      bottom2: valid ? sum(p.slice(-2)) : null,
      bottom3: valid && p.length > 7 ? sum(p.slice(-3)) : null,
      difficulty: team.next?.matches > 0 ? team.next.difficultyLevel : null,
    };
  });
}
