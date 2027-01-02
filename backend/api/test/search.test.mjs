// Contract tests of /api/search (relational-discovery.js on main), and of how it ranks
// players. The ranking's players are written after the seed and before the tests; the
// next test file seeds again.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import pg from "pg";
import { context, counting, get, skip } from "./context.mjs";
import { createSearchRoute, WELL_KNOWN, WORD_SEPARATORS, WORD_SPLIT } from "../src/routes/search.mjs";
import { normalizeText } from "../../../dashboard/frontend/src/model.js";

const search = (q, season = "2025/2026") => get(`/api/search?season=${encodeURIComponent(season)}&q=${encodeURIComponent(q)}`);
const found = (body, kind) => body[kind].map((r) => [r.id, r.rank]);

// The navbar's "Messi" of 2026/2027 (GET /api/search, November 2026) answered Messias,
// Messi Bouli, Junior Messias, Lionel Messi, Manoel Messias, Rayane Messi: the names
// beginning with "messi" first. Lionel Messi has his public id, the others fixture ids.
// (player, public id, name, club, match): the seed's clubs and finished matches of
// 2025/2026; Stade Nord (3) is the club of four of them.
const PLAYERS = [
  [9001, "p_1mZO3B", "Lionel Messi", 2, 4],
  [9002, "p_mesbou", "Messi Bouli", 1, 5],
  [9003, "p_rayms1", "Rayane Messi", 4, 5],
  // Two players of one name, written in the other order than their public ids.
  [9004, "p_zmessi", "Messias", 4, 4],
  [9005, "p_amessi", "Messias", 1, 3],
  [9006, "p_junmes", "Junior Messias", 3, 2],
  [9007, "p_manmes", "Manoel Messias", 4, 2],
  [9008, "p_andmes", "Andrea Messineo", 3, 3],
  [9009, "p_mesozi", "Mesut Özil", 3, 2],
  [9010, "p_jamrod", "James Rodríguez", 3, 3],
  [9011, "p_ngolok", "N'Golo Kanté", 2, 1],
  // Of Union Sud, the club of the seed's Hugo Sud.
  [9012, "p_hugmar", "Hugo Martin", 4, 4],
  // His name is the query, but he did not play in the season.
  [9013, "p_messi0", "Messi", null, null],
];

let owner;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  for (const [id, key, name, team, match] of PLAYERS) {
    await owner.query("INSERT INTO core.players(id,name) VALUES ($1,$2)", [id, name]);
    await owner.query("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi',$1,$2)", [key, id]);
    if (team)
      await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) VALUES (2025,$1,$2,$3,true)", [match, team, id]);
  }
});
after(() => owner?.end());

test("search: players by name, alias and context; clubs by name and initials", { skip }, async () => {
  const { response, body } = await search("Élie");
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(body).sort(), ["clubs", "clubsHasMore", "generation", "players", "playersHasMore", "season"]);
  assert.deepEqual(body.players, [{
    kind: "players", id: "p_aaaab1", name: "Élie Durand", imageUrl: "https://img.example/p1.png", meta: "Olympique Été", outside: false, rank: 1,
  }]);
  assert.deepEqual([body.generation, body.season, body.playersHasMore, body.clubsHasMore], ["7", "2025/2026", false, false]);
  assert.deepEqual(found((await search("cr7")).body, "players"), [["p_aaaab4", 0]]);
  // Several terms: each in the name, the team or the league of the season.
  assert.deepEqual(found((await search("durand olympique")).body, "players"), [["p_aaaab1", 2]]);
  assert.deepEqual(found((await search("durand racing")).body, "players"), []);
  const sud = (await search("sud")).body;
  // A whole word of his name (rank 1), wherever it stands.
  assert.deepEqual(found(sud, "players"), [["p_aaaab3", 1]]);
  assert.deepEqual(sud.clubs, [{ kind: "clubs", id: "t_aaaaa4", name: "Union Sud", imageUrl: null, meta: "Ligue 1", outside: false, rank: 2 }]);
  assert.deepEqual(found((await search("us")).body, "clubs"), [["t_aaaaa4", 0]]); // Union Sud's initials
  assert.deepEqual(found((await search("olympique")).body, "clubs"), [["t_aaaaa1", 1]]);
});

