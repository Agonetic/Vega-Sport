// Strict TDD tests for GH #403 / VI-211 (P0-3 Frontend Pure Logic & Math Bug Fixes).
// Written BEFORE implementation against docs/FAILURE_MODES_GH403_FRONTEND_LOGIC.md.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = (file) => import(path.join(root, "dashboard/frontend/src", file));

/* ------------------------------------------------------------------ FE-2 */
test("FE-2 europeanPlaces inserts EPS direct CL slot before CL-Q for rank 5+", async () => {
  const { europeanPlaces } = await src("services/standings-zones.js");
  assert.deepEqual(europeanPlaces(5, { eps: true }), ["cl", "cl", "cl", "cl", "cl-q", "el", "ecl"]);
  assert.deepEqual(europeanPlaces(6, { eps: true }), ["cl", "cl", "cl", "cl-q", "el-q", "ecl"]);
  assert.deepEqual(europeanPlaces(1, { eps: true }), ["cl", "cl", "cl", "cl", "cl", "el", "ecl"]);
});

/* ------------------------------------------------------------------ FE-5 */
test("FE-5 PlayerSeasonProfile inverts lowerIsBetter percentiles to match PlayerScoutOverview", async () => {
  const scouting = await src("services/scouting.js");
  // Confirm fouls / dispossessed / duelsLost are lowerIsBetter
  assert.equal(scouting.SCOUT_METRICS.fouls.lowerIsBetter, true);
  assert.equal(scouting.SCOUT_METRICS.dispossessed.lowerIsBetter, true);
  assert.equal(typeof scouting.displayMetricPercentile, "function");
  assert.equal(scouting.displayMetricPercentile("fouls", 10), 90);
  assert.equal(scouting.displayMetricPercentile("dispossessed", 25), 75);
  assert.equal(scouting.displayMetricPercentile("goals", 90), 90);
  assert.equal(scouting.displayMetricPercentile("fouls", null), null);
});

/* ------------------------------------------------------------------ FE-6 */
test("FE-6 ClubScoutProfile Gaps & Comparison never coerce missing centiles to 0", async () => {
  const { compareGaps } = await src("services/club-supported.js");
  const keys = ["xg", "xga", "ppda", "shots", "shotsAgainst", "possession"];
  const self = {
    id: "t_self",
    name: "Self FC",
    centiles: { xg: 80, xga: 65, ppda: 95, shots: 70, shotsAgainst: 60, possession: 55 },
  };
  const other = {
    id: "t_rival",
    name: "Rival FC",
    // ppda is missing (null) for rival! Must NOT become a phantom +95 gap for Self FC.
    centiles: { xg: 70, xga: 60, ppda: null, shots: 65, shotsAgainst: 55, possession: 50 },
  };
  const gaps = compareGaps(self, other, keys);
  assert.equal(gaps.some((g) => g.key === "ppda"), false, "axis missing on one club must not produce a phantom gap");
  assert.equal(gaps.find((g) => g.key === "xg").diff, 10);
});

/* ------------------------------------------------------------------ FE-7 */
test("FE-7 goalsBesideXg excludes known own goals on both sides", async () => {
  const { goalsBesideXg } = await src("services/club-supported.js");
  const club = {
    rows: [
      {
        side: "home",
        gf: 3, // includes 1 opponent own goal -> 2 non-OG goals
        ga: 2, // includes 1 own goal conceded -> 1 non-OG goal conceded
        own: { xg: 1.8 },
        opp: { xg: 0.9 },
        match: {
          home: { ownGoalsFor: 1 },
          away: { ownGoalsFor: 1 },
        },
      },
    ],
  };
  const out = goalsBesideXg(club);
  assert.equal(out.for.goals, 2);
  assert.ok(Math.abs(out.for.delta - 0.2) < 1e-9);
  assert.equal(out.against.goals, 1);
  assert.ok(Math.abs(out.against.delta - 0.1) < 1e-9);
});

