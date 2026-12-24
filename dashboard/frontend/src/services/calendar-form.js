import { fixtureMoment } from "./calendar-week.js";
import { validDay } from "./fixtures.js";

// A match-nav resource contains one competition and season, including later rounds.
// Use the Schedule's Paris date boundary, even when the viewer's clock is elsewhere.
export function calendarForm(matches, fixture, through) {
  const ids = [fixture.home_team?.id, fixture.away_team?.id];
  const played = [];
  const seen = new Set([fixture.id]);
  for (const match of matches) {
    const { id, status, home, away } = match;
    if (
      !id ||
      seen.has(id) ||
      status !== "finished" ||
      !home?.id ||
      !away?.id ||
      ![home.score, away.score].every(Number.isFinite) ||
      !(ids.includes(home.id) || ids.includes(away.id))
    )
      continue;
    const { day, kickoff } = fixtureMoment({
      date: match.date,
      time_utc: match.timeUtc,
    });
    if (!validDay(day) || day > through) continue;
    seen.add(id);
    played.push({ id, day, kickoff, home, away });
  }
  played.sort(
    (a, b) =>
      a.day.localeCompare(b.day) ||
      (a.kickoff ?? Infinity) - (b.kickoff ?? Infinity),
  );
  return ids.map((id) => {
    const results = [],
      recent = [];
    let points = 0,
      goals = 0,
      xg = 0,
      xga = 0,
      paired = 0;
    for (const { id: matchId, home, away } of played) {
      if (home.id !== id && away.id !== id) continue;
      const [team, opponent] = home.id === id ? [home, away] : [away, home];
      const difference = team.score - opponent.score;
      recent.push(matchId);
      results.push(difference > 0 ? "W" : difference < 0 ? "L" : "D");
      points += difference > 0 ? 3 : difference < 0 ? 0 : 1;
      goals += team.score;
      if (Number.isFinite(team.xg) && Number.isFinite(opponent.xg)) {
        paired++;
        xg += team.xg;
        xga += opponent.xg;
      }
    }
    const count = results.length;
    return {
      played: count,
      points,
      form: results.slice(-5),
      recent: recent.slice(-5),
      goals: count ? goals / count : null,
      xg: paired ? xg / paired : null,
      xga: paired ? xga / paired : null,
    };
  });
}
