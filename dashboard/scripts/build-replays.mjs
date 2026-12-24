// Writes the matches the sign-in screen plays again, from the public API.
//   node dashboard/scripts/build-replays.mjs [match id…]
// The chances are the site's own (/api/forecasts/live); the last minutes go straight to the result.
import { writeFile } from "node:fs/promises";
import { cleanReplays } from "../frontend/src/services/replay-scene.js";

const API = "https://dngp6kh9jx2bl.cloudfront.net/api";
const ENDING = 5;
const matches = process.argv.slice(2);
if (!matches.length)
  matches.push("m_2ATpSk", "m_19yVWq", "m_0chCVz", "m_4aNtHe");
const read = async (path) => {
  const answer = await fetch(API + path, {
    headers: { "user-agent": "Mozilla/5.0" },
  });
  if (!answer.ok) throw new Error(`${path}: ${answer.status}`);
  return answer.json();
};
const round = (v) => Math.round(v * 1e4) / 1e4;

const replays = await Promise.all(
  matches.map(async (id) => {
    const [summary, live, shots] = await Promise.all([
      read(`/matches/${id}/summary`),
      read(`/forecasts/live?match=${id}`),
      read(`/matches/${id}/shots`),
    ]);
    const { home, away } = summary.data.match;
    const team = ({ id, name, imageUrl }) => ({ id, name, imageUrl });
    const goals = shots.data.periods
      .flatMap((p) => p.shots.map((s) => ({ ...s, period: p.period })))
      .filter((s) => s.is_goal || s.is_own_goal || s.event_type === "Goal")
      .map((s) => ({
        minute: Math.min(s.minute, s.period === "FirstHalf" ? 45 : 90),
        side: (s.team_id === home.id) !== !!s.is_own_goal ? "home" : "away",
        player: s.player?.name || "",
        imageUrl: s.player?.image_url || "",
      }))
      .sort((a, b) => a.minute - b.minute);
    const lead = Math.sign(home.score - away.score),
      result = [lead > 0, lead === 0, lead < 0].map(Number);
    const points = live.points
      .slice(0, 90)
      .map((p) => [p.home, p.draw, p.away].map(round));
    const base = points.at(-1);
    for (let k = 1; k <= ENDING; k++)
      points.push(
        base.map((v, i) => round(v + ((result[i] - v) * k) / ENDING)),
      );
    return {
      id,
      league: summary.data.match.leagueId,
      home: team(home),
      away: team(away),
      goals,
      points,
    };
  }),
);
const kept = cleanReplays({ replays });
if (kept.length !== replays.length)
  throw new Error("a match does not end on its own result");
const file = new URL(
  "../frontend/public/branding/vega/replays.json",
  import.meta.url,
);
await writeFile(file, JSON.stringify({ replays }) + "\n");
console.log(
  replays
    .map((r) => `${r.home.name} – ${r.away.name}, ${r.goals.length} goals`)
    .join("\n"),
);
