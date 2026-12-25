import test from "node:test";
import assert from "node:assert/strict";
import { archiveSeason, inSeason, matchDay, weekPeriodLabel, xgTimeline } from "../dashboard/frontend/src/services/home-insights.js";

const L1 = "l_3FJFUl";
const match = (id, leagueId, date, home, away, hs, as, extra = {}) => ({
  id,
  leagueId,
  date,
  timeUtc: date + "T19:00:00Z",
  status: "finished",
  home: { id: home, name: home, score: hs },
  away: { id: away, name: away, score: as },
  ...extra,
});

test("a season is an archive once a later one runs", () => {
  const now = Date.parse("2026-11-06T12:00:00Z");
  assert.equal(archiveSeason("2025/2026", "2026/2027", now), true);
  assert.equal(archiveSeason("2026/2027", "2026/2027", now), false);
  assert.equal(archiveSeason("2026", "2026/2027", now), false);
  assert.equal(archiveSeason("2027/2028", "2026/2027", now), false);
});

test("a match belongs to the Paris day of its kick-off, and a week says its first and last days", () => {
  assert.equal(matchDay({ date: "2026-11-01", timeUtc: "2026-11-01T23:30:00Z" }), "2026-11-02");
  assert.equal(matchDay({ date: "2026-11-01" }), "2026-11-01");
  assert.match(weekPeriodLabel({ start: "2026-05-18", end: "2026-05-24" }), /18.*24.*mai.*2026/);
});

test("expected goals accumulate per team and an own goal counts for the other side", () => {
  const m = match("m", L1, "2026-11-01", "h", "a", 1, 1, {
    shots: [
      {
        teamId: "h",
        minute: 10,
        xg: 0.4,
        isGoal: true,
        playerName: "Alpha One",
      },
      { teamId: "a", minute: 30, xg: 0.2, isGoal: false, playerName: "Beta" },
      {
        teamId: "h",
        minute: 80,
        xg: 0.1,
        isGoal: false,
        isOwnGoal: true,
        playerName: "Gamma",
      },
    ],
  });
  const line = xgTimeline(m);
  assert.equal(line.total.home, 0.4);
  assert.equal(line.total.away, 0.2);
  assert.deepEqual(
    line.goals.map((g) => [g.side, g.minute, g.ownGoal]),
    [
      ["home", 10, false],
      ["away", 80, true],
    ],
  );
  assert.equal(line.end, 90);
});

test("an international tournament of another label belongs to the previous season", () => {
  const club = {
    id: "c",
    playerId: "p",
    name: "Mbappé",
    leagueId: "l_0ErfuF",
    country: "ESP",
    season: "2026/2027",
    date: "2026-09-01",
    minutes: 90,
    goals: 1,
  };
  const worldCup = {
    ...club,
    id: "w",
    leagueId: "l_1XLtP0",
    country: "INT",
    season: "2026",
    date: "2026-07-01",
    goals: 5,
  };
  const ucl = {
    ...club,
    id: "u",
    leagueId: "l_0bfbkO",
    country: "INT",
    season: "2026/2027",
    goals: 2,
  };
  const sweden = {
    ...club,
    id: "s",
    leagueId: "l_1XsMdH",
    country: "SWE",
    season: "2026",
    goals: 3,
  };
  assert.equal(inSeason(worldCup, "2026/2027"), false);
  assert.equal(inSeason(ucl, "2026/2027"), true);
  assert.equal(inSeason(sweden, "2026/2027"), true);
});

