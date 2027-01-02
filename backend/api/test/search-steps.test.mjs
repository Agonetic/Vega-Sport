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
import { FEW_MATCHES, WELL_KNOWN, WORD_SPLIT } from "../src/routes/search.mjs";

const SEASON = "2025/2026", fold = (text) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();
const PIECES = ["Al", "Ali", "Alin", "Balin", "Li", "Lin", "Lina", "Fernand", "Fernandez", "Fernandes", "O'Lin", "Lin-Al", "Lî", "Al+", "(li", "Li|m", "Fernandinho", "Zz"];
const CLUBS = ["San Fernando", "Alin Club", "Li Stade", "Mix Al Li", "Sporting", "Union Zz", "Zo Abdelkadi", "Yago Retraite", "Cent Habitudes"], LEAGUES = ["Ligue Ali", "Coupe Fernand"];
const NAMES = [
  ...PIECES, ...PIECES.flatMap((a) => PIECES.filter((b) => b !== a).map((b) => `${a} ${b}`)),
  ...PIECES.flatMap((a, i) => PIECES.map((b, j) => `${a} ${PIECES[(i * 5 + j * 7 + 3) % PIECES.length]} ${b}`)).filter((_, i) => i % 3 === 0),
];
// The two terms of "zo abdelkadi" are in one club's name; each of its players has one of them, and Abdelkadirou the larger share of his.
const SHARES = ["Abdelkadirou", ...["Un", "Deux", "Trois", "Quatre", "Cinq", "Six", "Sept", "Huit"].map((x) => `Zon ${x}`)], EVERYONE = [...NAMES, null, ...SHARES];
// Aliases of one word and of two; the last player has an alias and no name.
const ALIASES = [[3, "li9"], [3, "pibe"], [40, "ali"], [41, "ali"], [77, "fernand"], [120, "o rei"], [121, "zz"], [NAMES.length, "sansnom"], [NAMES.length, "lin"]];
// [player, the values of his career]: one in thirteen was once worth the bound or more, two of them the same, others never; one is worth less today.
const VALUES = EVERYONE.flatMap((_, i) => (i % 13 ? (i % 29 ? [] : [[i + 1, [WELL_KNOWN - 1]]]) : [[i + 1, i % 26 ? [WELL_KNOWN] : [WELL_KNOWN + i * 1e5, 1e6]]]));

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
  // The seventh club has one match, the eighth none this season, and the ninth more than the search reads to list a club's players.
  await owner.query(`INSERT INTO core.matches(id,competition_season_id,season_id,source,status,home_team_id,away_team_id,home_score,away_score,match_date,kickoff_at)
    SELECT 320006+n,32001,2025,'pitchapi','finished',CASE n WHEN 0 THEN 32007 ELSE 32009 END,32001,1,0,'2025-10-05','2025-10-05 18:00+00' FROM generate_series(0,$1::int) n`, [FEW_MATCHES + 1]);
  // One player in nine did not play this season; the others have one or two matches, for one or two clubs.
  await owner.query(`INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter)
    SELECT DISTINCT ON(m,p) 2025,320000+m,32001+2*(m%3)+(p/6)%2,40000+p,true FROM generate_series(1,$1::int) p CROSS JOIN LATERAL (VALUES(p%6),((p*5+p/11)%6)) v(m) WHERE p%9>0`, [NAMES.length + 1]);
  await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) SELECT 2025,320006,32007,40000+p,true FROM generate_series($1::int,$2::int) p", [NAMES.length + 2, EVERYONE.length]);
  await owner.query("INSERT INTO core.lineup_players(season_id,match_id,team_id,player_id,is_starter) SELECT 2025,320007+p%$2::int,32009,40000+p,false FROM generate_series(1,$1::int,23) p", [NAMES.length, FEW_MATCHES + 1]);
  await owner.query("INSERT INTO core.entity_names(entity_type,entity_id,name,normalized,kind,source) SELECT 'player',40001+p,a,a,'alias','vega' FROM unnest($1::int[],$2::text[]) x(p,a)", [ALIASES.map(([p]) => p), ALIASES.map(([, a]) => a)]);
  await owner.query(`INSERT INTO core.player_market_values(player_id,valued_at,value_eur,source,as_of)
    SELECT 40000+(x->>0)::int,date '2024-01-01'+n::int,v::bigint,'transfermarkt','2025-10-01' FROM jsonb_array_elements($1::jsonb) x CROSS JOIN LATERAL jsonb_array_elements_text(x->1) WITH ORDINALITY y(v,n)`, [JSON.stringify(VALUES)]);
  await owner.query("COMMIT; ANALYZE");
  people = (await owner.query(`SELECT k.player_id,k.public_id id,k.name,k.search_name judged,coalesce(al.search_aliases,'') aliases,row_number() OVER (ORDER BY k.name) place,x.contexts
    FROM api.player_keys k LEFT JOIN api.player_search_aliases al ON al.player_id=k.player_id
    JOIN (SELECT player_id,array_agg(DISTINCT t.search_name||chr(10)||e.league) contexts FROM api.player_match_keys a JOIN api.edition_keys e ON e.competition_season_id=a.competition_season_id
      LEFT JOIN api.team_keys t ON t.team_id=a.team_id WHERE a.season_id=2025 GROUP BY 1) x ON x.player_id=k.player_id`)).rows;
  const worth = new Map(VALUES.map(([p, values]) => [40000 + p, Math.max(...values)]).filter(([, value]) => value >= WELL_KNOWN));
  for (const person of people) person.worth = worth.get(person.player_id) ?? 0;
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
    const tier = exact ? 0 : whole ? 1 : missing.length ? 3 : 2;
    const letters = terms.reduce((sum, term, i) => sum + (fits[i] ? term.length : 0), 0);
    rows.push({ id: person.id, name: person.name, tier, key: [tier < 2 ? -person.worth : 0, tier, missing.length, -letters / held.reduce((sum, fit) => sum + fit.size, 0),
      -held.filter((fit) => fit.begins).length, -person.worth, Number(person.place)] });
  }
  const order = (a, b) => { for (let i = 0; i < a.key.length; i++) if (a.key[i] !== b.key[i] && (i < 6 || a.name !== b.name)) return a.key[i] - b.key[i]; return a.id < b.id ? -1 : 1; };
  return { rows: rows.sort(order).map((row) => [row.id, Math.min(row.tier, 2)]), matching: rows.length };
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
  return body.players;
};