test("a numbered club keeps its initials with or without the number", { skip }, async () => {
  const key = "t_aaaaa3";
  const { rows: [{ team_id: id, name }] } = await owner.query("SELECT team_id,name FROM api.team_keys WHERE public_id=$1", [key]);
  const rename = (label) => owner.query("UPDATE core.teams SET name=$2 WHERE id=$1", [id, label]);
  const check = async (q, rank) => {
    for (const scope of ["", "&only=clubs", "&team=club"]) {
      const { body } = await get(`/api/search?season=2025%2F2026&q=${encodeURIComponent(q)}${scope}`);
      assert.deepEqual(found(body, "clubs").filter(([k]) => k === key), rank == null ? [] : [[key, rank]], q + scope);
    }
  };
  try {
    await rename("1. FC Union Berlin");
    await check("Berlin", 2);
    await check("1. fub", 0);
    await check("1fu", 2);
    await check("fub", 0);
    await check("1FUB", 0);
    await check("2fub", null);
    await rename("1860 München");
    await check("1860m", 0);
    await check("1860", 1);
    await check("munchen", 2);
    await check("1m", null);
    await rename("FC Union Berlin");
    await check("fub", 0);
    await check("1fub", null);
  } finally {
    await rename(name);
  }
});

test("search: season membership, short queries, validation and 304", { skip }, async () => {
  const other = (await search("elie", "2024/2025")).body;
  assert.deepEqual([other.players, other.clubs], [[], []]);
  assert.deepEqual((await search("e")).body, { players: [], clubs: [], playersHasMore: false, clubsHasMore: false });
  assert.equal((await get("/api/search?q=elie")).response.status, 400);
  assert.equal((await search("a b c d e f g h i")).response.status, 400);
  const first = await search("elie");
  const again = await get("/api/search?season=2025%2F2026&q=elie", { "if-none-match": first.response.headers.get("etag") });
  assert.equal(again.response.status, 304);
  const tag = first.response.headers.get("etag");
  assert.match(tag, /^W\/"search-v6-/);
  const old = await get("/api/search?season=2025%2F2026&q=elie", { "if-none-match": tag.replace("-v6-", "-v5-") });
  assert.equal(old.response.status, 200);
  assert.deepEqual(old.body, first.body);
});

test("search ranks whole words of a name first, wherever they stand, then a fragment by the share of its word", { skip }, async () => {
  const messi = (await search("Messi")).body;
  // Three names holding the word, alphabetically; then "messi" as 5/7 of Messias, before
  // 5/8 of Andrea Messineo (past the six, with the second Messias). The Messi who did not
  // play in the season is not there, though his name is the query.
  assert.deepEqual(found(messi, "players"), [
    ["p_1mZO3B", 1], ["p_mesbou", 1], ["p_rayms1", 1], ["p_junmes", 2], ["p_manmes", 2], ["p_amessi", 2],
  ]);
  assert.deepEqual(messi.players.map((p) => p.name).slice(0, 3), ["Lionel Messi", "Messi Bouli", "Rayane Messi"]);
  assert.equal(messi.playersHasMore, true);
  assert.deepEqual(found((await search("Messi", "2024/2025")).body, "players"), []);
  // The exact name first, accents, case and separators aside; the same words in another
  // order are whole words.
  for (const q of ["Lionel Messi", "LIONEL messi"]) assert.deepEqual(found((await search(q)).body, "players"), [["p_1mZO3B", 0]], q);
  assert.deepEqual(found((await search("messi lionel")).body, "players"), [["p_1mZO3B", 1]]);
  assert.deepEqual(found((await search("messias")).body, "players"), [["p_amessi", 0], ["p_zmessi", 0], ["p_junmes", 1], ["p_manmes", 1]]);
  assert.deepEqual(found((await search("ÖZIL")).body, "players"), [["p_mesozi", 1]]);
  assert.deepEqual(found((await search("mesut ozil")).body, "players"), [["p_mesozi", 0]]);
  for (const q of ["N'Golo Kanté", "n golo kante", "N’GOLO-KANTE", "n.golo  kanté"])
    assert.deepEqual(found((await search(q)).body, "players"), [["p_ngolok", 0]], q);
  for (const q of ["golo", "kante golo"]) assert.deepEqual(found((await search(q)).body, "players"), [["p_ngolok", 1]], q);
  // Equal shares (3/5): the term beginning its word first (Mesut before James); every
  // fragment after the whole words, so "mes" keeps six of its eleven names.
  const mes = (await search("mes")).body;
  assert.deepEqual(found(mes, "players"), [
    ["p_1mZO3B", 2], ["p_mesbou", 2], ["p_mesozi", 2], ["p_rayms1", 2], ["p_jamrod", 2], ["p_junmes", 2],
  ]);
  assert.equal(mes.playersHasMore, true);
  // Typed characters are literal.
  for (const q of ["me%si", "mes_i", "m\\essi"]) assert.deepEqual((await search(q)).body.players, [], q);
});

test("a well-known player comes first under any of his names, and keeps his rank", { skip }, async () => {
  const value = (id, eur, at = "2024-01-01", source = "transfermarkt") => owner.query("INSERT INTO core.player_market_values(player_id,valued_at,value_eur,source,as_of) VALUES ($1,$2,$3,$4,'2025-01-01')", [id, at, eur, source]);
  // (player, public id, name): as the source stores them; all of them played in 2025/2026.
  const people = [[9020, "p_vinic1", "Vinicius"], [9021, "p_vinic2", "Vinícius"], [9022, "p_vinabn", "Abner Vinícius"], [9023, "p_vinjun", "Vinícius Júnior"], [9024, "p_vinita", "Vinicius Tavares"]];
  for (const [id, key, name] of people) {
    await owner.query("INSERT INTO core.players(id,name) VALUES ($1,$2)", [id, name]);
    await owner.query("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('player','pitchapi',$1,$2)", [key, id]);
    await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) VALUES (2025,4,2,$1,true)", [id]);
  }
  const before = [["p_vinic1", 0], ["p_vinic2", 0], ["p_vinabn", 1], ["p_vinita", 1], ["p_vinjun", 1]];
  assert.deepEqual(found((await search("vinicius")).body, "players").sort(), [...before].sort());
  assert.notEqual(found((await search("vinicius")).body, "players")[0][0], "p_vinjun");
  try {
    // The dearest day of a career counts, not the last; under the bound, or from another source, nothing does.
    await value(9023, 200e6);
    await value(9023, 5e6, "2025-01-01");
    await value(9022, WELL_KNOWN - 1);
    await value(9024, 90e6, "2024-01-01", "pitchapi");
    for (const text of ["vinicius", "VINÍCIUS", "vinici", "vin"]) assert.equal(found((await search(text)).body, "players")[0][0], "p_vinjun", text);
    assert.deepEqual(found((await search("vinicius")).body, "players").slice(0, 3), [["p_vinjun", 1], ["p_vinic1", 0], ["p_vinic2", 0]]);
    // Not before a player whose name answers better: a fragment of his is no name of his.
    assert.deepEqual(found((await search("vinicius tavares")).body, "players"), [["p_vinita", 0]]);
    await value(9024, 30e6);
    assert.deepEqual(found((await search("vinicius")).body, "players").slice(0, 2), [["p_vinjun", 1], ["p_vinita", 1]]);
  } finally {
    await owner.query("DELETE FROM core.player_market_values WHERE player_id BETWEEN 9020 AND 9024");
    await owner.query("DELETE FROM core.lineup_players WHERE player_id BETWEEN 9020 AND 9024");
    await owner.query("DELETE FROM core.provider_ids WHERE entity_type='player' AND entity_id BETWEEN 9020 AND 9024");
    await owner.query("DELETE FROM core.players WHERE id BETWEEN 9020 AND 9024");
  }
});

