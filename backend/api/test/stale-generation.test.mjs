// A read pinned to a publication that is not the current one, against the base (follow-up of the security port of
// 10 December 2026; abuse.test.mjs pins the same statements without a base).
//
// Failure modes pinned here, and what is expected:
// - /api/clubs/europe, its summary, a competition's pool matches and /api/fixtures/season (full and nav) planned and
//   ran their whole statement before they compared its publication with `generation` -> the publication's generation is
//   read first, one row of ops.publication, and nothing else runs: the EXPLAIN ANALYZE of every statement such a
//   request sends scans no other relation and writes no temp block, GET, HEAD and revalidations alike (a HEAD or a
//   revalidation of the pool's head keeps its validator: the publication and the scope's editions);
// - pinned to the current publication, the answer is the one the read without `generation` gives, leaf for leaf
//   (bidirectional EXCEPT ALL of their JSON leaves), from the same statement word for word; the statements of the
//   pinned read write no temp block and scan no partition of another season;
// - the reads that fence `generation` inside their statement (clubs, players, the three homes, a player, a club, a
//   league, discipline, presence, a performance) had it planned whole on a stale value, the fence keeping it from
//   reading only -> that statement is never sent: the last statement such a request sends compared the publication
//   (ops.publication read), no statement writes a temp block; pinned to the current publication, the answer is the one
//   without `generation`, leaf for leaf, its statements without temp block, on the season's partitions.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHandler } from "../src/handler.mjs";
import { context, skip } from "./context.mjs";

const SEASON = "2025%2F2026";
const ROUTES = [
  `/api/clubs/europe?season=${SEASON}`,
  `/api/clubs/europe/summary?season=${SEASON}`,
  `/api/clubs/europe/matches?season=${SEASON}&league=l_3FJFUl`,
  `/api/clubs/europe/matches?season=${SEASON}&league=l_0bfbkO`,
  `/api/fixtures/season?league=l_3FJFUl&season=${SEASON}`,
  `/api/fixtures/season?league=l_3FJFUl&season=${SEASON}&detail=nav`,
];
const PUBLICATION = "ops.publication";
// What publication.mjs's readValidator reads: api.publication and the scope's api.editions.
const VALIDATOR = new Set([PUBLICATION, "agg.editions", "core.competition_seasons", "core.seasons", "core.competitions", "core.provider_ids", "core.assets"]);

/** A handler on the test base whose statements are recorded with their values. */
function recorder() {
  const statements = [];
  const handle = createHandler({
    read: (sql, values = [], options) => (statements.push({ sql, values }), context.reader.read(sql, values, options)),
    mediaBase: "https://media.test/",
    clock: () => context.now,
  });
  return async (path, init = {}) => {
    statements.length = 0;
    const response = await handle(new Request("https://api.test" + path, init));
    const text = init.method === "HEAD" || response.status === 304 ? "" : await response.text();
    return { response, body: text ? JSON.parse(text) : null, statements: [...statements] };
  };
}

/** A statement run again under EXPLAIN (ANALYZE, BUFFERS): the scans it made (relation, loops, rows), its temp blocks. */
async function explain({ sql, values }) {
  const [row] = await context.reader.read(`EXPLAIN (ANALYZE, BUFFERS, VERBOSE, FORMAT JSON) ${sql}`, values);
  const scans = [];
  let temp = 0;
  const walk = (node) => {
    temp += node["Temp Written Blocks"] || 0;
    if (node["Relation Name"])
      scans.push({ relation: `${node.Schema}.${node["Relation Name"]}`, loops: node["Actual Loops"] || 0, rows: node["Actual Rows"] || 0 });
    for (const child of node.Plans || []) walk(child);
  };
  walk(row["QUERY PLAN"][0].Plan);
  return { scans, executed: scans.filter((s) => s.loops > 0), temp };
}

const currentGeneration = async () => (await context.reader.read("SELECT generation::text AS generation FROM api.publication"))[0].generation;

