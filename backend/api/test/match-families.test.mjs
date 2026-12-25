// Round trip of the match detail families on a real match: the provider's responses
// (backend/tests/fixtures/match_m_08LEIz), written by the collector (test/seed_match.py),
// must come back from GET /api/matches/{id}[/<family>] as they were, apart from the
// differences match-details.mjs lists.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { context, counting, get, skip } from "./context.mjs";
import { createHandler } from "../src/handler.mjs";
import { networkBody } from "../src/match-families.mjs";
import { FIXTURE_SQL } from "../src/routes/match-details.mjs";

// The shared seed runs first (context.mjs); this file's database is the real match only.
before(() => {
  if (skip) return;
  const seed = spawnSync("python3", [fileURLToPath(new URL("./seed_match.py", import.meta.url)), process.env.VEGA_V2_API_NODE_TEST_DSN], { encoding: "utf8" });
  assert.equal(seed.status, 0, seed.stderr);
});
const fixture = (name) => JSON.parse(readFileSync(new URL(`../../tests/fixtures/match_m_08LEIz/${name}.json`, import.meta.url), "utf8")).data;
const BASE = "/api/matches/m_08LEIz";

// Reals are stored as reals: compare every fraction at single precision.
const numbers = (v) =>
  Array.isArray(v) ? v.map(numbers) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, numbers(x)])) : typeof v === "number" && !Number.isInteger(v) ? Math.fround(v) : v;
const byId = (key) => (list) => [...list].sort((a, b) => (key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0));
// A stat the source sent without a value is not kept.
const valued = (groups) =>
  groups.map((g) => ({ ...g, stats: Object.fromEntries(Object.entries(g.stats).filter(([, s]) => s.stat.value !== null)) })).filter((g) => Object.keys(g.stats).length);
// The source's rating is not read any more: Agonetic's own grade stands in its place, and this
// match of the source's fixture has none (it is not in the seed's ranking).
const unrated = (groups) => groups.map((g) => ({ ...g, stats: Object.fromEntries(Object.entries(g.stats).filter(([label]) => label !== "Rating")) }));

async function read(suffix) {
  const { response, body } = await get(BASE + suffix);
  assert.equal(response.status, 200, suffix);
  return body.data;
}

test("the match and its line-ups, events, shots, momentum and head-to-head", { skip }, async () => {
  for (const [suffix, name] of [["", "match"], ["/events", "events"], ["/shots", "shots"], ["/momentum", "momentum"], ["/h2h", "h2h"]])
    assert.deepEqual(numbers(await read(suffix)), numbers(fixture(name)), name);
});

// R28 (FAILURE_MODES § 67): the provider's line-ups, each player with his photo in the base (or null), so the official
// elevens have their photos before the player statistics are read.
test("the line-ups, each player with his photo", { skip }, async () => {
  const lineups = await read("/lineups");
  const entries = (body) => ["home", "away"].flatMap((side) => [...body[side].starters, ...body[side].subs]);
  const bare = structuredClone(lineups);
  for (const p of entries(bare)) {
    assert.ok("image_url" in p, p.player_id);
    delete p.image_url;
  }
  assert.deepEqual(numbers(bare), numbers(fixture("lineups")));
  const photos = new Map(fixture("players").map((r) => [r.player.id, r.player.image_url ?? null]));
  for (const p of entries(lineups)) assert.equal(p.image_url, photos.get(p.player_id) ?? null, p.player_id);
  assert.ok(lineups.home.starters.some((p) => p.image_url), "a starter has a photo");
  // In the provider's order, the photo last.
  assert.deepEqual(Object.keys(lineups.home.starters[0]).at(-1), "image_url");
  // A client holding the former body (same match revision, no photos) does not get a 304 for it.
  const [{ revision }] = await context.reader.read("SELECT revision FROM api.fixtures WHERE match_id=api.internal_id('match',$1)", ["m_08LEIz"]);
  const former = `W/"match-v1-${createHash("sha256").update(`${BASE}/lineups||${revision}`).digest("hex")}"`;
  const { response } = await get(BASE + "/lineups", { "if-none-match": former });
  assert.equal(response.status, 200);
  assert.notEqual(response.headers.get("etag"), former);
});

test("team statistics: groups, labels and display strings of every period", { skip }, async () => {
  assert.deepEqual(await read("/stats"), fixture("stats"));
});

