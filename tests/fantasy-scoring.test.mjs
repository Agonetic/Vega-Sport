import test from "node:test";
import assert from "node:assert/strict";
import { FANTASY_PROVIDERS } from "../dashboard/frontend/src/services/fantasy-leagues.js";
import {
  FANTASY_RULESETS,
  evaluateFantasyClub,
  rulesetForProvider,
  scoreFantasyPlayer,
} from "../dashboard/frontend/src/services/fantasy-scoring.js";

const sampleRow = (overrides = {}) => ({
  playerId: "p_test01",
  name: "Test Player",
  team: "Test FC",
  matches: 10,
  minutes: 85,
  grade: 74, // ~7.4 / 10
  score: 78,
  profile: {
    matches: 10,
    minutes: 850,
    grade: 74,
    role: { group: "O" },
    stats: {
      goals: { sum: 6 },
      assists: { sum: 4 },
      xg: { sum: 8.0 },
      xa: { sum: 4.5 },
      shotsOnTarget: { sum: 18 },
      chancesCreated: { sum: 22 },
      bigChancesCreated: { sum: 5 },
      passesAccurate: { sum: 340 },
      dribbles: { sum: 16 },
      duelsWon: { sum: 48 },
      tackles: { sum: 12 },
      interceptions: { sum: 6 },
      recoveries: { sum: 32 },
      clearances: { sum: 8 },
      defensiveActions: { sum: 26 },
      saves: { sum: 0 },
      fouls: { sum: 9 },
      wasFouled: { sum: 20 },
    },
  },
  ...overrides,
});

test("every worldwide fantasy provider maps to a valid scoring ruleset", () => {
  for (const p of FANTASY_PROVIDERS) {
    const r = rulesetForProvider(p.id);
    assert.ok(FANTASY_RULESETS[r.id], `missing ruleset for ${p.id}`);
    assert.ok(r.criteriaKeys.length >= 4);
    assert.ok(r.extraMetrics.length === 4);
  }
  assert.equal(rulesetForProvider("fpl").id, "fpl_standard");
  assert.equal(rulesetForProvider("mpg").id, "mpg_notes");
  assert.equal(rulesetForProvider("laliga_fantasy").id, "laliga_stats");
  assert.equal(rulesetForProvider("kickbase").id, "kickbase_actions");
  assert.equal(rulesetForProvider("mls_fantasy").id, "mls_bonus");
  assert.equal(rulesetForProvider("fantacalcio").id, "fantavoto");
  assert.equal(rulesetForProvider("cartola").id, "cartola_scouts");
});

test("league scoring models reflect distinct authentic criteria across countries", () => {
  const sp = { vegaPlayerId: "p_test01", name: "Test Player", position: "M", isCaptain: false, isBench: false };
  const row = sampleRow();

  const fpl = scoreFantasyPlayer("fpl", sp, row);
  assert.equal(fpl.officialPoints, null);
  assert.equal(fpl.officialForm, null);
  assert.equal(fpl.price, null);
  const fplWithNulls = scoreFantasyPlayer(
    "fpl",
    { ...sp, officialPoints: null, officialForm: "", price: null },
    row,
  );
  assert.equal(fplWithNulls.officialPoints, null);
  assert.equal(fplWithNulls.officialForm, null);
  assert.equal(fplWithNulls.price, null);
  const fplCap = scoreFantasyPlayer("fpl", { ...sp, isCaptain: true }, row);
  assert.ok(fpl.perMatch > 5 && fpl.perMatch < 15);
  assert.equal(Number(fplCap.effectivePerMatch.toFixed(4)), Number((fpl.perMatch * 2).toFixed(4)));
  // Player has 6G vs 8 xG -> negative delta (due a haul!)
  assert.ok(fpl.expectedPerMatch > fpl.perMatch);
  assert.ok(fpl.expectedDelta < 0);

  const mpg = scoreFantasyPlayer("mpg", sp, row);
  assert.ok(mpg.perMatch >= 6 && mpg.perMatch <= 9);

  const kb = scoreFantasyPlayer("kickbase", sp, row);
  assert.ok(kb.perMatch > 100, `Kickbase action score should be on 100+ scale, got ${kb.perMatch}`);

  const fv = scoreFantasyPlayer("fantacalcio", sp, row);
  assert.ok(fv.perMatch > fv.grade10, "Fantavoto includes +3 goal and +1 assist bonuses above base vote");

  const cartola = scoreFantasyPlayer("cartola", sp, row);
  assert.ok(cartola.perMatch > 7, "Cartola scouts should reward G(+8), A(+5), FD(+1.2), DS(+1.2)");

  const mls = scoreFantasyPlayer("mls_fantasy", sp, row);
  assert.ok(mls.perMatch > 7.5, "MLS Fantasy awards attacking + defensive bonus points");
});

