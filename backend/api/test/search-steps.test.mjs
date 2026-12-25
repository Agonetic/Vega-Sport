/**
 * Red before code: docs/audits/2026-12-25/FAILURE_MODES_ENTITY_READS.md, part A.
 * The search's answer is worked out here from the rules written at the top of search.mjs, over names made of the same few pieces so that
 * every rule meets every other, and compared with the route's; then the names it judged are counted.
 */
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import pg from "pg";
import { context, skip } from "./context.mjs";
import { createReader } from "../src/db.mjs";
import { createHandler } from "../src/handler.mjs";
import { WORD_SPLIT } from "../src/routes/search.mjs";

const SEASON = "2025/2026", fold = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const PIECES = ["Al", "Ali", "Alin", "Balin", "Li", "Lin", "Lina", "Fernand", "Fernandez", "Fernandes", "O'Lin", "Lin-Al", "Lî", "Al+", "(li", "Li|m", "Fernandinho", "Zz"];
const CLUBS = ["San Fernando", "Alin Club", "Li Stade", "Mix Al Li", "Sporting", "Union Zz", "Zo Abdelkadi"], LEAGUES = ["Ligue Ali", "Coupe Fernand"];
const NAMES = [
  ...PIECES, ...PIECES.flatMap((a) => PIECES.filter((b) => b !== a).map((b) => `${a} ${b}`)),
  ...PIECES.flatMap((a, i) => PIECES.map((b, j) => `${a} ${PIECES[(i * 5 + j * 7 + 3) % PIECES.length]} ${b}`)).filter((_, i) => i % 3 === 0),
];
// The two terms of "zo abdelkadi" are in one club's name; each of its players has one of them, and Abdelkadirou the larger share of his.
const SHARES = ["Abdelkadirou", ...["Un", "Deux", "Trois", "Quatre", "Cinq", "Six", "Sept", "Huit"].map((x) => `Zon ${x}`)], EVERYONE = [...NAMES, null, ...SHARES];
// Aliases of one word and of two; the last player has an alias and no name.
const ALIASES = [[3, "li9"], [3, "pibe"], [40, "ali"], [41, "ali"], [77, "fernand"], [120, "o rei"], [121, "zz"], [NAMES.length, "sansnom"], [NAMES.length, "lin"]];

let owner, reader, people;
before(async () => {
  if (skip) return;
  owner = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await owner.connect();
  await owner.query("BEGIN; SET LOCAL session_replication_role=replica");
  await owner.query("INSERT INTO core.competitions(id,name,country_code,kind) SELECT 3200+n::int,name,'FRA','league' FROM unnest($1::text[]) WITH ORDINALITY x(name,n)", [LEAGUES]);
  await owner.query("INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'competition','pitchapi',3200+n,'l_step'||n FROM generate_series(1,2) n");
  await owner.query("INSERT INTO core.competition_seasons(id,competition_id,season_id,native_label) SELECT 32000+n,3200+n,2025,'2025/2026' FROM generate_series(1,2) n");
  await owner.query("INSERT INTO core.teams(id,name) SELECT 32000+n::int,name FROM unnest($1::text[]) WITH ORDINALITY x(name,n)", [CLUBS]);
  await owner.query("INSERT INTO core.players(id,name) SELECT 40000+n::int,name FROM unnest($1::text[]) WITH ORDINALITY x(name,n)", [EVERYONE]);
  await owner.query("INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'player','pitchapi',40000+n,'p_s'||lpad(((n*7919)%100003)::text,6,'0') FROM generate_series(1,$1::int) n", [EVERYONE.length]);
  await owner.query(`INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
    SELECT 320000+n,32001+n/3,2025,'pitchapi','finished',32001+2*(n%3),32002+2*(n%3),1,0,'2025-10-04','2025-10-04 18:00+00' FROM generate_series(0,5) n`);
  await owner.query(`INSERT INTO core.provider_ids(entity_type,provider,entity_id,provider_key) SELECT 'match','pitchapi',320000+n,'m_step0'||n FROM generate_series(0,5) n`);
  // One player in nine did not play this season; the others have one or two matches, for one or two clubs.
  await owner.query(`INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter)
    SELECT DISTINCT ON(m,p) 2025,320000+m,32001+2*(m%3)+(p/6)%2,40000+p,true FROM generate_series(1,$1::int) p CROSS JOIN LATERAL (VALUES(p%6),((p*5+p/11)%6)) v(m) WHERE p%9>0`, [NAMES.length + 1]);
  await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) SELECT 2025,320003,32007,40000+p,true FROM generate_series($1::int,$2::int) p", [NAMES.length + 2, EVERYONE.length]);
  await owner.query("INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source) SELECT 'player',40001+p,a,a,'alias','vega' FROM unnest($1::int[],$2::text[]) x(p,a)", [ALIASES.map(([p]) => p), ALIASES.map(([, a]) => a)]);
  await owner.query("COMMIT; ANALYZE");
  people = (await owner.query(`SELECT k.player_id,k.public_id id,k.name,k.search_name judged,coalesce(al.search_aliases,'') aliases,row_number() OVER (ORDER BY k.name) place,x.contexts
    FROM api.player_keys k LEFT JOIN api.player_search_aliases al ON al.player_id=k.player_id
    JOIN (SELECT player_id,array_agg(DISTINCT t.search_name||chr(10)||e.league) contexts FROM api.player_match_keys a JOIN api.edition_keys e ON e.competition_season_id=a.competition_season_id
      LEFT JOIN api.team_keys t ON t.team_id=a.team_id WHERE a.season_id=2025 GROUP BY 1) x ON x.player_id=k.player_id`)).rows;
  reader = createReader(process.env.VEGA_V2_API_NODE_TEST_DSN, { role: "vega_read", max: 1 });
});
after(() => Promise.all([owner?.end(), reader?.end()]));