/* ------------------------------------------------------------------ FE-8 */
test("FE-8 club-game-states excludes shoot-outs, fixes Opta 1H/2H stoppage order, and respects 120' ET", async () => {
  const { gameStates } = await src("services/club-game-states.js");
  const CLUB = "t_c", OPP = "t_o";
  const g = (minute, mine, extra = {}) => ({ isGoal: true, minute, teamId: mine ? CLUB : OPP, ...extra });
  const row = (gf, ga, shots, extraMatch = {}) => ({
    gf, ga, points: gf > ga ? 3 : gf === ga ? 1 : 0,
    result: gf > ga ? "V" : gf === ga ? "N" : "D",
    match: { shots, ...extraMatch },
  });

  // 1) Shoot-out penalties must NOT break match validation or enter regular goals
  const withShootout = gameStates([
    row(1, 1, [
      g(30, true, { period: "first_half" }),
      g(70, false, { period: "second_half" }),
      g(120, true, { period: "penalties" }),
      g(120, false, { period: "Penalties" }),
    ], { extraTime: true }),
  ], CLUB);
  assert.equal(withShootout.matches, 1);
  assert.equal(withShootout.scoredFirst.matches, 1);
  // Extra-time match spans 120 minutes: 30 level + 40 lead + 50 level = 120
  assert.equal(
    withShootout.minutes.lead + withShootout.minutes.level + withShootout.minutes.behind,
    120,
  );
  assert.deepEqual(withShootout.minutes, { lead: 40, level: 80, behind: 0 });

  // 2) Opta first-half stoppage goal (minute 47, period "first_half") MUST precede 46' second_half goal!
  const optaOrder = gameStates([
    row(1, 1, [
      g(46, false, { period: "second_half" }),
      g(47, true, { period: "first_half" }),
    ]),
  ], CLUB);
  assert.equal(optaOrder.matches, 1);
  assert.equal(optaOrder.scoredFirst.matches, 1, "47' first_half came BEFORE 46' second_half");
  assert.equal(optaOrder.concededFirst.matches, 0);
  assert.ok(optaOrder.minutes.lead >= 0 && optaOrder.minutes.level >= 0 && optaOrder.minutes.behind >= 0);
  assert.equal(optaOrder.minutes.lead, 1, "led from 45' (1H stoppage) until 46' equaliser");

  // 3) 90+6 stoppage goal uses real added minutes (96), not 90.06
  const stoppage2h = gameStates([
    row(1, 0, [g(90, true, { minuteAdded: 6, period: "second_half" })]),
  ], CLUB);
  assert.equal(stoppage2h.minutes.level, 96);
  assert.equal(stoppage2h.minutes.lead, 1);
});

/* ------------------------------------------------------------------ FE-9 */
test("FE-9 match-tabs deduplicates secondyellow + redcard and enforces 20' minimum on grade leader", async () => {
  const { cardsOf, cardCount, leaders } = await src("services/match-tabs.js");
  const match = { home: { id: "t_h" }, away: { id: "t_a" } };
  const events = [
    { minute: 30, event_type: "yellowcard", team_id: "t_h", player: { id: "p_1", name: "P1" } },
    { minute: 72, event_type: "secondyellow", team_id: "t_h", player: { id: "p_1", name: "P1" } },
    { minute: 72, event_type: "redcard", team_id: "t_h", player: { id: "p_1", name: "P1" } },
    { minute: 85, event_type: "redcard", team_id: "t_a", player: { id: "p_2", name: "P2" } },
  ];
  const cards = cardsOf(events, match);
  assert.equal(cards.length, 3, "companion redcard for secondyellow must be deduplicated");
  assert.deepEqual(cardCount(cards), { home: { yellow: 1, red: 1 }, away: { yellow: 0, red: 1 } });

  const top = leaders([
    { id: "p_sub", minutes: 5, grade: 91.2, threat: 0.4, passes: 3, duelsWon: 1 },
    { id: "p_starter", minutes: 90, grade: 81.5, threat: 0.9, passes: 60, duelsWon: 8 },
  ]);
  assert.equal(top.grade.id, "p_starter", "5-minute cameo must not beat a 90' starter for MOTM");
});