test("a goal and a good grade add what the criteria of the game say, in the eight languages", async () => {
  const perMatch = (provider, position, stats, grade) =>
    scoreFantasyPlayer(provider, { vegaPlayerId: "p_test01", position }, { matches: 1, minutes: 90, grade, totals: stats }).perMatch;
  const goal = (provider, position) => perMatch(provider, position, { goals: 1 }, 50) - perMatch(provider, position, {}, 50);
  const bonus = (provider, grade) => Number((perMatch(provider, "F", {}, grade) - perMatch(provider, "F", {}, 50)).toFixed(2));
  // LaLiga Fantasy's rulebook: goalkeeper or defender 6, midfielder 5, forward 4. Premier League: 10, 6, 5, 4.
  assert.deepEqual(["G", "D", "M", "F"].map((pos) => goal("laliga_fantasy", pos)), [6, 6, 5, 4]);
  assert.deepEqual(["G", "D", "M", "F"].map((pos) => goal("fpl", pos)), [10, 6, 5, 4]);
  assert.equal(goal("biwenger", "G"), 6);

  for (const lang of ["fr", "en", "es", "pt", "de", "nl", "it", "ru"]) {
    const { default: texts } = await import(`../dashboard/frontend/src/i18n/messages-extra/${lang}.js`);
    for (const provider of ["fpl", "laliga_fantasy", "biwenger", "mls_fantasy"]) {
      const said = rulesetForProvider(provider).criteriaKeys.map((key) => texts[`fantasyClub.criteria.${key}`]);
      const goals = said[1].match(/\+\d+/g).map(Number);
      assert.equal(goals[0], goal(provider, "G"), `${lang} ${provider}: ${said[1]}`);
      assert.equal(goals.at(-1), goal(provider, "F"), `${lang} ${provider}: ${said[1]}`);
    }
    for (const provider of ["fpl", "laliga_fantasy"]) {
      const said = rulesetForProvider(provider).criteriaKeys.includes("gradeBonus") && texts["fantasyClub.criteria.gradeBonus"];
      const [from, least, most] = (said || "").match(/\d+[.,]\d+/g)?.map((n) => Number(n.replace(",", "."))) || [];
      assert.deepEqual([bonus(provider, from * 10 - 1), bonus(provider, from * 10), bonus(provider, 90)], [0, least, most], `${lang} ${provider}: ${said}`);
    }
  }
});

test("evaluateFantasyClub aggregates XI performance, line breakdown, MVP, upside, and rotation risks", () => {
  const squad = {
    providerId: "fpl",
    teamId: "21918",
    teamName: "North London XI",
    players: [
      { vegaPlayerId: "p_fwd1", name: "Star Forward", position: "F", isCaptain: true, isBench: false },
      { vegaPlayerId: "p_mid1", name: "Sub Midfielder", position: "M", isCaptain: false, isBench: false },
      { vegaPlayerId: "p_bench1", name: "Bench GK", position: "G", isCaptain: false, isBench: true },
    ],
  };
  const rowsById = new Map([
    ["p_fwd1", sampleRow({ playerId: "p_fwd1", name: "Star Forward" })],
    [
      "p_mid1",
      sampleRow({
        playerId: "p_mid1",
        name: "Sub Midfielder",
        matches: 10,
        minutes: 38,
        profile: { ...sampleRow().profile, minutes: 380, stats: { ...sampleRow().profile.stats, goals: { sum: 1 }, assists: { sum: 0 }, xg: { sum: 1.0 }, xa: { sum: 0.5 } } },
      }),
    ],
    [
      "p_bench1",
      sampleRow({
        playerId: "p_bench1",
        name: "Bench GK",
        profile: { ...sampleRow().profile, role: { group: "G" }, stats: { ...sampleRow().profile.stats, goals: { sum: 0 }, assists: { sum: 0 }, xg: { sum: 0 }, xa: { sum: 0 }, saves: { sum: 28 } } },
      }),
    ],
  ]);

  const report = evaluateFantasyClub("fpl", squad, rowsById);
  assert.equal(report.startersCount, 2);
  assert.equal(report.mvp.playerId, "p_fwd1");
  assert.equal(report.duePlayer.playerId, "p_fwd1");
  assert.equal(report.rotationRisks.length, 1);
  assert.equal(report.rotationRisks[0].playerId, "p_mid1");
  assert.equal(report.lines.length, 4);
  assert.ok(report.summary.teamPerf > 0);
});