test("a stale generation: the publication's generation alone is read, one row, before any statement of the read", { skip }, async () => {
  const ask = recorder();
  const current = await currentGeneration();
  for (const path of ROUTES)
    for (const [what, init] of [["GET", {}], ["HEAD", { method: "HEAD" }], ["If-None-Match", { headers: { "If-None-Match": 'W/"x"' } }]])
      for (const generation of [String(BigInt(current) + 1n), "0", "9223372036854775807"]) {
        const where = `${path} ${what} generation=${generation}`;
        const { response, body, statements } = await ask(`${path}&generation=${generation}`, init);
        assert.equal(response.status, 409, where);
        assert.equal(response.headers.get("cache-control"), "no-store", where);
        if (body) assert.equal(body.error.code, "PUBLICATION_CHANGED", where);
        assert.equal(statements.length, 1, `${where}: one statement`);
        const run = await explain(statements[0]);
        assert.equal(run.temp, 0, `${where}: temp blocks`);
        const read = [...new Set(run.executed.map((s) => s.relation))].sort();
        if (what === "GET" || path.startsWith("/api/fixtures/season")) {
          // The generation: one row of the publication, nothing else scanned.
          assert.deepEqual(read, [PUBLICATION], `${where}: ${read}`);
          assert.deepEqual(run.executed.map(({ loops, rows }) => [loops, rows]), [[1, 1]], where);
        } else assert.ok(read.every((name) => VALIDATOR.has(name)), `${where}: the validator only, read ${read}`);
      }
});

// The JSON leaves of two answers (per step, an object's key or an array's index; empty objects and arrays are leaves),
// each side EXCEPT ALL the other: what one answer has that the other has not, as many times as it has it more. With
// the number of leaves of each side, so that an empty difference is never one of two empty answers.
const LEAVES_DIFF = `WITH RECURSIVE t(side, path, value) AS (
  SELECT 'pinned', ARRAY[]::text[], $1::jsonb
  UNION ALL SELECT 'free', ARRAY[]::text[], $2::jsonb
  UNION ALL
  SELECT t.side, t.path || c.key, c.value FROM t CROSS JOIN LATERAL (
    SELECT e.key, e.value FROM jsonb_each(CASE jsonb_typeof(t.value) WHEN 'object' THEN t.value ELSE '{}' END) e
    UNION ALL
    SELECT (a.n - 1)::text, a.value FROM jsonb_array_elements(CASE jsonb_typeof(t.value) WHEN 'array' THEN t.value ELSE '[]' END) WITH ORDINALITY a(value, n)
  ) c
), leaves AS (
  SELECT side, path, value FROM t WHERE jsonb_typeof(value) NOT IN ('object', 'array') OR value IN ('{}'::jsonb, '[]'::jsonb)
), diff AS (
  SELECT 'pinned only' AS side, d.path::text AS path, d.value::text AS value
  FROM (SELECT path, value FROM leaves WHERE side = 'pinned' EXCEPT ALL SELECT path, value FROM leaves WHERE side = 'free') d
  UNION ALL
  SELECT 'free only', d.path::text, d.value::text
  FROM (SELECT path, value FROM leaves WHERE side = 'free' EXCEPT ALL SELECT path, value FROM leaves WHERE side = 'pinned') d
)
SELECT coalesce((SELECT json_agg(diff) FROM diff), '[]'::json) AS diff,
  (SELECT count(*) FROM leaves WHERE side = 'pinned')::int AS pinned, (SELECT count(*) FROM leaves WHERE side = 'free')::int AS free`;

test("the current generation: the answer without it, leaf for leaf, from the same statement; no temp block, the season's partitions only", { skip }, async () => {
  // The comparison itself: an order, a value, a count and an empty container each make a difference.
  const [check] = await context.reader.read(LEAVES_DIFF, ['{"a":[1,2,2],"b":{}}', '{"a":[2,1],"b":[]}']);
  assert.deepEqual(
    check.diff.map(({ side, path, value }) => `${side} ${path}=${value}`).sort(),
    ["free only {a,0}=2", "free only {a,1}=1", "free only {b}=[]", "pinned only {a,0}=1", "pinned only {a,1}=2", "pinned only {a,2}=2", "pinned only {b}={}"],
  );
  const ask = recorder();
  const current = await currentGeneration();
  for (const path of ROUTES) {
    const pinned = await ask(`${path}&generation=${current}`);
    const free = await ask(path);
    assert.equal(pinned.response.status, 200, path);
    assert.equal(free.response.status, 200, path);
    assert.equal(pinned.body.meta.generation, current, path);
    assert.equal(free.body.meta.generation, current, path);
    // Bidirectional EXCEPT ALL of the two answers' leaves: empty, on answers that have some.
    const [compared] = await context.reader.read(LEAVES_DIFF, [JSON.stringify(pinned.body.data), JSON.stringify(free.body.data)]);
    assert.deepEqual(compared.diff, [], `${path}: what one answer has and the other has not`);
    assert.ok(compared.pinned >= 3 && compared.pinned === compared.free, `${path}: ${compared.pinned} and ${compared.free} leaves`);
    // The pinned read: the generation, then the very statement the read without it sends.
    assert.equal(pinned.statements.length, 2, path);
    assert.deepEqual([pinned.statements[1].sql, pinned.statements[1].values], [free.statements.at(-1).sql, free.statements.at(-1).values], path);
    const [generation, read] = await Promise.all(pinned.statements.map(explain));
    assert.deepEqual(generation.executed.map(({ relation, loops, rows }) => [relation, loops, rows]), [[PUBLICATION, 1, 1]], path);
    assert.equal(generation.temp + read.temp, 0, `${path}: temp blocks`);
    // Partitioned tables: the season's partition only (2025/2026 is season 2025).
    const partitions = read.executed.map((s) => s.relation).filter((name) => /_(?:s\d{4}|archive)$/.test(name));
    assert.ok(partitions.every((name) => name.endsWith("_s2025")), `${path}: ${partitions}`);
  }
});