test("player statistics and halves, with the source's groups and labels", { skip }, async () => {
  const id = (r) => r.player.id;
  const players = await read("/players");
  assert.deepEqual(numbers(byId(id)(players)), numbers(byId(id)(fixture("players").map((r) => ({ ...r, stats: valued(unrated(r.stats)) })))));
  const halves = await read("/players/halves");
  const expected = fixture("players_halves");
  assert.deepEqual(
    numbers({ ...halves, players: byId(id)(halves.players) }),
    numbers({ ...expected, players: byId(id)(expected.players.map((p) => ({ ...p, periods: p.periods.map((x) => ({ ...x, stats: valued(x.stats) })) }))) }),
  );
  // Home first, in line-up order.
  const lineups = fixture("lineups"), home = lineups.home_team.id;
  const order = [...lineups.home.starters, ...lineups.home.subs].map((p) => p.player_id);
  const listed = players.filter((p) => p.team_id === home).map((p) => p.player.id);
  assert.deepEqual(listed, order.filter((p) => listed.includes(p)));
  assert.ok(players.findIndex((p) => p.team_id !== home) >= listed.length);
});

test("advanced team and player values, pass networks", { skip }, async () => {
  assert.deepEqual(numbers(await read("/advanced")), numbers(fixture("advanced")));
  // The summary's own read holds its three figures and no other: the rest of the family is a plan's.
  const { match_id, teams, topics } = await read("/territory");
  // And which analyses the plan would open here, so that none is locked over nothing: no actions for this match.
  assert.deepEqual(topics, { passes: true, threat: false, impact: true, pressing: true, sequences: true, momentum: false, halves: true });
  assert.equal(match_id, "m_08LEIz");
  assert.deepEqual(numbers(teams), numbers(fixture("advanced").teams.map(({ team, territory, possession_value }) => ({
    team,
    territory: { field_tilt: territory.field_tilt, box_entries: territory.box_entries },
    possession_value: { xt_total: possession_value.xt_total },
  }))));
  const advanced = await read("/advanced/players"), id = (r) => r.player.id;
  const expected = fixture("advanced_players");
  assert.deepEqual(numbers({ ...advanced, players: byId(id)(advanced.players) }), numbers({ ...expected, players: byId(id)(expected.players) }));
  const network = await read("/advanced/network"), source = fixture("advanced_network");
  const sorted = (n) => ({
    ...n,
    networks: n.networks.map((t) => ({ ...t, nodes: byId((x) => x.player.id)(t.nodes), edges: byId((e) => e.from.id + e.to.id)(t.edges) })),
  });
  assert.deepEqual(numbers(sorted(network)), numbers(sorted(source)));
  for (const t of network.networks) assert.ok(t.nodes.every((n, i) => !i || t.nodes[i - 1].passes >= n.passes));
});

// GH141-h, i (docs/audits/2026-12-01/wave2-api-failure-modes.md FM-10): the three families in one statement after the
// fixture's, the body networkBody gives from the three native statements' rows, order included.
test("GH141-h, i: a match's pass networks in two statements, the body of the three native statements", { skip }, async () => {
  const ask = counting(), path = BASE + "/advanced/network";
  const network = await ask(path);
  assert.deepEqual([network.status, network.statements.length], [200, 2]);
  const [f] = await context.reader.read(FIXTURE_SQL, ["m_08LEIz"]);
  const at = [f.season_id, f.match_id];
  const [teams, nodes, edges] = await Promise.all(["match_network_rows", "match_network_node_rows", "match_network_edge_rows"]
    .map((view) => context.reader.read(`SELECT * FROM api.${view} WHERE season_id=$1 AND match_id=$2`, at)));
  assert.ok(teams.length === 2 && nodes.length && edges.length, "the real match has both teams' networks");
  assert.deepEqual(network.body, JSON.parse(JSON.stringify({ data: networkBody(f, teams, nodes, edges) })));
  for (const [headers, method, status] of [[{}, "HEAD", 200], [{ "if-none-match": network.etag }, "GET", 304]]) {
    const r = await ask(path, headers, method);
    assert.deepEqual([r.status, r.etag, r.cache, r.statements.length], [status, network.etag, network.cache, 1], method);
  }
  const unknown = await ask("/api/matches/m_zzzzzz/advanced/network");
  assert.deepEqual([unknown.status, unknown.statements.length], [404, 1]);
});