const TERMS = ["al", "ali", "li", "lin", "lina", "alin", "fernand", "fernande", "fernandinho", "zz", "al+", "(li", "li|m", "ligue", "coupe", "club", "stade", "sporting", "pibe", "li9", "rei"];
test("A1, A4: one term, special characters included, by the rules", { skip }, async () => {
  let found = 0;
  for (const text of [...TERMS, ...PIECES, "a+", "m*", "^a", "a$", "\\m", "?n", "{2}", "[al", "i|m", "a%", "_n", "--", "l'", "rnand", "nandez"]) found += (await same(text)).length > 0;
  assert.ok(found > 35, `${found} texts with an answer`);
});
test("A1-A3, A5: two and three terms, in the name, an alias, the club or the league", { skip }, async () => {
  const texts = [
    // Whole words and fragments in either order, repeated terms, punctuation and aliases.
    "al li", "li al", "lin ali", "ali lin", "lina alin", "al al", "fernand fernande",
    "fernandinho zz", "zz fernandinho", "al+ (li", "li|m al", "pibe al", "o rei", "li9 al",
    // The rest of the terms have to fit the same club or competition.
    "ligue al", "lin club", "li stade", "sporting ali", "coupe fernand", "al club ligue",
    "li-stade-ligue", "lin alin club", "zz union ligue", "fernand-zz-coupe", "fernand fernande al",
    "li al lin", "li-al-lin", "lin ali lin", "pibe li9 al", "al zz sporting", "club stade coupe",
  ];
  let found = 0;
  for (const text of texts) found += (await same(text)).length > 0;
  assert.ok(found > texts.length / 3, `${found} texts of ${texts.length} with an answer`);
});
test("A1: the larger share of its word first, whichever term each name holds", { skip }, async () => {
  assert.equal(wanted("zo abdelkadi").rows.length, SHARES.length);
  const players = await same("zo abdelkadi");
  assert.equal(players[0].name, "Abdelkadirou", "9 letters of 11, before 2 of 3");
});
test("A3: a player without a name is found by his alias alone, or with his club", { skip }, async () => {
  assert.equal((await same("sansnom")).length, 1);
  for (const text of ["sansnom zz", "sansnom lin", "sansnom fernand"]) await same(text);
});

/** How many names the search of a text judges, one term at a time. */
async function judged(text) {
  const { statement } = await ask(text);
  await owner.query("BEGIN; SET LOCAL ROLE vega_read; SET LOCAL search_path=api; SET LOCAL jit=off; SET LOCAL max_parallel_workers_per_gather=0");
  try {
    const { rows: [row] } = await owner.query("EXPLAIN (ANALYZE, FORMAT JSON) " + statement.sql, statement.values);
    let count = 0;
    (function walk(node) { if (node["Alias"] === "y") count += node["Actual Loops"]; (node.Plans ?? []).forEach(walk); })(row["QUERY PLAN"][0].Plan);
    return count;
  } finally { await owner.query("ROLLBACK"); }
}
test("A6: a common word judges the names shown, not every name that holds it", { skip }, async () => {
  for (const text of ["li", "al", "ali"]) {
    const count = await judged(text), matching = people.filter((p) => p.judged?.includes(text)).length;
    assert.ok(count > 0 && count < matching / 2, `${text}: ${count} names judged of ${matching} that hold it`);
  }
});
test("A7: a club with few matches this season, or none, is asked for its players, not every name for the club", { skip }, async () => {
  assert.equal((await same("li yago")).length, 0);
  assert.equal(await judged("li yago"), 0, "nobody played for the club this season");
  const played = people.filter((p) => p.contexts.some((context) => context.startsWith("zo abdelkadi\n"))).length;
  assert.ok((await same("n kadi")).length > 0);
  const count = await judged("n kadi");
  assert.ok(count > 0 && count <= 2 * played, `${count} names judged, two terms each, for ${played} players of the club`);
});
test("A8: a club with many matches, whose players are not listed first, gives the same answer", { skip }, async () => {
  for (const text of ["li habitudes", "al habitudes", "fernand habitudes", "li habitudes ligue", "li habitudes coupe", "habitudes yago"]) await same(text);
  assert.ok(wanted("li habitudes").rows.length > 0);
});
