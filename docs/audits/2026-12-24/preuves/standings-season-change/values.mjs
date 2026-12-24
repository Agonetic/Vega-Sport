// Every served table against its own fixtures (six totals and points), and against SportScore's current answer.
import fs from "node:fs";
const [, , dir] = process.argv;
const live = JSON.parse(fs.readFileSync(dir + "/live.json"));
const KO = /final|play|round of|quarter|semi|promotion|relegation|knock|qualif/i;
let clean = 0;
for (const r of Object.values(live)) {
  const body = r.current.body?.tables ? r.current.body : null; if (!body) continue;
  const fx = r.fixtures[body.season]?.body?.data?.matches; if (!fx) { console.log(r.id, r.name, "no fixtures for", body.season); continue; }
  const stat = new Map(), full = new Map();
  for (const m of fx) { if (m.status !== "finished" || m.score_home == null) continue; for (const [t, g, a] of [[m.home_team, m.score_home, m.score_away], [m.away_team, m.score_away, m.score_home]]) for (const [map, ok] of [[full, true], [stat, !m.has_playoff && !KO.test(m.round_name || "")]]) { if (!ok || !t?.id) continue; const x = map.get(t.id) || [0, 0, 0, 0, 0, 0]; x[0]++; x[g > a ? 1 : g === a ? 2 : 3]++; x[4] += g; x[5] += a; map.set(t.id, x); } }
  const issues = [];
  const byStage = body.tables.length;
  for (const t of body.tables) {
    for (const x of t.rows) {
      const v = [x.played, x.wins, x.draws, x.losses, x.goalsFor, x.goalsAgainst], a = stat.get(x.id), b = full.get(x.id);
      const eq = (o) => o && o.every((n, i) => n === v[i]);
      const pts = x.wins * 3 + x.draws;
      if (!t.stage && !eq(a) && !eq(b)) issues.push(`${x.name}: table ${v.join("/")} vs matches ${(a || b || []).join("/")}`);
      if (x.points !== pts) issues.push(`${x.name}: ${x.points} pts for ${pts} computed`);
    }
    const pos = t.rows.map((x) => x.position); if (new Set(pos).size !== pos.length) issues.push(`shared rank in ${t.name}`);
    for (let i = 1; i < t.rows.length; i++) if (t.rows[i].points > t.rows[i - 1].points) issues.push(`order: ${t.name}${t.stage || ""} ${t.rows[i].name} ${t.rows[i].points} under ${t.rows[i - 1].points}`);
  }
  if (body.source !== "SportScore" && !process.argv.includes("all")) { if (issues.length) console.log(r.id, r.name, body.source, body.season, issues.length, "|", issues.slice(0, 2).join(" ; ")); continue; }
  if (issues.length) console.log(r.id, r.name, body.source, body.season, issues.length, "|", issues.slice(0, 5).join(" ; ")); else clean++;
}
console.log(clean, "SportScore tables equal to their matches, with ordered points");