// GH141-i, j: a stand-in read, the fixture's statement and the families' one as JSON carries them (row_to_json): a real's
// text for a finite one, a string for NaN and ±Infinity.
test("GH141-i, j: a network not collected is a 404 in one statement; reals through JSON are the typed rows' numbers", async () => {
  const fixture = { id: "m_aaaaa1", season_id: 2025, match_id: 1, revision: "3", status: "finished", home_team_id: "t_aaaaa1", network: "ok" };
  const at = { season_id: 2025, match_id: 1 };
  const teams = [
    { ...at, internal_team_id: 2, team_id: "t_aaaaa2", team_name: "Union Sud", window_kind: "full", window_until_s: null, centralization: Infinity },
    { ...at, internal_team_id: 1, team_id: "t_aaaaa1", team_name: "Olympique Été", window_kind: "full", window_until_s: 5400.5, centralization: Number.NaN },
  ];
  const node = (id, name, passes, reals) => ({ ...at, internal_team_id: 1, player_id: id, name, shirt: 10, passes, passes_received: 4, degree: 3, strength: 7,
    avg_x: 0.1, avg_y: 52.25, betweenness: 0.3333333432674408, clustering: null, ...reals });
  const nodes = [node("p_aaaab2", "Marc Petit", 12, { avg_x: -Infinity, betweenness: Number.NaN }), node("p_aaaab1", "Élie Durand", 30, {})];
  const edges = [{ ...at, internal_team_id: 1, passes: 9, from_id: "p_aaaab1", from_name: "Élie Durand", from_shirt: 10, to_id: "p_aaaab2", to_name: "Marc Petit", to_shirt: null }];
  const json = (rows) => JSON.parse(JSON.stringify(rows, (key, value) => (typeof value === "number" && !Number.isFinite(value) ? String(value) : value)));
  const statements = [];
  const read = (network) => async (sql) => {
    statements.push(sql);
    return /api\.match_detail_fixtures/.test(sql) ? [{ ...fixture, network }] : [{ teams: json(teams), nodes: json(nodes), edges: json(edges) }];
  };
  const ask = (network) => createHandler({ read: read(network) })(new Request("https://api.test/api/matches/m_aaaaa1/advanced/network"));
  const served = await ask("ok");
  assert.deepEqual([served.status, statements.length], [200, 2]);
  assert.deepEqual(await served.json(), JSON.parse(JSON.stringify({ data: networkBody(fixture, teams, nodes, edges) })));
  statements.length = 0;
  assert.deepEqual([(await ask("pending")).status, statements.length], [404, 1]);
});

test("heatmaps in both frames", { skip }, async () => {
  const sorted = (h) => ({ ...h, players: byId((p) => p.player.id)(h.players) });
  assert.deepEqual(numbers(sorted(await read("/heatmaps"))), numbers(sorted(fixture("heatmaps"))));
  const { body } = await get(BASE + "/heatmaps?frame=home_ltr");
  assert.deepEqual(numbers(sorted(body.data)), numbers(sorted(fixture("heatmaps_home_ltr"))));
});

test("player and team profiles, and the competition catalogue", { skip }, async () => {
  const lineup = fixture("lineups").home.starters[0];
  const { body } = await get("/api/players/" + lineup.player_id);
  const photo = fixture("players").find((r) => r.player.id === lineup.player_id).player.image_url;
  assert.deepEqual(body.data, { id: lineup.player_id, name: lineup.name, image_url: photo, position_id: lineup.position_id, shirt_number: lineup.shirt_number });
  const home = fixture("match").home_team;
  assert.deepEqual((await get("/api/teams/" + home.id)).body.data, home);
  const { leagues } = (await get("/api/competitions")).body.data;
  assert.deepEqual(leagues, [{ ...fixture("match").league, seasons: ["2026/2027"], country_code: "RUS" }]);
  assert.equal((await get("/api/players/p_zzzzzz")).response.status, 404);
  assert.equal((await get("/api/pitchapi/leagues")).response.status, 404);
});

test("unknown matches, families and parameters", { skip }, async () => {
  assert.equal((await get("/api/matches/m_zzzzzz/lineups")).response.status, 404);
  assert.equal((await get(BASE + "/heatmaps?frame=away")).response.status, 400);
  assert.equal((await get(BASE + "/lineups?frame=home_ltr")).response.status, 400);
  assert.equal((await get(BASE + "/odds")).response.status, 404);
  assert.equal((await get("/api/pitchapi/matches/m_08LEIz")).response.status, 404); // no source in a route
  const first = await get(BASE + "/events");
  assert.equal((await get(BASE + "/events", { "if-none-match": first.response.headers.get("etag") })).response.status, 304);
});