// T1–T2 (19 Nov 2026, written before the code): the week strip with the national teams' results. During the
// international break the national teams go first (the user: « vaut mieux mettre les équipes directement que les
// clubs »), in the API's order (the two sides' Elo), then the clubs by their weight; 8 a day, the 4 latest days.
test("the week strip puts the national teams first, then the clubs, 8 a day over the 4 latest days", async () => {
  const { weekTicker, internationalLabel } = await import("../dashboard/frontend/src/services/home-insights.js");
  const club = (id, date, league = "l_x") => ({ id, date, leagueId: league, home: { id: `t_${id}h`, score: 1 }, away: { id: `t_${id}a`, score: 0 } });
  const nation = (id, date, tournament = "Friendly") => ({ id, date, tournament, home: { id: null, name: "Chile", score: 0 }, away: { id: null, name: "Colombia", score: 0 } });
  const results = [club("c1", "2026-11-17"), club("c2", "2026-11-16"), club("c3", "2026-11-16", "l_3FJFUl"), club("c4", "2026-11-12")];
  const internationals = [nation("n1", "2026-11-17"), nation("n2", "2026-11-17"), ...Array.from({ length: 7 }, (_, i) => nation(`m${i}`, "2026-11-16")),
    nation("n3", "2026-11-15"), nation("n4", "2026-11-14")];
  const days = weekTicker(results, internationals, new Map());
  // The four latest days of both lists: Tuesday 17, Monday 16, Sunday 15, Saturday 14 (Thursday 12 drops out).
  assert.deepEqual(days.map((d) => d.day), ["2026-11-17", "2026-11-16", "2026-11-15", "2026-11-14"]);
  // Tuesday: the two national matches, then the club.
  assert.deepEqual(days[0].matches.map((m) => m.id), ["n1", "n2", "c1"]);
  // Monday: seven national matches, then the heavier club (Ligue 1) fills the eighth place.
  assert.deepEqual(days[1].matches.map((m) => m.id), ["m0", "m1", "m2", "m3", "m4", "m5", "m6", "c3"]);
  assert.ok(days[1].matches.slice(0, 7).every((m) => m.national) && !days[1].matches[7].national);
  // T2: the tournaments' short labels in French; an unknown one as the source writes it.
  assert.deepEqual(
    ["Friendly", "UEFA Nations League", "CONCACAF Nations League", "African Cup of Nations qualification", "FIFA World Cup qualification", "King's Cup"].map(internationalLabel),
    ["Amical", "LN UEFA", "LN CONCACAF", "Qualif. CAN", "Qualif. CM", "King's Cup"],
  );
});

// FAILURE_MODES § 90 (P2): shots whose raw coordinates overflow the 105×68 m pitch
// are clamped onto the pitch rectangle without dropping the shot or altering its xG.
// In acting_ltr, y = 0 is the attacker's right touchline and y = 68 the left; SVG y grows downward,
// so home (attacking left) keeps y and away (attacking right) inverts y to 68 - y.
test("shotMapPoints and onPitch clamp out-of-pitch coordinates and preserve left/right orientation", async () => {
  const { onPitch, shotMapPoints } = await import("../dashboard/frontend/src/services/home-insights.js");
  assert.deepEqual(onPitch(18, -4.2), [18, 0]);
  assert.deepEqual(onPitch(-3, 75), [0, 68]);
  assert.deepEqual(onPitch(110, 34), [105, 34]);
  assert.deepEqual(onPitch(40, 25), [40, 25]);
  const match = {
    home: { id: "t_home", name: "PSG" },
    away: { id: "t_away", name: "Roma" },
    shots: [
      { id: "s1", teamId: "t_home", x: 87, y: 72.2, xg: 0.019, goalCrossedY: 71, minute: 22, playerName: "Ousmane Dembélé" },
      { id: "s2", teamId: "t_home", x: 92, y: 34, xg: 0.35, isBlocked: true, blockedX: 98, blockedY: -2, minute: 41, playerName: "Player B" },
      { id: "s3", teamId: "t_away", x: 95, y: 30, xg: 0.21, isGoal: true, goalCrossedY: 35, minute: 67, playerName: "Player C" },
      { id: "s4", teamId: "t_away", x: 89, y: 72.2, xg: 0.05, goalCrossedY: 71, minute: 74, playerName: "Player D" },
    ],
  };
  const points = shotMapPoints(match);
  assert.equal(points.length, 4);
  // Home attacks left: left flank (y > 34) sits near bottom (svg y -> 68), right flank near top (svg y -> 0).
  assert.equal(points[0].x, 18);
  assert.equal(points[0].y, 68);
  assert.deepEqual(points[0].end, [0, 68]);
  assert.equal(points[0].xg, 0.019);
  assert.equal(points[1].x, 13);
  assert.equal(points[1].y, 34);
  assert.deepEqual(points[1].end, [7, 0]);
  // Away attacks right: right flank (y = 30 < 34) sits below midline (svg y = 38), left post (35 > 34) above midline (33).
  assert.equal(points[2].x, 95);
  assert.equal(points[2].y, 38);
  assert.deepEqual(points[2].end, [105, 33]);
  // Overflow on away's left flank (y = 72.2 -> 68 - 72.2 = -4.2) clamps to 0.
  assert.equal(points[3].x, 89);
  assert.equal(points[3].y, 0);
  assert.deepEqual(points[3].end, [105, 0]);
});
