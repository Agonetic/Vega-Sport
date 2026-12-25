// Regression tests for lateral (left/right) orientation across every shot-map renderer.
// In Agonetic's canonical acting_ltr frame (both PitchAPI and normalized Opta):
// - x = 0..105 m (0 = own goal line, 105 = attacked goal line)
// - y = 0..68 m (0 = attacker's RIGHT touchline, 34 = centre, 68 = attacker's LEFT touchline)
// - goalCrossedY: 30.34 m = attacker's RIGHT post, 37.66 m = attacker's LEFT post.
import test from "node:test";
import assert from "node:assert/strict";
import { reactFixtures } from "./react-runtime.mjs";
import { reviewShots, shotWindow } from "../dashboard/frontend/src/services/match-summary.js";

const {
  shotMap,
  renderSummaryMoment,
  renderMatchShotMap,
  renderSeasonShots,
  renderClubShotPair,
  renderPlayerScoutShotMap,
} = await reactFixtures();

const numAttr = (tag, attr) => {
  const m = tag.match(new RegExp(`\\b${attr}="([^"]+)"`));
  return m ? Number(m[1]) : null;
};

test("MatchSummaryShots ShotLens places left-flank shots on the left and left-post crossings near the left post", () => {
  const match = {
    id: "m_elmas",
    home: { id: "t_ata", name: "Atalanta", score: 1 },
    away: { id: "t_gen", name: "Genoa", score: 0 },
    shots: [
      {
        id: "s_goal",
        teamId: "t_ata",
        playerId: "p_elmas",
        playerName: "E. Elmas",
        period: "FirstHalf",
        minute: 28,
        x: 87, // 18 m from goal
        y: 44, // 10 m to attacker's LEFT -> svg x must be 68 - 44 = 24 (< 34)
        goalCrossedY: 37, // near attacker's LEFT post (37.66) -> svg x2 must be 68 - 37 = 31 (< 34)
        goalCrossedZ: 0.9,
        xg: 0.087,
        vegaXg: 0.087,
        xgot: 0.66,
        isGoal: true,
        isOnTarget: true,
        situation: "RegularPlay",
        shotType: "RightFoot",
      },
      {
        id: "s_right",
        teamId: "t_ata",
        playerId: "p_other",
        playerName: "Right Wing",
        period: "FirstHalf",
        minute: 40,
        x: 94, // 11 m from goal
        y: 20, // 14 m to attacker's RIGHT -> svg x must be 68 - 20 = 48 (> 34)
        xg: 0.12,
        vegaXg: 0.12,
        isGoal: false,
        isOnTarget: false,
        situation: "RegularPlay",
        shotType: "LeftFoot",
      },
    ],
  };
  const review = reviewShots(match);
  const windowed = shotWindow(review, "all", "vega");
  const active = windowed.rows.find((r) => r.id === "s_goal");
  const html = renderSummaryMoment({
    period: "all",
    review,
    windowed,
    active,
    pick: () => {},
    onPlayer: () => {},
    changes: new Map(),
    imageUrl: null,
  });

  // Active shot trajectory line: from (24, 18) to (31, 0) — both on the LEFT side (< 34).
  const line = html.match(/<line\b[^>]*y2="0"[^>]*>/);
  assert.ok(line, "expected active on-target shot trajectory line");
  assert.equal(numAttr(line[0], "x1"), 24);
  assert.equal(numAttr(line[0], "y1"), 18);
  assert.equal(numAttr(line[0], "x2"), 31);

  // Active shot marker circle sits at cx = 24, cy = 18.
  assert.ok(html.includes('cx="24" cy="18" r=".84"'), "expected active shot dot at (24, 18)");

  // Secondary shot from attacker's RIGHT side (y = 20) translates to x = 48 (> 34), y = 11.
  assert.ok(
    html.includes('data-shot="s_right"') && html.includes('transform="translate(48 11)"'),
    "expected right-flank secondary shot at translate(48 11)",
  );
});