test("a shot carries Agonetic's own expected goals when the base has scored it", async () => {
  const { shotsBody } = await import("../src/match-families.mjs");
  const row = { period: "first_half", team_id: "t_aaaaa1", id: "s1", x: 94, y: 30, minute: 12, xg: 0.21, xgot: 0.4, vega_xg: 0.18, outcome: "saved", is_on_target: true };
  const body = shotsBody("m_aaaaa1", [row, { ...row, id: "s2", vega_xg: null }]);
  const [scored, unscored] = body.periods[0].shots;
  assert.deepEqual([scored.expected_goals, scored.expected_goals_vega, scored.expected_goals_on_target], [0.21, 0.18, 0.4]);
  assert.equal("expected_goals_vega" in unscored, false);
});

test("shots are grouped once per period, in the order of the match, when the halves' minutes overlap", async () => {
  // First-half stoppage time and the start of the second half share minutes 45 to 60 (backend/vega/panna/FAILURE_MODES.md PN-129).
  const { shotsBody } = await import("../src/match-families.mjs");
  const shot = (id, minute, period) => ({ id, minute, period, team_id: "t_aaaaa1" });
  const rows = [shot("a", 44, "first_half"), shot("b", 46, "second_half"), shot("c", 48, "first_half"), shot("d", 49, null), shot("e", 50, "second_half"), shot("f", 120, "penalties"), shot("g", 100, "extra_time")];
  assert.deepEqual(
    shotsBody("m_aaaaa1", rows).periods.map((p) => [p.period, p.shots.map((s) => s.id).join("")]),
    [["FirstHalf", "ac"], [null, "d"], ["SecondHalf", "be"], ["ExtraTime", "g"], ["Penalties", "f"]],
  );
});

test("team statistics emit the Physical group when tracked metrics are stored and omit it otherwise", async () => {
  const { teamStatPeriods } = await import("../src/match-families.mjs");
  const base = { period_name: "all", possession_pct: 52, total_shots: 10 };
  const untracked = teamStatPeriods([base], [{ ...base, possession_pct: 48, total_shots: 8 }]);
  assert.equal(untracked[0].groups.some((g) => g.group_name === "Physical"), false);
  const tracked = teamStatPeriods(
    [{ ...base, distance_m: 116276, running_m: 24904, sprinting_m: 1731, walking_m: 41200, sprints: 96 }],
    [{ ...base, possession_pct: 48, total_shots: 8, distance_m: 108097, running_m: 22307, sprinting_m: 1702, walking_m: 39800, sprints: 97 }],
  );
  const physical = tracked[0].groups.find((g) => g.group_name === "Physical");
  assert.ok(physical, "Physical group should be present when tracked team metrics exist");
  assert.deepEqual(
    physical.items.map((item) => [item.key, item.home, item.away, item.format_type]),
    [
      ["physical_metrics_distance_covered", "116276", "108097", "distance"],
      ["physical_metrics_number_of_sprints", "96", "97", "integer"],
      ["physical_metrics_running", "24904", "22307", "distance"],
      ["physical_metrics_sprinting", "1731", "1702", "distance"],
      ["physical_metrics_walking", "41200", "39800", "distance"],
    ],
  );
});

test("the match display restores confirmed zeros and keeps raw and half reads independent", { skip }, async () => {
  const refresh = spawnSync("python3", ["-c", [
    "import sys",
    "from vega.store import connect_local",
    "db = connect_local(sys.argv[1])",
    "db.execute('SELECT agg.refresh_match_zeros(id) FROM core.competition_seasons')",
    "db.close()",
  ].join("\n"), process.env.VEGA_V2_API_NODE_TEST_DSN], {
    cwd: fileURLToPath(new URL("../../", import.meta.url)),
    encoding: "utf8",
  });
  assert.equal(refresh.status, 0, refresh.stderr);

  const stats = (players, id) => Object.fromEntries(players.find((row) => row.player.id === id).stats
    .flatMap((group) => Object.values(group.stats).map((item) => [item.key, item.stat])));
  const raw = await read("/players");
  const halvesBefore = await read("/players/halves");
  const display = await get(BASE + "/players/display");
  assert.equal(display.response.status, 200);

  const noDribbles = "p_13nLyq", noShots = "p_04vc3l", missedDribble = "p_3X9wFa";
  const shown = display.body.data;
  assert.equal(stats(raw, noDribbles).dribbles_succeeded, undefined);
  assert.deepEqual(stats(shown, noDribbles).dribbles_succeeded, {
    type: "fractionWithPercentage", value: 0, total: 0,
  });
  assert.equal(stats(raw, noShots).expected_goals, undefined);
  assert.equal(stats(shown, noShots).expected_goals.value, 0);
  assert.equal(stats(shown, noShots).total_shots.value, 0);
  assert.equal(stats(shown, noShots).ShotsOnTarget.value, 0);
  assert.deepEqual(stats(shown, missedDribble).dribbles_succeeded, stats(raw, missedDribble).dribbles_succeeded);
  assert.equal(stats(shown, "p_30KEqj").dribbles_succeeded, undefined);
  assert.equal(stats(shown, "p_3yNPPF").dribbles_succeeded, undefined);
  assert.deepEqual(await read("/players/halves"), halvesBefore);
  assert.deepEqual(await read("/players"), raw);
  const cached = await get(BASE + "/players/display", { "if-none-match": display.response.headers.get("etag") });
  assert.equal(cached.response.status, 304);
});