/* ------------------------------------------------------------------ FE-11 */
test("FE-11 availability merges overlapping absences and never double-counts days", async () => {
  const { availability, injuryRows } = await src("services/player-availability.js");
  const today = new Date("2026-12-05T12:00:00Z");
  const rows = injuryRows([
    { start: "2026-01-01", end: "2026-06-30", kind: "injury", label: "Knee", matchesMissed: 20 },
    { start: "2026-02-01", end: "2026-07-31", kind: "illness", label: "Flu", matchesMissed: 0 },
    { start: "2026-03-01", end: "2026-05-31", kind: "injury", label: "Hamstring", matchesMissed: 0 },
  ], today);
  const avail = availability(rows, today);
  // Union of Jan 1..Jul 31 = 212 days -> 30 weeks (NOT 181+181+92 = 454 days / 65 weeks!).
  assert.equal(avail.weeks, Math.round(212 / 7));
  assert.ok(avail.weeks <= 52, "weeks out in last 12 months must never exceed 52");
});

test("FE-11 grades.js exports zOfGrade/weightedMeanGrade and recentForm + inForm average in z-space", async () => {
  const grades = await src("services/grades.js");
  const { recentForm } = await src("services/player-recent.js");
  const { inForm } = await src("services/match-preview.js");

  assert.equal(typeof grades.zOfGrade, "function");
  assert.equal(typeof grades.weightedMeanGrade, "function");
  // Exact inverse round-trip
  for (const z of [-2.5, -0.7, 0, 1.3, 3.2]) {
    assert.ok(Math.abs(grades.zOfGrade(grades.gradeOf(z)) - z) < 1e-9);
  }
  // Extreme asymmetric grades: z = 0 (50.0) and z = +4 (90.909...) ->
  // arithmetic mean is 70.45, z-space mean is gradeOf(2.0) = 75.97!
  const g0 = grades.gradeOf(0);
  const g4 = grades.gradeOf(4);
  const expectedZMean = grades.gradeOf(2);

  const rf = recentForm(
    {
      appearances: [
        { playerId: "p1", matchId: "m1", date: "2026-11-10", minutes: 90, grade: g0, gradeZ: 0 },
        { playerId: "p1", matchId: "m2", date: "2026-11-17", minutes: 90, grade: g4, gradeZ: 4 },
      ],
      competitions: [],
    },
    { playerId: "p1", matchId: "m_next", positionId: 105 },
  );
  assert.ok(Math.abs(rf.grade - expectedZMean) < 1e-6, `recentForm grade ${rf.grade} should equal z-space mean ${expectedZMean}`);

  const best = inForm(
    {
      appearances: [
        { playerId: "p1", teamId: "t1", matchId: "m1", date: "2026-11-01", minutes: 90, grade: g0, gradeZ: 0 },
        { playerId: "p1", teamId: "t1", matchId: "m2", date: "2026-11-08", minutes: 90, grade: g4, gradeZ: 4 },
        { playerId: "p1", teamId: "t1", matchId: "m3", date: "2026-11-15", minutes: 90, grade: g4, gradeZ: 4 },
      ],
    },
    {
      id: "t1",
      games: [
        { id: "m1", status: "finished" },
        { id: "m2", status: "finished" },
        { id: "m3", status: "finished" },
      ],
    },
  );
  const expectedBest = grades.gradeOf((0 + 4 + 4) / 3);
  assert.ok(Math.abs(best.grade - expectedBest) < 1e-6, `inForm grade ${best.grade} should equal z-space mean ${expectedBest}`);
});
