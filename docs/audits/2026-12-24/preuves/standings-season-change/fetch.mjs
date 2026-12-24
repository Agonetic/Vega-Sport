// Read-only: the live catalogue, each competition's served table and its latest seasons' fixtures.
import fs from "node:fs"; // node fetch.mjs <dir holding competitions.json, the answer of /api/competitions>
const B = "https://dngp6kh9jx2bl.cloudfront.net", dir = process.argv[2];
const leagues = JSON.parse(fs.readFileSync(dir + "/competitions.json")).data.leagues;
async function get(path) {
  for (let i = 0; i < 4; i++) {
    try {
      const r = await fetch(B + path, { signal: AbortSignal.timeout(40000) });
      if (r.status >= 500 || r.status === 429) throw new Error("HTTP " + r.status);
      return { status: r.status, body: await r.json() };
    } catch (e) { if (i === 3) return { status: 0, error: String(e) }; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); }
  }
}
const q = (o) => new URLSearchParams(o);
const out = {}, queue = [...leagues];
await Promise.all(Array.from({ length: 4 }, async () => {
  for (let l; (l = queue.shift()); ) {
    // The site's order: competition.seasons[0] is the latest one (the catalogue lists them oldest first).
    const seasons = [...l.seasons].sort().reverse(), latest = seasons[0], previous = seasons[1];
    const row = { id: l.id, name: l.name, country: l.country_code, seasons };
    row.current = await get("/api/standings?" + q({ competition: l.id }));
    row.latest = latest ? await get("/api/standings?" + q({ competition: l.id, season: latest })) : null;
    row.previous = previous ? await get("/api/standings?" + q({ competition: l.id, season: previous })) : null;
    row.fixtures = {};
    for (const s of [latest, previous].filter(Boolean)) row.fixtures[s] = await get("/api/fixtures/season?" + q({ league: l.id, season: s }));
    out[l.id] = row;
  }
}));
fs.writeFileSync(dir + "/live.json", JSON.stringify(out));
const st = {}; for (const r of Object.values(out)) for (const x of [r.current, r.latest, r.previous, ...Object.values(r.fixtures)]) if (x) st[x.status] = (st[x.status] || 0) + 1;
console.log(Object.keys(out).length, "competitions", st);