// The reads that fence `generation` inside their statement, and that statement: its publication materialized first.
const FENCED_INSIDE = [
  `/api/read/clubs?season=${SEASON}`,
  `/api/read/players?season=${SEASON}`,
  `/api/read/home?season=${SEASON}`,
  `/api/read/home-favourites?season=${SEASON}&personalTeams=t_aaaaa1`,
  `/api/read/home-local?season=${SEASON}&country=FRA`,
  `/api/read/player?season=${SEASON}&player=p_aaaaa1`,
  `/api/read/club?season=${SEASON}&team=t_aaaaa1`,
  `/api/read/club?season=${SEASON}&team=t_aaaaa1&played=1`,
  `/api/read/league?season=${SEASON}&league=l_3FJFUl&detail=summary`,
  `/api/read/discipline?season=${SEASON}&player=p_aaaaa1&matches=m_aaaaa1`,
  `/api/read/presence?season=${SEASON}&player=p_aaaaa1&matches=m_aaaaa1`,
  `/api/read/performance?season=${SEASON}&leagues=all&appearance=m_aaaaa1:p_aaaab1`,
];
const READ = /\bpublication AS MATERIALIZED\b/;

test("a stale generation on a read that fences it inside: that read's statement is never sent, the publication is compared first", { skip }, async () => {
  const ask = recorder();
  const current = await currentGeneration();
  for (const path of FENCED_INSIDE) {
    const pinned = await ask(`${path}&generation=${current}`);
    assert.equal(pinned.response.status, 200, path);
    assert.equal(pinned.statements.filter(({ sql }) => READ.test(sql)).length, 1, `${path}: the pinned read's statement`);
    for (const [what, init] of [["GET", {}], ["HEAD", { method: "HEAD" }], ["If-None-Match", { headers: { "If-None-Match": 'W/"x"' } }]])
      for (const generation of [String(BigInt(current) + 1n), "0", "9223372036854775807"]) {
        const where = `${path} ${what} generation=${generation}`;
        const { response, body, statements } = await ask(`${path}&generation=${generation}`, init);
        assert.equal(response.status, 409, where);
        assert.equal(response.headers.get("cache-control"), "no-store", where);
        if (body) assert.equal(body.error.code, "PUBLICATION_CHANGED", where);
        assert.ok(statements.length > 0 && statements.every(({ sql }) => !READ.test(sql)), `${where}: the read's statement was sent`);
        const runs = await Promise.all(statements.map(explain));
        assert.equal(runs.reduce((sum, run) => sum + run.temp, 0), 0, `${where}: temp blocks`);
        assert.ok(runs.at(-1).executed.some(({ relation }) => relation === PUBLICATION), `${where}: the last statement compared the publication`);
      }
  }
});

test("pinned to the current generation, a read that fences it inside answers as without it, leaf for leaf; no temp block, the season's partitions", { skip }, async () => {
  const ask = recorder();
  const current = await currentGeneration();
  for (const path of FENCED_INSIDE) {
    const pinned = await ask(`${path}&generation=${current}`);
    const free = await ask(path);
    assert.deepEqual([pinned.response.status, free.response.status], [200, 200], path);
    assert.deepEqual([pinned.body.meta.generation, free.body.meta.generation], [current, current], path);
    const [compared] = await context.reader.read(LEAVES_DIFF, [JSON.stringify(pinned.body.data), JSON.stringify(free.body.data)]);
    assert.deepEqual(compared.diff, [], `${path}: what one answer has and the other has not`);
    assert.ok(compared.pinned >= 3 && compared.pinned === compared.free, `${path}: ${compared.pinned} and ${compared.free} leaves`);
    const runs = await Promise.all(pinned.statements.map(explain));
    assert.equal(runs.reduce((sum, run) => sum + run.temp, 0), 0, `${path}: temp blocks`);
    const partitions = runs.flatMap((run) => run.executed.map((s) => s.relation)).filter((name) => /_(?:s\d{4}|archive)$/.test(name));
    assert.ok(partitions.every((name) => name.endsWith("_s2025")), `${path}: ${partitions}`);
  }
});