test("MatchShotMap ShotPitch preserves left/right chirality on a horizontal pitch (home left, away right)", () => {
  const match = {
    id: "m_pitch",
    home: { id: "t_home", name: "Home", score: 1 },
    away: { id: "t_away", name: "Away", score: 1 },
    shots: [
      // Home attacks LEFT goal (svg x -> 0): attacker's LEFT (y = 58) must be in the BOTTOM half (svg y > mid).
      { id: "s_home_left", teamId: "t_home", period: "FirstHalf", minute: 10, x: 90, y: 58, xg: 0.1, isGoal: true },
      // Away attacks RIGHT goal (svg x -> 105): attacker's LEFT (y = 58) must be in the TOP half (svg y < mid).
      { id: "s_away_left", teamId: "t_away", period: "FirstHalf", minute: 20, x: 90, y: 58, xg: 0.1, isGoal: true },
    ],
  };
  const html = renderMatchShotMap(match);
  const homeCircle = html.match(/<circle\b[^>]*data-side="home"[^>]*>/);
  const awayCircle = html.match(/<circle\b[^>]*data-side="away"[^>]*>/);
  assert.ok(homeCircle && awayCircle, "expected home and away shot circles");

  // MatchShotMap uses PAD = 12, M = 6 -> midline cy = 12 + 34 * 6 = 216.
  const homeCx = numAttr(homeCircle[0], "cx");
  const homeCy = numAttr(homeCircle[0], "cy");
  const awayCx = numAttr(awayCircle[0], "cx");
  const awayCy = numAttr(awayCircle[0], "cy");

  assert.equal(homeCx, 12 + 15 * 6);
  assert.equal(homeCy, 12 + 58 * 6); // 360 > 216 (bottom half = attacker's left when attacking left)
  assert.equal(awayCx, 12 + 90 * 6);
  assert.equal(awayCy, 12 + 10 * 6); // 72 < 216 (top half = attacker's left when attacking right)
});

test("SeasonShots, ClubScout TeamShotMap, PlayerScout ShotMap and Charts ShotMap preserve left/right orientation", () => {
  // 1. SeasonShots (vertical half-pitch, goal at top): y = 51 (left of centre) -> cx = 68 - 51 = 17 (< 34).
  const seasonHtml = renderSeasonShots(
    [{ id: "ss1", matchId: "m1", x: 94, y: 51, xg: 0.2, isGoal: true, coordinateFrame: "acting_ltr" }],
  );
  const seasonHit = seasonHtml.match(/<circle\b[^>]*r="2\.7"[^>]*>/);
  assert.ok(seasonHit, "expected SeasonShots marker hit circle");
  assert.ok(Math.abs(numAttr(seasonHit[0], "cx") - 17) < 1e-6);
  assert.ok(Math.abs(numAttr(seasonHit[0], "cy") - 11) < 1e-6);

  // 2. ClubScout TeamShotMap (vertical half-pitch, goal at top): y = 51 (left) -> cx < w/2.
  const clubHtml = renderClubShotPair({
    mapFor: [{ id: "cs1", x: 11, y: 51, xg: 0.2, outcome: "goal", player: "Left", minute: 12 }],
    mapAgainst: [{ id: "cs2", x: 11, y: 17, xg: 0.2, outcome: "goal", player: "Right", minute: 24 }],
  });
  const clubMarks = [...clubHtml.matchAll(/<circle\b[^>]*data-mark="goal"[^>]*>/g)];
  assert.equal(clubMarks.length, 2);
  // Default box width is 560 -> k = 560 / 68, midline = 280.
  const forCx = numAttr(clubMarks[0][0], "cx");
  const againstCx = numAttr(clubMarks[1][0], "cx");
  assert.ok(Math.abs(forCx - (17 * 560) / 68) < 1e-6, `expected left shot at 17*k, got ${forCx}`);
  assert.ok(Math.abs(againstCx - (51 * 560) / 68) < 1e-6, `expected right shot at 51*k, got ${againstCx}`);

  // 3. PlayerScoutCharts ShotMap (vertical half-pitch, goal at top): y = 51 (left) -> cx = 17.
  const scoutHtml = renderPlayerScoutShotMap([{ x: 11, y: 51, xg: 0.2, outcome: "goal" }]);
  assert.ok(scoutHtml.includes('cx="17" cy="11"'), "expected PlayerScoutCharts ShotMap dot at (17, 11)");

  // 4. Charts ShotMap (horizontal pitch, attacking right): y = 51 (left) -> svg y in TOP half (< 219).
  const chartsHtml = shotMap({
    id: "m_c",
    home: { id: "h", name: "H", score: 1 },
    away: { id: "a", name: "A", score: 0 },
    shots: [{ id: "c1", teamId: "h", playerId: "p1", playerName: "P", x: 94, y: 51, xg: 0.2, minute: 5, isGoal: true }],
  });
  const chartsCircle = chartsHtml.match(/<circle\b[^>]*class="chart-point shot-point"[^>]*>/);
  assert.ok(chartsCircle, "expected Charts ShotMap point");
  const expectedCy = 22 + ((68 - 51) / 68) * 394; // 120.5 < 219 (top half = left when attacking right)
  assert.ok(Math.abs(numAttr(chartsCircle[0], "cy") - expectedCy) < 1e-6);
});
