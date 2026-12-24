// The forecasts at kick-off of every match played in five leagues since August 2025, beside the results, for
// « Précision » (docs/FAILURE_MODES_TOOLS.md § 3). They are the first point of /api/forecasts/live: worked out with
// the present model, not archived before the match.
//   node dashboard/scripts/build-forecast-record.mjs [held.json]
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readRecord, trackTable } from "../frontend/src/services/forecast-record.js";
const API = "https://dngp6kh9jx2bl.cloudfront.net";
const LEAGUES = ["l_4WFCIZ", "l_0ErfuF", "l_1Isor4", "l_0ALvwF", "l_3FJFUl"], SEASONS = ["2025/2026", "2026/2027"];
const OUT = fileURLToPath(new URL("../frontend/public/data/forecast-record.json", import.meta.url));
const held = process.argv[2] && existsSync(process.argv[2]) ? JSON.parse(readFileSync(process.argv[2], "utf8")) : {};
const get = async (path) => {
  const response = await fetch(API + path);
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
};
const matches = [];
for (const season of SEASONS)
  for (const [k, league] of LEAGUES.entries()) {
    const body = await get("/api/fixtures/season?" + new URLSearchParams({ league, season, detail: "nav" }));
    for (const m of body.data.matches) if (m.status === "finished" && Number.isInteger(m.score_home)) matches.push({ ...m, k });
  }
const clubs = new Map(), at = (team) => {
  if (!clubs.has(team.id)) clubs.set(team.id, [clubs.size, team.name]);
  return clubs.get(team.id)[0];
};
const rows = [];
let next = 0, model = null;
await Promise.all(Array.from({ length: 8 }, async () => {
  while (next < matches.length) {
    const m = matches[next++];
    let chances = held[m.id]?.p, version = held[m.id]?.v;
    if (!chances) {
      const live = await get(`/api/forecasts/live?match=${m.id}`).catch(() => null), start = live?.points?.find((p) => p.minute === 0);
      if (!start) continue;
      chances = [start.home, start.draw, start.away];
      version = live.model.version;
    }
    model ||= version;
    const [h, d] = chances.map((p) => Math.round(1000 * p));
    rows.push([m.id, m.date, m.k, at(m.home_team), at(m.away_team), m.score_home, m.score_away, h, d, 1000 - h - d]);
  }
}));
rows.sort((a, b) => a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
writeFileSync(OUT, JSON.stringify({ builtAt: new Date().toISOString().slice(0, 10), model, leagues: LEAGUES, clubs: [...clubs].map(([id, [, name]]) => [id, name]), matches: rows }));
console.log(`${rows.length} of ${matches.length} matches, ${clubs.size} clubs`);
// What a match page needs of it: by whole percentage, the chances said within five points and those that came true.
writeFileSync(OUT.replace("record", "track"), JSON.stringify(trackTable(readRecord(JSON.parse(readFileSync(OUT, "utf8"))))));
