import test from "node:test";
import assert from "node:assert/strict";
import { awardPlayerSummary } from "../dashboard/frontend/src/services/award-player-summary.js";

// A bench listing, old season, duplicate match or different player must not
// change exposure. Missing tracking cannot count as zero or dilute a rate.
const season = "2026/2027",
  id = "p_3mrDnB";
const game = (n, extra = {}) => ({
  playerId: id,
  matchId: "m_" + n,
  season,
  date: "2026-10-0" + n,
  minutes: 90,
  starter: true,
  statsReliable: true,
  goals: 0,
  ...extra,
});
const summarize = (rows) => awardPlayerSummary(rows, id, season);

// Archive snapshots were published overnight. A game on the publication
// date or without a reliable date cannot count toward either player's rates.
test("An archived comparison only uses games prior to the snapshot day", () => {
  const rows = [
    game(1, { goals: 1 }),
    game(2, { goals: 3 }),
    game(3, { goals: 4 }),
    game(4, { date: null }),
    game(5, { date: "" }),
    game(6, { date: "0" }),
  ];
  const data = awardPlayerSummary(rows, id, season, "2026-10-02");
  assert.equal(data.count, 1);
  assert.equal(data.minutes, 90);
  assert.equal(data.metric("goals").rate, 1);
  assert.deepEqual(
    data.recent.map((g) => g.matchId),
    ["m_1"],
  );
  assert.equal(summarize(rows).count, 6);
});

test("Award profile counts only the selected player's unique minutes and sorts the last five by date", () => {
  const data = summarize([
    game(2),
    game(5),
    game(1),
    game(3),
    game(6, { minutes: 15, starter: false }),
    game(4),
    game(4),
    game(7, { minutes: 0 }),
    game(8, { season: "2025/2026" }),
    game(9, { playerId: "other" }),
  ]);
  assert.equal(data.count, 6);
  assert.equal(data.minutes, 465);
  assert.equal(data.starts, 5);
  assert.deepEqual(
    data.recent.map((a) => a.matchId),
    ["m_2", "m_3", "m_4", "m_5", "m_6"],
  );
});
test("Award profile matches the denominator to each metric, preserves zero and distinguishes absent coverage", () => {
  const data = summarize([
    game(1, { xa: 0.5 }),
    game(2, { xa: null }),
    game(3, { minutes: 30, xa: 0 }),
    game(4, { xa: 45, statsReliable: false }),
  ]);
  assert.deepEqual(data.metric("xa"), {
    total: 0.5,
    minutes: 120,
    rate: 0.375,
  });
  assert.deepEqual(data.metric("goals"), { total: 0, minutes: 210, rate: 0 });
  assert.equal(data.metric("saves"), null);
  assert.equal(summarize([]).metric("goals"), null);
});

// docs/FAILURE_MODES_SITE_SPEED.md, SL-3: at one address whatever the publication, the player's page's own.
test("the award's player is read as the player's page reads them, without naming a publication", async (t) => {
  const { compile, src } = await import("./support/render-component.mjs");
  const actors = await src("services/actor-reads.js");
  const compact = await src("services/compact-reads.js");
  const manifest = {
    storage: "aws-relational",
    publicationVersion: "42",
    capabilities: {
      actorSummary: true,
      compactReads: { player: true },
      versionedReads: { player: true },
    },
  };
  const asked = [];
  t.mock.method(globalThis, "fetch", async (url) => {
    asked.push(new URL(url, "https://example.test"));
    return Response.json({
      data: { meta: {}, appearances: [game(1)], matches: [{ id: "m_1" }] },
      pagination: { page: 1, pages: 1, total: 1, limit: 100, generation: "42" },
      meta: { generation: "42" },
    });
  });
  const loaders = [];
  const { default: AwardPerformance } = await compile(
    "components/AwardPerformance.jsx",
    {
      "next/link": {},
      "../hooks/FootballContext.jsx": {
        useFootballData: () => ({ manifest, season }),
      },
      "../services/resources.js": {
        useResource: (key, load) => (loaders.push(load), { loading: true }),
      },
      "../services/compact-reads.js": compact,
      "../services/actor-reads.js": actors,
      "../services/ballon-dor.js": { usePlayerPower: () => null },
      "../services/award-player-summary.js": { awardPlayerSummary },
      "../services/grades.js": {},
      "./UI.jsx": {},
      "./PowerPlayerAnalysis.jsx": {},
      "./RatingBoard.jsx": {},
    },
  );
  AwardPerformance({ players: [{ playerId: id, name: "Ada" }] });
  assert.equal((await loaders[0]({})).count, 1);
  const page = compact.compactQuery(
    actors.actorReadParams(manifest, "player", { id, season }),
  );
  assert.equal(asked.length, 1);
  assert.equal(asked[0].pathname, "/api/read/player");
  assert.equal(asked[0].searchParams.get("player"), id);
  assert.equal(asked[0].searchParams.get("detail"), "summary");
  assert.equal(asked[0].searchParams.has("generation"), false);
  for (const [name, value] of asked[0].searchParams)
    if (name !== "page")
      assert.equal(new URLSearchParams(page).get(name), value);
});