/** The players of a text, by the rules: [relevance..., place of the name, id]. */
function wanted(text) {
  const needle = fold(text), words = needle.split(WORD_SPLIT).filter(Boolean), terms = [...new Set(words)], rows = [];
  for (const person of people) {
    const own = person.judged?.split(WORD_SPLIT).filter(Boolean) ?? [], aliases = person.aliases.split(" ");
    const fits = terms.map((term) => {
      if (aliases.includes(term)) return { size: term.length, begins: true, alias: true };
      const holding = own.filter((word) => word.includes(term)).map((word) => ({ size: word.length, begins: word.startsWith(term) }));
      return holding.sort((a, b) => a.size - b.size || b.begins - a.begins)[0];
    });
    if (!terms.length || fits.every((fit) => !fit)) continue;
    const missing = terms.filter((_, i) => !fits[i]), held = fits.filter(Boolean);
    if (missing.length && !person.contexts.some((context) => missing.every((term) => fold(context.split("\n")[0]).includes(term) || fold(context.split("\n")[1]).includes(term)))) continue;
    const whole = fits.every((fit, i) => fit?.size === terms[i].length);
    const exact = person.judged === needle || own.join(" ") === words.join(" ") || (words.length === 1 && fits[0].alias);
    const letters = terms.reduce((sum, term, i) => sum + (fits[i] ? term.length : 0), 0);
    rows.push({ id: person.id, name: person.name, key: [exact ? 0 : whole ? 1 : missing.length ? 3 : 2, missing.length, -letters / held.reduce((sum, fit) => sum + fit.size, 0),
      -held.filter((fit) => fit.begins).length, Number(person.place)] });
  }
  const order = (a, b) => { for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i] && (i < 4 || a.name !== b.name)) return a.key[i] - b.key[i]; return a.id < b.id ? -1 : 1; };
  return { rows: rows.sort(order).map((row) => [row.id, Math.min(row.key[0], 2)]), matching: rows.length };
}
async function ask(text) {
  const statements = [];
  const read = (sql, values, options) => (statements.push({ sql, values, options }), reader.read(sql, values, options));
  const response = await createHandler({ read, clock: () => context.now, versions: { strict: true } })(new Request(`https://api.test/api/search?season=${encodeURIComponent(SEASON)}&q=${encodeURIComponent(text)}`));
  return { status: response.status, body: await response.json(), statement: statements.find((s) => /vega:v2:search\*/.test(s.sql)) };
}
const same = async (text) => {
  const { status, body } = await ask(text), { rows } = wanted(text);
  assert.equal(status, 200, text);
  assert.deepEqual([body.players.map((p) => [p.id, p.rank]), body.playersHasMore], [rows.slice(0, 6), rows.length > 6], JSON.stringify(text));
  return rows.length;
};

const TERMS = ["al", "ali", "li", "lin", "lina", "alin", "fernand", "fernande", "fernandinho", "zz", "al+", "(li", "li|m", "ligue", "coupe", "club", "stade", "sporting", "pibe", "li9", "rei"];
test("A1, A4: one term, special characters included, by the rules", { skip }, async () => {
  let found = 0;
  for (const text of [...TERMS, ...PIECES, "a+", "m*", "^a", "a$", "\\m", "?n", "{2}", "[al", "i|m", "a%", "_n", "--", "l'", "sansnom", "rnand", "nandez"]) found += (await same(text)) > 0;
  assert.ok(found > 35, `${found} texts with an answer`);
});
test("A1-A3, A5: two and three terms, in the name, an alias, the club or the league", { skip }, async () => {
  let found = 0, asked = 0;
  for (let i = 0; i < TERMS.length; i++) for (let j = i % 3; j < TERMS.length; j += 3) if (i !== j) (asked++, found += (await same(`${TERMS[i]} ${TERMS[j]}`)) > 0);
  for (let i = 0; i < 60; i++) (asked++, found += (await same([TERMS[(i * 5) % 21], TERMS[(i * 11 + 2) % 21], TERMS[(i * 4 + i / 21 | 0) % 21]].join(i % 2 ? " " : "-"))) > 0);
  assert.ok(found > asked / 3, `${found} texts of ${asked} with an answer`);
});
test("A1: the larger share of its word first, whichever term each name holds", { skip }, async () => {
  assert.equal(wanted("zo abdelkadi").rows.length, SHARES.length);
  const { body } = await ask("zo abdelkadi");
  assert.equal(body.players[0].name, "Abdelkadirou", "9 letters of 11, before 2 of 3");
  await same("zo abdelkadi");
});
test("A3: a player without a name is found by his alias alone, or with his club", { skip }, async () => {
  assert.equal((await ask("sansnom")).body.players.length, 1);
  for (const text of ["sansnom zz", "sansnom lin", "sansnom fernand", "lin club"]) await same(text);
});

test("A6: a common word judges the names shown, not every name that holds it", { skip }, async () => {
  for (const text of ["li", "al", "ali"]) {
    const { statement } = await ask(text), matching = people.filter((p) => p.judged?.includes(text)).length;
    await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0");
    try {
      const { rows: [row] } = await owner.query("EXPLAIN (ANALYZE, FORMAT JSON) " + statement.sql, statement.values);
      let judged = 0;
      (function walk(node) { if (node["Alias"] === "y" || node["Function Name"] === "unnest" && node["Alias"] === "y") judged += node["Actual Loops"]; (node.Plans ?? []).forEach(walk); })(row["QUERY PLAN"][0].Plan);
      assert.ok(judged > 0 && judged < matching / 2, `${text}: ${judged} names judged of ${matching} that hold it`);
    } finally { await owner.query("ROLLBACK"); }
  }
});