test("search ranks a name holding every term before one that needs the club or the league", { skip }, async () => {
  // Hugo Sud holds both words; Hugo Martin needs his club, Union Sud.
  assert.deepEqual(found((await search("sud hugo")).body, "players"), [["p_aaaab3", 1], ["p_hugmar", 2]]);
  // With a club (Stade Nord) or a league (Ligue 1) for the other term, the name decides as
  // above: 5/7 before 5/8, then for "mes" the beginning of a word at equal share.
  assert.deepEqual(found((await search("messi nord")).body, "players"), [["p_junmes", 2], ["p_andmes", 2]]);
  assert.deepEqual(found((await search("mes nord")).body, "players"), [["p_mesozi", 2], ["p_jamrod", 2], ["p_junmes", 2], ["p_andmes", 2]]);
  const league = (await search("messi ligue")).body;
  assert.deepEqual(found(league, "players"), [
    ["p_1mZO3B", 2], ["p_mesbou", 2], ["p_rayms1", 2], ["p_junmes", 2], ["p_manmes", 2], ["p_amessi", 2],
  ]);
  assert.equal(league.playersHasMore, true);
  // An alias is exact typed whole only; with another word it is one whole word among them.
  assert.deepEqual(found((await search("cr7 test")).body, "players"), [["p_aaaab4", 1]]);
  assert.deepEqual(found((await search("cr7 racing")).body, "players"), [["p_aaaab4", 2]]);
});

