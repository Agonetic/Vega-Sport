// « S'il signe là » (src/routes/signing.mjs, src/signing.mjs; docs/FAILURE_MODES_SIGNING.md). The pairs of
// backend/tests/fixtures/signing_pairs.json are those backend/tests/test_signing.py checks on the worker's formulas; its players, clubs
// and coefficients are invented, and the route is asked on them here.
import { before, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import pg from "pg";
import { isWinter, logit, percent, price, translate, vector } from "../src/signing.mjs";
import { counting, get, skip } from "./context.mjs";

const { model, players, clubs, pairs } = JSON.parse(readFileSync(new URL("../../tests/fixtures/signing_pairs.json", import.meta.url), "utf8"));
const near = (actual, expected, what) => assert.ok(Math.abs(actual - expected) < 1e-9, `${what}: ${actual} against ${expected}`);
const STATS = ["goals", "shots", "box_touches", "key_passes", "assists", "dribbles", "passes", "final_third_passes", "tackles", "interceptions"];

test("the same calculation as the worker's", () => {
  for (const pair of pairs) {
    const player = players[pair.player], club = clubs[pair.club], what = `${pair.player}, ${pair.club}, ${pair.winter}`;
    const row = vector(player, club, pair.winter);
    assert.equal(row.length, model.features.length);
    row.forEach((v, i) => near(v, pair.vector[i], `${what}, ${model.features[i]}`));
    for (const [fee, chance] of Object.entries(pair.chances))
      near(1 / (1 + Math.exp(-(logit(model, player, club, pair.winter) + price(model.fee, Number(fee))))), chance, `${what}, ${fee} M€`);
    pair.stats.forEach((expected, stat) => {
      const got = translate(model, player, club, stat, pair.winter);
      assert.equal(got === null, expected === null, `${what}, ${STATS[stat]}`);
      expected?.forEach((v, i) => near(got[i], v, `${what}, ${STATS[stat]}`));
    });
  }
});

test("a chance stays between 3 and 92, and the window follows the month", () => {
  assert.deepEqual([-9, 0, 9].map(percent), [3, 50, 92]);
  assert.deepEqual(["2026-01-31", "2026-02-01", "2026-08-31", "2026-09-01"].map(isWinter), [true, false, false, true]);
});

// Ligue 1 is of the five: clubs 1 and 2. Clubs 3 and 4 play elsewhere, player 103 (the dearest) at club 3 and player 102 at
// club 4; player 104 plays at club 1. 102's league does not publish the touches in the box.
const ABROAD = 9301, MODEL_ID = 41;
const FORWARD = { ...players.forward, club: 3, league: ABROAD }, MIDFIELDER = { ...players.midfielder, club: 4, league: ABROAD };
const DEFENDER = { ...players.defender, club: 1, league: 1 };
const THERE = { 1: { ...clubs.strong, league: 1 }, 2: { ...clubs.weak, league: 1 } };

before(async () => {
  if (skip) return;
  const db = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await db.connect();
  const x = (sql, values) => db.query(sql, values);
  try {
    await x("INSERT INTO core.competitions(id,name,country_code,kind) VALUES ($1,'Ligue Ailleurs','FRA','league')", [ABROAD]);
    await x("INSERT INTO core.provider_ids(entity_type,provider,provider_key,entity_id) VALUES ('competition','pitchapi','l_9ailleu',$1)", [ABROAD]);
    await x("INSERT INTO agg.signing_models(id,version,as_of,arrivals,priced,payload) VALUES ($1,'signing-v1','2025-09-01',900,700,$2)", [MODEL_ID, model]);
    await x("INSERT INTO agg.signing_runs(as_of,players,clubs) VALUES ('2025-09-06',3,2)");
    for (const [id, data] of [[103, FORWARD], [102, MIDFIELDER], [104, DEFENDER]]) await x("INSERT INTO agg.signing_players(player_id,data) VALUES ($1,$2)", [id, data]);
    for (const [id, data] of Object.entries(THERE)) await x("INSERT INTO agg.signing_clubs(team_id,data) VALUES ($1,$2)", [id, data]);
    await x("DELETE FROM core.player_market_values WHERE player_id IN (102,103,104)");
    await x(`INSERT INTO core.player_market_values(player_id,valued_at,value_eur,source,as_of) VALUES
      (103,'2025-08-01',21400000,'transfermarkt','2025-08-02'), (102,'2025-08-01',9000000,'transfermarkt','2025-08-02')`);
    // Ten past arrivals of new players, two of them the same man; 103's own is never his neighbour.
    for (let n = 0; n < 10; n++) await x("INSERT INTO core.players(id,name) VALUES ($1,$2)", [9310 + n, `Recrue ${n}`]);
    const arrival = (player, to, opened, line, share, said, fee) =>
      x(`INSERT INTO agg.signing_arrivals(model_id,player_id,from_team_id,team_id,opened_on,line,logit,before_share,age,gap,fee,loan,share,said)
         VALUES ($1,$2,3,$3,$4,$5,0.1,0.8,25,1,$6,false,$7,$8)`, [MODEL_ID, player, to, opened, line, fee, share, said]);
    await arrival(103, 1, "2024-07-01", "A", 0.5, 0.4, 3);
    for (let n = 0; n < 10; n++) await arrival(9310 + n, 1 + (n % 2), n < 5 ? "2025-01-01" : "2024-07-01", n === 9 ? "D" : "A", (10 - n) / 10.5, n === 1 ? null : 0.25, n * 4);
    await arrival(9310, 2, "2023-07-01", "A", 0.05, 0.3, 90);
  } finally { await db.end(); }
});

const PLAYER = "/api/forecasts/signing?player=", EXAMPLE = "/api/forecasts/signing-example";

test("the example is the dearest player outside the five leagues, at every club, at his value", { skip }, async () => {
  const { response, body } = await get(EXAMPLE);
  assert.equal(response.status, 200);
  assert.deepEqual([body.asOf, body.winter, body.player.id, body.player.name, body.player.team.id], ["2025-09-06", true, "p_aaaab3", "Hugo Sud", "t_aaaaa3"]);
  assert.equal(body.player.price, 20); // 21.4 M€, by steps of five
  assert.deepEqual(body.stats, ["goals", "shots", "box_touches", "key_passes", "dribbles", "passes", "tackles"]);
  assert.deepEqual(body.clubs.map((c) => c.id).sort(), ["t_aaaaa1", "t_aaaaa2"]);
  for (const club of body.clubs) {
    const data = THERE[club.id.at(-1)];
    assert.equal(club.league, "l_3FJFUl");
    assert.ok(Math.abs(club.z - logit(model, FORWARD, data, true)) < 1e-3);
    club.to.forEach((row, i) => translate(model, FORWARD, data, STATS.indexOf(body.stats[i]), true).forEach((v, j) => assert.ok(Math.abs(v - row[j]) < 1e-3)));
  }
  assert.deepEqual(body.leagues, [{ id: "l_3FJFUl", name: "Ligue 1" }]);
  // The club it opens on: the strongest where he would start, else the one with his best chance.
  const chance = (c) => percent(c.z + price(model.fee, 20));
  const starts = body.clubs.filter((c) => chance(c) >= 50);
  const strength = (c) => THERE[c.id.at(-1)].elo;
  const best = starts.length ? starts.sort((a, b) => strength(b) - strength(a))[0] : body.clubs.sort((a, b) => chance(b) - chance(a))[0];
  assert.equal(body.best, best.id);
  assert.deepEqual(body.fee, [model.fee[0], model.fee[2], model.fee[3]]);
  assert.deepEqual(body.record, { arrivals: model.judged, since: model.since, bars: model.bars });
  // The largest fee of each club in the last two windows forecast, with what was said before: 25 for a quarter.
  assert.deepEqual(body.past.map((p) => [p.to.id, p.fee, p.said]), [["t_aaaaa1", 32, 25], ["t_aaaaa2", 36, 25]].sort((a, b) => b[1] - a[1]));
  // Whom to look at next: another club's player, never the one shown.
  assert.deepEqual(body.ideas.map((p) => [p.id, p.team]), [["p_aaaab2", "Union Sud"]]);
});

test("a player asked for: his own club is not a destination, a stat his league does not publish is not shown", { skip }, async () => {
  const defender = (await get(`${PLAYER}p_aaaab4`)).body;
  assert.deepEqual([defender.player.id, defender.clubs.map((c) => c.id)], ["p_aaaab4", ["t_aaaaa2"]]);
  assert.equal(defender.player.price, 15); // no value: a usual price
  // The model holds nothing for the defenders' stats here: the chance stands alone.
  assert.deepEqual([defender.stats, defender.now, defender.clubs[0].to], [[], [], []]);
  const midfielder = (await get(`${PLAYER}p_aaaab2`)).body;
  assert.deepEqual(midfielder.stats, ["key_passes", "goals", "shots", "passes", "tackles", "interceptions"]); // assists: not fitted
  assert.deepEqual(midfielder.ideas.map((p) => p.id), ["p_aaaab3"]);
});

test("one transfer: the nearest past ones, one per player, never his own, and a hundred seasons per chance", { skip }, async () => {
  const { body } = await get(`${PLAYER}p_aaaab3&club=t_aaaaa1`);
  const ids = body.near.map((p) => p.player.name);
  assert.equal(body.near.length, 7);
  assert.equal(new Set(ids).size, 7);
  assert.ok(!ids.includes("Hugo Sud") && !ids.includes("Recrue 9"), "himself, or a defender");
  assert.deepEqual(body.near.map((p) => p.share), body.near.map((p) => p.share).sort((a, b) => a - b));
  const z = logit(model, FORWARD, THERE[1], true);
  const reach = [0, 80].map((fee) => percent(z + price(model.fee, fee))).sort((a, b) => a - b);
  assert.deepEqual(Object.keys(body.dots).map(Number), Array.from({ length: reach[1] - reach[0] + 1 }, (_, i) => reach[0] + i));
  for (const [chance, shares] of Object.entries(body.dots)) {
    assert.equal(shares.length, 100);
    assert.equal(shares.filter((v) => v > 50).length, Number(chance));
  }
  assert.deepEqual((await get(`${EXAMPLE}?club=t_aaaaa1`)).body, body);
});

test("what cannot be answered", { skip }, async () => {
  for (const [path, status] of [
    ["/api/forecasts/signing", 400], [`${PLAYER}bad`, 400], [`${PLAYER}p_aaaab3&club=bad`, 400], [`${PLAYER}p_aaaab3&fee=3`, 400],
    // The open address takes no player: his figures are the plan's.
    [`${EXAMPLE}?player=p_aaaab2`, 400],
    [`${PLAYER}p_aaaab3&club=t_zzzzzz`, 404], [`${PLAYER}p_aaaab3&club=t_aaaaa4`, 404], [`${PLAYER}p_aaaab4&club=t_aaaaa1`, 404], [`${PLAYER}p_aaaab1&club=t_aaaaa1`, 404],
  ]) assert.equal((await get(path)).response.status, status, path);
  // A player with too few minutes, or a keeper, or unknown: a plain answer, and whom to look at instead.
  const { response, body } = await get(`${PLAYER}p_aaaab1`);
  assert.deepEqual([response.status, body.player, body.clubs, body.ideas.map((p) => p.id)], [200, null, undefined, ["p_aaaab3", "p_aaaab2"]]);
});

test("before the first calculation there is nothing to show, and no error", { skip }, async () => {
  const db = new pg.Client({ connectionString: process.env.VEGA_V2_API_NODE_TEST_DSN });
  await db.connect();
  try { await db.query("DELETE FROM agg.signing_models"); } finally { await db.end(); }
  const ask = counting();
  assert.equal((await ask(EXAMPLE)).status, 404);
  assert.equal((await ask(`${PLAYER}p_aaaab3`)).status, 404);
});