// Event windows: no coverage is not a zero count. Never bridge periods,
// lose rebounds, publish qualifiers, or scan unrelated seasons for one match.
test("finished match actions, ordering, coverage, prior shots and partition bounds", { skip }, async () => {
  const path = "/advanced/actions";
  assert.equal(await read(path), null);
  const { default: pg } = await import("pg");
  const admin = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await admin.connect();
  try {
    const { rows: [f] } = await admin.query("SELECT * FROM api.match_detail_fixtures WHERE id='m_08LEIz'");
    const key = [f.season_id, f.match_id];
    await admin.query(`INSERT INTO core.match_actions
      (season_id,match_id,ordinal,team_id,event_id,period_code,minute,second,x,y,type_code,outcome_code,qualifiers)
      VALUES ($1,$2,0,$3,31,1,47,10,75,46,49,1,'{}'),
             ($1,$2,1,$3,32,1,47,11,77,43,1,1,'{}'),
             ($1,$2,2,$3,3000000033,1,47,15,85,40,15,1,'{"82":"blocked"}'),
             ($1,$2,3,$3,3000000034,1,47,15,89,44,16,1,'{}'),
             ($1,$2,4,$4,35,2,45,1,23,26,8,1,'{}'),
             ($1,$2,5,$4,36,2,45,2,null,20,7,1,'{}'),
             ($1,$2,6,$4,37,2,45,4,null,null,17,1,'{"33":"card"}'),
             ($1,$2,7,$4,38,5,121,4,91,50,16,1,'{}')`, [...key, f.home_internal_id, f.away_internal_id]);
    const xmin = async () => (await admin.query("SELECT xmin::text FROM core.match_actions WHERE season_id=$1::smallint AND match_id=$2 ORDER BY ordinal", key)).rows;
    const before = await xmin();
    const statements = [];
    const handle = createHandler({ read: (sql, args) => {
      statements.push([sql, args]);
      return context.reader.read(sql, args);
    } });
    const res = await handle(new Request("https://api.test" + BASE + path));
    assert.equal(res.status, 200);
    const { data } = await res.json();
    assert.deepEqual(data.actions.map(a => [a.kind,a.chain]), [["recovery",1],["pass",1],["shot",1],["shot",1],["intercept",2]]);
    assert.equal(data.actions[2].id, "3000000033");
    assert.equal(data.actions[2].onTarget, false);
    assert.equal(data.actions[3].goal, true);
    assert.equal(data.actions[4].side, "away");
    assert.equal(data.markers[0].kind, "red");
    assert.equal(data.surface.length, 96);
    assert.ok(Number.isFinite(data.actions[0].localValue));
    assert.deepEqual(data.prior, {home:[],away:[]});
    assert.doesNotMatch(JSON.stringify(data), /qualifiers|event_id|player_id|team_id|blocked/);
    const cached = await get(BASE + path, { "if-none-match": res.headers.get("etag") });
    assert.equal(cached.response.status, 304);
    const { topics } = await read("/territory");
    assert.ok(topics.threat && topics.momentum, "the analyses its actions open are announced");
    const reads = statements.filter(([sql]) => /api\.match_(analysis_actions|shots)/.test(sql));
    assert.equal(reads.length, 2);
    for (const [sql,args] of reads) {
      const [row] = await context.reader.read("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + sql, args);
      const plan = row["QUERY PLAN"][0].Plan;
      assert.equal(plan["Temp Written Blocks"], 0);
      const inspect = n => {
        if (/^(match_actions|shots)_/.test(n["Relation Name"])) {
          assert.ok(n["Relation Name"].endsWith(String(f.season_id)), n["Relation Name"]);
          assert.ok(n["Actual Rows"] * n["Actual Loops"] <= 16384);
        }
        n.Plans?.forEach(inspect);
      };
      inspect(plan);
    }
    assert.deepEqual(await xmin(), before);
  } finally {
    await admin.end();
  }
});