// Names of 2026/2027 (GET /api/read/players and /api/read/clubs, December 2026) and what a visitor types.
const LETTERS = {
  players: [
    ["M. Ødegaard", "odegaard"], ["Łukasz Zjawiński", "lukasz"], ["N. Đorđević", "dordevic"], ["E. Kılınç", "kilinc"],
    ["R. Højlund", "hojlund"], ["A. Guðmundsson", "gudmundsson"], ["Þórri Mar Þórisson", "thorisson"],
  ],
  clubs: [
    ["FK Bodø / Glimt", "bodo"], ["FK Bodø / Glimt", "bodö"], ["FC København", "kobenhavn"], ["SC Preußen 06 Münster", "preussen"],
    ["FC Nordsjælland", "nordsjaelland"], ["US Vandœuvre", "vandoeuvre"],
  ],
};

test("a letter Unicode does not decompose is found typed plainly or as it is, wherever a name is searched", { skip }, async () => {
  const read = async (path, q) => (await get(`${path}&season=2025/2026&q=${encodeURIComponent(q)}`)).body.data;
  const as = async (kind, key, names, check) => {
    const [{ id, name }] = (await owner.query(`SELECT ${kind}_id id,name FROM api.${kind}_keys WHERE public_id=$1`, [key])).rows;
    const rename = (written) => owner.query(`UPDATE core.${kind}s SET name=$2 WHERE id=$1`, [id, written]);
    try {
      for (const [written, typed] of names) {
        await rename(written);
        for (const q of [typed, written, written.toUpperCase()]) await check(q, `${q}: ${written}`);
        const [stored] = (await owner.query(`SELECT search_key,search_name FROM api.${kind}_keys WHERE ${kind}_id=$1`, [id])).rows;
        assert.equal(stored.search_key, normalizeText(written));
        // What the read API of the previous Deploy compares does not change under it.
        assert.equal(stored.search_name, written.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
      }
    } finally {
      await rename(name);
    }
  };
  await as("player", "p_aaaab1", LETTERS.players, async (q, label) => {
    assert.deepEqual((await search(q)).body.players.map((p) => p.id), ["p_aaaab1"], label);
    for (const scope of ["leagues=all", "league=l_3FJFUl", "leagues=all&venue=home"])
      assert.deepEqual((await read(`/api/read/players?depth=full&${scope}&minutes=0`, q)).players.map((p) => p.playerId), ["p_aaaab1"], `${label} ${scope}`);
  });
  await as("team", "t_aaaaa3", LETTERS.clubs, async (q, label) => {
    assert.deepEqual((await search(q)).body.clubs.map((c) => c.id), ["t_aaaaa3"], label);
    assert.deepEqual((await read("/api/read/clubs?leagues=all", q)).clubs.map((c) => c.id), ["t_aaaaa3"], label);
    assert.ok((await read("/api/fixtures?status=all", q)).matches.length > 0, label);
  });
  await as("team", "t_aaaaa3", [["Ørn Horsens", "oh"]], async () => {
    for (const q of ["oh", "øh"]) assert.deepEqual(found((await search(q)).body, "clubs"), [["t_aaaaa3", 0]], q);
  });
});

test("search cuts a name into words at the characters that cut the terms", () => {
  const separators = Array.from({ length: 0x10000 }, (_, code) => String.fromCharCode(code)).filter((c) => WORD_SPLIT.test(c));
  assert.deepEqual([...WORD_SEPARATORS].sort(), separators.sort());
});

test("the full directory matches displayed and official club names before counting and paging", { skip }, async () => {
  const keys = ["t_aaaaa3", "t_aaaaa4"];
  const { rows } = await owner.query("SELECT team_id,name FROM api.team_keys WHERE public_id=ANY($1::text[]) ORDER BY public_id", [keys]);
  const rename = (index, name) => owner.query("UPDATE core.teams SET name=$2 WHERE id=$1", [rows[index].team_id, name]);
  const page = async (q, analysis = 0, page = 1) => {
    const url = `/api/read/clubs?leagues=all&season=2025/2026&limit=1&page=${page}&analysis=${analysis}&q=${encodeURIComponent(q)}`;
    const { response, body } = await get(url);
    assert.equal(response.status, 200);
    return [body.pagination.total, ...body.data.clubs.map(c => c.id)];
  };
  try {
    for (const [official, shown] of [
      ["Manchester City", "Man City"], ["Wolverhampton Wanderers", "Wolves"],
      ["Association Jeunesse Auxerroise", "Auxerre"], ["Stade Rennais FC", "Rennes"],
    ]) {
      await rename(0, official);
      assert.deepEqual(await page(shown), [1, keys[0]], shown);
      assert.deepEqual(await page(shown.slice(1).toUpperCase(), 1), [1, keys[0]], shown);
      assert.deepEqual(await page(official), [1, keys[0]], official);
    }
    await rename(1, "Rennes Academy");
    assert.deepEqual(await page("Rennes", 1, 1), [2, keys[1]]);
    assert.deepEqual(await page("Rennes", 1, 2), [2, keys[0]]);
    assert.deepEqual(await page("%"), [0]);
    assert.deepEqual(await page("_"), [0]);
  } finally {
    for (const [index, row] of rows.entries()) await rename(index, row.name);
  }
});

test("search: team=club names a player's last club, and the search without it keeps his last team", { skip }, async () => {
  const path = "/api/search?season=2025%2F2026&q=kante", club = path + "&team=club", metas = (body) => body.players.map((p) => p.meta);
  const before = await get(path);
  assert.deepEqual(metas(before.body), ["Racing Club"]);
  assert.deepEqual(metas((await get(club)).body), metas(before.body));
  assert.notEqual((await get(club)).response.headers.get("etag"), before.response.headers.get("etag"));
  // The club he played for that day becomes a national team: he has no other match in the season.
  const { rows: [{ team_id: team }] } = await owner.query("SELECT team_id FROM core.lineup_players WHERE player_id=9011");
  await owner.query("UPDATE core.teams SET is_national=true WHERE id=$1", [team]);
  try {
    const ask = counting();
    assert.deepEqual(metas((await ask(path)).body), metas(before.body));
    assert.deepEqual(metas((await ask(club)).body), [""]);
  } finally { await owner.query("UPDATE core.teams SET is_national=false WHERE id=$1", [team]); }
  for (const bad of [path + "&team=", path + "&team=national", club + "&only=clubs"]) assert.equal((await get(bad)).response.status, 400, bad);
});

test("search: only=clubs has its own validator, the same limits and no player work", { skip }, async () => {
  const ask = counting(), path = "/api/search?season=2025%2F2026&q=sud", clubs = path + "&only=clubs";
  const { response, body } = await get(path);
  assert.equal(response.headers.get("x-vega-search-only"), "clubs");
  assert.ok(body.players.length && body.clubs.length);
  const fullTag = response.headers.get("etag"), narrow = await ask(clubs, { "if-none-match": fullTag });
  assert.equal(narrow.status, 200);
  assert.deepEqual(narrow.body, { ...body, players: [], playersHasMore: false });
  assert.ok(narrow.etag && narrow.etag !== fullTag);
  assert.equal(narrow.cache, response.headers.get("cache-control"));
  assert.deepEqual((await ask(path, { "if-none-match": narrow.etag })).body, body);
  for (const [headers, method, status] of [[{}, "HEAD", 200], [{ "if-none-match": narrow.etag }, "GET", 304]]) {
    const hit = await ask(clubs, headers, method);
    assert.deepEqual([hit.status, hit.body, hit.etag, hit.statements.length], [status, null, narrow.etag, 1]);
  }
  for (const bad of [path + "&only=", path + "&only=players", clubs + "&only=clubs", clubs + "&extra=1",
    clubs.replace("sud", "a+b+c+d+e+f+g+h+i"), clubs.replace("sud", "s%00d"), clubs.replace("sud", "a".repeat(101)), clubs.replace("2025", "bad")]) {
    const denied = await ask(bad);
    assert.deepEqual([denied.status, denied.statements.length], [400, 0], bad);
  }
  assert.deepEqual((await ask(clubs.replace("sud", "s"))).body, (await search("s")).body);
});

test("clubs alone use the generation that returned the rows, even if it changed after validation", async () => {
  const path = "/api/search?season=2025%2F2026&q=union&only=clubs";
  let version = "1", calls = 0;
  const route = createSearchRoute(async (sql) => {
    calls++;
    assert.match(sql, /api\.publication/);
    if (sql.includes("api.team_keys")) return version ? [{ version, players: [], clubs: [] }] : [];
    return [{ version: "2", season_id: 2025 }];
  });
  const run = (headers) => route(new Request("https://api.test" + path, { headers }), "/api/search", new URLSearchParams(path.split("?")[1]));
  const first = await run();
  assert.equal(calls, 1, "the clubs read the season label and the publication directly");
  version = "3";
  const moved = await run({ "if-none-match": first.headers.get("etag") });
  assert.equal((await moved.json()).generation, "3");
  assert.equal(moved.headers.get("etag"), (await run()).headers.get("etag"));
  version = null;
  await assert.rejects(run(), { status: 503 });
});

test("search: clubs alone keep seasonal membership, ties, limits and order without reading player tables", { skip }, async () => {
  await owner.query("INSERT INTO core.teams(id,name) SELECT 8000+n,CASE WHEN n<4 THEN 'Étoile' ELSE 'Étoile '||n END FROM generate_series(1,7)n");
  await owner.query("INSERT INTO core.team_seasons(team_id,competition_season_id) SELECT 8000+n,1 FROM generate_series(2,7)n");
  const run = async (q, season, only) => {
    const reads = [];
    const route = createSearchRoute((sql, values) => {
      reads.push({ sql, values });
      return context.reader.read(sql, values);
    });
    const params = new URLSearchParams({ q, season, ...(only ? { only: "clubs" } : {}) });
    const response = await route(new Request("https://api.test/api/search?" + params), "/api/search", params);
    assert.equal(response.status, 200);
    if (only) {
      assert.equal(reads.length, 1);
      for (const { sql } of reads) assert.doesNotMatch(sql, /api\.player/);
    }
    return { body: await response.json(), ...reads.at(-1) };
  };
  for (const [q, season = "2025/2026"] of [["Etoile"], ["OLYMPIQUE ÉTÉ"], ["us"], ["ud"], ["s_d"], ["s%d"], ["Etoile", "2024/2025"]]) {
    const full = await run(q, season, false), narrow = await run(q, season, true);
    assert.deepEqual(narrow.body, { ...full.body, players: [], playersHasMore: false }, q);
    if (q === "Etoile" && season === "2025/2026") {
      assert.equal(narrow.body.clubsHasMore, true);
      assert.deepEqual(narrow.body.clubs.map((club) => club.rank), [0, 0, 1, 1]);
    }
    assert.deepEqual(narrow.values, full.values.slice(0, narrow.values.length));
    const diff = await context.reader.read(`WITH a AS (SELECT version,clubs::jsonb FROM (${full.sql}) f),
      b AS (SELECT version,clubs::jsonb FROM (${narrow.sql}) n)
      (TABLE a EXCEPT ALL TABLE b) UNION ALL (TABLE b EXCEPT ALL TABLE a)`, full.values);
    assert.deepEqual(diff, [], q);
    const [report] = await context.reader.read("EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) " + narrow.sql, narrow.values);
    const plan = report["QUERY PLAN"][0].Plan;
    assert.equal(plan["Temp Written Blocks"], 0);
    assert.doesNotMatch(JSON.stringify(plan), /lineup_players|player_match_stats/);
    assert.ok(plan["Shared Hit Blocks"] + plan["Shared Read Blocks"] < 1000);
  }
});
