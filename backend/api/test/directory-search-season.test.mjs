/**
 * Red before code: docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, part B, whose items name the tests, and
 * docs/audits/2026-12-26/FAILURE_MODES_PLAYER_LIST.md (PL items).
 * A text searched in the directory without a condition on the matches: the season's rows; then what its statement reads.
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { skip } from "./context.mjs";
import { ask, bare, everyPage, fold, identity, LIMIT, owner, plain, plan, scans } from "./directory-search.mjs";

const ROWS = [["minutes=0", false], ["minutes=1", true]];
// Enough leagues for the players to be found first, as in the directory's own search (eleven); two of them have nobody this season.
const TWO = "leagues=l_wideAA,l_wideBB", FOUR = `${TWO},l_absntA,l_absntB`;
test("2026-12-25 B1-B3: one word on the season's rows: the players whose text holds it, on every page", { skip }, async () => {
  const words = ["egal", "reserviste", "31005", "31012", "31039", "ligue", "large", "joueur", "banc", "33003", "7", "la", "b", "%", "_", "zzzz"], benched = [];
  for (const [minutes, played] of ROWS) {
    const everyone = await plain("TRUE", played);
    for (const word of words) {
      const wanted = identity(everyone.filter((r) => fold(r.text).includes(word))), last = Math.max(1, Math.ceil(wanted.length / LIMIT));
      for (const page of new Set([1, 2, last])) {
        const answer = await ask(`${minutes}&limit=${LIMIT}&page=${page}&q=${encodeURIComponent(word)}`);
        assert.ok(answer.statements.some((s) => /players:rollup/.test(s.sql)), "the season's rows");
        assert.deepEqual([answer.total, identity(answer.players)], [wanted.length, wanted.slice((page - 1) * LIMIT, page * LIMIT)], `${minutes}, ${word}, page ${page}`);
      }
      if (!played && /^310/.test(word)) benched.push(...everyone.filter((r) => r.matches === 0 && r.text.startsWith("Banc") && r.text.includes(word)));
    }
  }
  assert.ok(benched.length > 0, "a club found by a player who did not play for it");
});
test("2026-12-25 B4: one word with an order, a position, a club or a threshold: the same players as the list without it", { skip }, async () => {
  const texts = new Map((await plain("TRUE", false)).map((r) => [r.id, fold(r.text)]));
  for (const more of ["sort=goals&basis=total", "sort=score", "ranking=goals", "sort=name&minutes=0", "group=O", "stats=goals:1", "gmin=60", "teams=t_w31005,t_w31006"]) {
    const all = await everyPage(more);
    for (const word of ["egal", "31005", "la", "banc"]) {
      const everyone = all.filter((p) => texts.get(p.id).includes(word)), page = await ask(`${more}&limit=20&page=2&q=${word}`);
      assert.deepEqual([page.total, page.players], [everyone.length, everyone.slice(20, 40)], `${more}, ${word}: every field`);
    }
  }
});
test("2026-12-25 B7, B8: a text in chosen leagues, and a deep page: the same players as the whole list without them", { skip }, async () => {
  const LEAGUES = "leagues=l_wideAA,l_wideBB", ONE = "league=l_wideBB";
  for (const [scope, where] of [[LEAGUES, "a.competition_season_id IN(31000,31001)"], [ONE, "a.competition_season_id=31001"]]) {
    const texts = new Map((await plain(where, false)).map((r) => [r.id, fold(r.text)]));
    for (const more of ["minutes=0", "ranking=grade", "gmin=50", "group=O&ranking=goals&basis=total", "sort=score", "pos=D&sort=name&direction=asc", "ranking=clinical", "teams=t_w31005,t_w31006&minutes=0"]) {
      const all = await everyPage(`${scope}&${more}`);
      for (const text of ["egal 7", "31005", "la", "club large 31012", "banc", "zzzz"]) {
        const wanted = all.filter((p) => texts.get(p.id).includes(text)), name = `${scope}, ${more}, ${text}`;
        const page = await ask(`${scope}&${more}&limit=20&page=2&q=${encodeURIComponent(text)}`);
        assert.deepEqual([page.total, page.players], [wanted.length, wanted.slice(20, 40)], `${name}: second page, every field`);
        if (text === "egal 7") assert.deepEqual(await everyPage(`${scope}&${more}&q=${encodeURIComponent(text)}`), wanted, `${name}: whole`);
      }
    }
  }
  for (const more of ["pos=D", "sort=goals&basis=total", "ranking=grade", "venue=home", "sort=matches&direction=asc"]) {
    const all = await everyPage(more), deep = await ask(`${more}&limit=100&page=7`);
    assert.ok(all.length > 650, `${more}: ${all.length} players`);
    assert.deepEqual([deep.total, deep.players], [all.length, all.slice(600, 700)], `${more}: page 7`);
  }
});

const rowsOf = (nodes, relation) => scans(nodes, relation).reduce((sum, n) => sum + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)), 0);
test("2026-12-25 B5: one word reads the rows of the players who have it, not the season's", { skip }, async () => {
  const season = Number((await owner.query("SELECT count(*) n FROM api.player_list_editions WHERE season_id=2025")).rows[0].n);
  for (const [scope, word] of ["", `${FOUR}&`].flatMap((leagues) => ["33003", "31012", "zzzz"].map((q) => [leagues, q]))) {
    const { nodes, temp } = await plan(`${scope}minutes=0&limit=${LIMIT}&q=${word}`, "4MB", /players:rollup/), reads = scans(nodes, "player_list_editions").filter((n) => n["Node Type"] !== "Index Only Scan");
    const read = reads.reduce((sum, n) => sum + n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0)), 0);
    assert.equal(temp, 0, scope + word);
    assert.ok(read < season / 4, `${scope}${word}: ${read} rows of the ${season} of the season`);
  }
});
test("2026-12-25 B6: a word hundreds have, in an order that ties them: the players found are read as a list, never once per tied player", { skip }, async () => {
  for (const order of ["sort=goals&direction=asc", "sort=matches&direction=asc"]) {
    const { nodes } = await plan(`minutes=1&limit=${LIMIT}&q=ligue&basis=total&${order}`, "4MB", /players:rollup/), found = nodes.filter((n) => n["CTE Name"] === "filtered");
    assert.ok(found.some((n) => n["Actual Rows"] > 1000), "hundreds of players found");
    assert.ok(found.every((n) => n["Actual Loops"] <= 1), `${order}: the list read ${Math.max(...found.map((n) => n["Actual Loops"]))} times`);
  }
});
// What the planner knows of a season that has just begun, or of a table not analyzed yet: nothing.
const UNKNOWN = ["editions", "teams", "positions"].map((name) => `SELECT pg_clear_relation_stats('agg','player_list_${name}');
  SELECT pg_clear_attribute_stats('agg','player_list_${name}',attname,false) FROM pg_attribute WHERE attrelid='agg.player_list_${name}'::regclass AND attnum>0 AND NOT attisdropped`).join(";");
test("2026-12-25 B7: a text in chosen leagues, whatever the planner expects: the leagues' rows read a few times, never once per player found", { skip }, async () => {
  const league = Number((await owner.query("SELECT count(*) n FROM api.player_list_editions WHERE competition_season_id IN(31000,31001)")).rows[0].n);
  for (const query of ["leagues=l_wideAA,l_wideBB&q=la", "leagues=l_wideAA,l_wideBB&q=egal&group=O&ranking=goals", "leagues=l_wideAA,l_wideBB&q=egal&gmin=20"]) for (const known of ["", UNKNOWN]) {
    const { nodes, temp } = await plan(`${query}&limit=${LIMIT}`, "4MB", /players:rollup/, known), name = `${query}, ${known ? "nothing known" : "known"}`;
    const most = Math.max(...nodes.map((n) => n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0) + (n["Rows Removed by Join Filter"] ?? 0))));
    assert.equal(temp, 0, name);
    assert.ok(most < league * 10, `${name}: a step of ${most} rows for the ${league} of the leagues`);
    // Without nested loops, a joined view is read whole: every season's matches, every player's name and photo.
    for (const table of ["matches", "players", "assets"]) assert.ok(rowsOf(nodes, table) <= 2 * LIMIT, `${name}: ${rowsOf(nodes, table)} rows of ${table}`);
  }
});
test("2026-12-25 B8: a deep page with a position and a grade: the list read once, not once per player before it", { skip }, async () => {
  for (const known of ["", UNKNOWN]) {
    const { nodes } = await plan("pos=D&gmin=20&limit=100&page=6", "4MB", /players:rollup/, known), found = nodes.filter((n) => n["CTE Name"] === "filtered" || n["CTE Name"] === "page_prefix");
    assert.ok(found.some((n) => n["Actual Rows"] >= 500), "hundreds of players before the page");
    assert.ok(found.every((n) => n["Actual Loops"] <= 1), `the list read ${Math.max(...found.map((n) => n["Actual Loops"]))} times`);
  }
});

test("2026-12-26 PL1: every competition by the score: the season's scores read once, not once per player", { skip }, async () => {
  // A quarter of the players have no level: theirs is the score of the other table.
  await owner.query("DELETE FROM agg.player_level WHERE season_id=2025 AND player_id>30000 AND player_id%4=0; UPDATE agg.player_power SET score=score/2 WHERE season_id=2025 AND player_id>30000 AND player_id%4=0; ANALYZE agg.player_level");
  for (const query of ["sort=score", "ranking=score", "smin=10&sort=goals"]) {
    const { nodes, temp } = await plan(`${query}&minutes=0&limit=${LIMIT}`, "4MB", /players:rollup/), reads = [...scans(nodes, "player_level"), ...scans(nodes, "player_power")];
    assert.ok(reads.length >= 2, `${query}: both tables of scores`);
    assert.equal(temp, 0, query);
    const loops = Math.max(...reads.map((n) => n["Actual Loops"]));
    assert.ok(loops <= LIMIT, `${query}: a table of scores read ${loops} times`);
  }
  const scores = new Map((await owner.query("SELECT k.public_id id,coalesce(l.score,w.score)::float8 score FROM api.player_keys k LEFT JOIN agg.player_level l ON l.season_id=2025 AND l.player_id=k.player_id LEFT JOIN agg.player_power w ON w.season_id=2025 AND w.player_id=k.player_id WHERE k.player_id>30001")).rows.map((r) => [r.id, r.score]));
  const read = (await everyPage("sort=score&minutes=0")).filter((p) => scores.has(p.id));
  assert.ok(read.length > 2900, `${read.length} players`);
  assert.ok(read.every((p, i) => !i || scores.get(p.id) <= scores.get(read[i - 1].id)), "the order of the level, or of the other table without one");
});
test("2026-12-26 PL2: an order that is not the grade: the grades of the page's players, not of the season's", { skip }, async () => {
  for (const query of ["sort=goals&basis=total", "ranking=goals", "sort=score", `${FOUR}&sort=goals`]) {
    const { nodes } = await plan(`${query}&minutes=0&limit=${LIMIT}`, "4MB", /players:rollup/), read = rowsOf(nodes, "player_grade_editions");
    assert.ok(read > 0 && read <= 10 * LIMIT, `${query}: ${read} grades read for ${LIMIT} players`);
  }
  const { players } = await ask(`sort=goals&basis=total&minutes=0&limit=${LIMIT}`), graded = new Map((await everyPage("sort=grade&basis=total&minutes=0")).map((p) => [p.id, p]));
  assert.ok(players.some((p) => p.grade !== null));
  for (const player of players) assert.deepEqual(player, graded.get(player.id));
});
test("2026-12-26 PL3: a page ordered by a number: the players of the whole list, ties, nobody's number and rounding included", { skip }, async () => {
  // Many players with one score: they go by name, across the page's end too.
  await owner.query("UPDATE agg.player_level SET score=50 WHERE season_id=2025 AND player_id BETWEEN 30990 AND 31050");
  const sizes = [1, 20, 100];
  for (const more of ["sort=goals&basis=total", "sort=goals&direction=asc&basis=total", "sort=xg", "sort=xg&direction=asc", "ranking=goals&basis=per90", "sort=finishingDelta", "sort=finishingDelta&direction=asc", "sort=score", "sort=score&direction=asc",
    "ranking=score&group=O", "sort=grade&direction=asc", "sort=minutes&direction=asc", `${FOUR}&sort=assists`, "stats=xg:0.3&sort=xg&direction=asc"]) {
    const all = await everyPage(`${more}&minutes=0`);
    assert.ok(all.length > 190, `${more}: ${all.length}`);
    for (const [i, limit] of sizes.entries()) for (const page of new Set([1, 3 - i, Math.min(Math.ceil(all.length / limit), Math.floor(500 / limit))])) {
      const answer = await ask(`${more}&minutes=0&limit=${limit}&page=${page}`);
      assert.deepEqual([answer.total, answer.players], [all.length, all.slice((page - 1) * limit, page * limit)], `${more}: ${limit} players, page ${page}`);
    }
  }
});
test("2026-12-26 PL4: minutes asked, whole or not: the players of the list without them who have as many", { skip }, async () => {
  const all = await everyPage("sort=name&direction=asc&minutes=0");
  for (const [name, value, kept] of [["minutes", 45, (p, v) => p.matches > 0 && p.minutes >= v], ["minTotalMinutes", 180, (p, v) => p.profile.minutes >= v]])
    for (const v of [value, value + 0.5, 1]) {
      const wanted = all.filter((p) => kept(p, v)), found = await everyPage(`sort=name&direction=asc${name === "minutes" ? "" : "&minutes=0"}&${name}=${v}`);
      assert.ok(wanted.length > 20 && (v === 1 || wanted.length < all.length), `${name}=${v}: ${wanted.length} of ${all.length}`);
      assert.deepEqual(identity(found), identity(wanted), `${name}=${v}`);
    }
});
test("2026-12-26 PL5: a text in many leagues: the same answer as in the two that have players, and its reads whatever the planner expects", { skip }, async () => {
  for (const more of ["minutes=0", "sort=goals&basis=total", "group=O&ranking=score&gmin=20", "teams=t_w31005,t_w31006&minutes=0", "pos=D&sort=name&direction=asc"])
    for (const text of ["egal", "egal 7", "31005", "ligue", "la", "club large 31012", "banc", "réserviste", "zzzz"]) for (const page of [1, 2]) {
      const query = `${more}&limit=20&page=${page}&q=${encodeURIComponent(text)}`;
      assert.deepEqual(bare(await ask(`${FOUR}&${query}`)), bare(await ask(`${TWO}&${query}`)), query);
    }
  const league = Number((await owner.query("SELECT count(*) n FROM api.player_list_editions WHERE competition_season_id IN(31000,31001)")).rows[0].n);
  // A position is worked out for whole leagues at once: with the players found first, the planner took them for one and did it again for
  // each of them (0.13 s became 6.5 s on a varied base, with a score). Such a search compares the texts, as before.
  const roles = ["q=egal&pos=D&ranking=score", "q=egal&group=O&sort=score", "q=ligue&pos=A&smin=1"];
  for (const [query, first] of [...roles.map((q) => [q, false]), ["q=egal&ranking=score", true]]) {
    const { statements } = await ask(`${FOUR}&${query}&limit=${LIMIT}`), { sql } = statements.find((s) => /players:rollup/.test(s.sql));
    assert.equal(/\bcandidates AS\b/.test(sql), first, `${query}: the players found ${first ? "first" : "by their text"}`);
  }
  for (const query of [...roles, "q=egal&group=O&ranking=goals", "q=egal%207", "q=31012&ranking=score", "q=ligue&gmin=20", "q=club%20large%2031012&gmin=20"]) for (const known of ["", UNKNOWN]) {
    const { nodes, temp } = await plan(`${FOUR}&${query}&limit=${LIMIT}`, "4MB", /players:rollup/, known), name = `${query}, ${known ? "nothing known" : "known"}`;
    const most = Math.max(...nodes.map((n) => n["Actual Loops"] * (n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0) + (n["Rows Removed by Join Filter"] ?? 0))));
    assert.equal(temp, 0, name);
    assert.ok(most < league * 10, `${name}: a step of ${most} rows for the ${league} of the leagues`);
    for (const table of ["matches", "assets"]) assert.ok(rowsOf(nodes, table) <= 2 * LIMIT, `${name}: ${rowsOf(nodes, table)} rows of ${table}`);
  }
});
