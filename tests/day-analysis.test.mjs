// The « Analyse » view of a day (hooks/useDayAnalysis.js) reads up to fourteen leagues, then replays each one's season.
// Failure modes, written before the code:
//  1. The calculation holds the page: on a phone nothing answered for five seconds. It goes by slices, and the page
//     gets a turn between two.
//  2. A day left while it loads: its reads go on in front of the next day's, and its leagues are calculated for nobody.
//     Someone who taps through a week had seven days calculated, six thrown away.
//  3. The slices change what is shown: the same matches, the same figures as the calculation in one go.
//  4. A hidden tab's timers run once a second: someone who looks at another tab while the day is calculated came back to a
//     day that was not ready, three seconds away on a computer.
//  5. A calculation that fails, or a league that has no answer, leaves the others out.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { compileSource } from "./support/compile.mjs";
import * as models from "../dashboard/frontend/src/services/analysis-models.js";
import * as pools from "../dashboard/frontend/src/services/pool.js";
import * as zones from "../dashboard/frontend/src/services/standings-zones.js";

const file = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "../dashboard/frontend/src/hooks/useDayAnalysis.js",
);
const { inSlices } = pools;
const turn = () => new Promise((next) => setTimeout(next));

/** A league of six clubs, everyone twice, the first ten matches played. */
function leagueOf(id) {
  const clubs = Array.from({ length: 6 }, (_, i) => ({
      id: `${id}_${i}`,
      name: `Club ${i}`,
    })),
    matches = [];
  for (const home of clubs)
    for (const away of clubs) {
      if (home === away) continue;
      const k = matches.length;
      matches.push(
        k < 10
          ? {
              id: `${id}_m${k}`,
              date: "2026-10-01",
              status: "finished",
              home: { ...home, score: k % 3 },
              away: { ...away, score: 1 },
            }
          : {
              id: `${id}_m${k}`,
              date: "2027-01-03",
              status: "not_started",
              home,
              away,
              rates: { home: 1.2 + k / 40, away: 1 },
            },
      );
    }
  return {
    matches,
    teams: clubs.map((club, i) => ({
      id: club.id,
      points: 3 * i,
      places: Array(6).fill(1 / 6),
    })),
  };
}
/** The day the hook reads: three matches to come and one played in each of `leagues`. */
const dayOf = (leagues) =>
  Object.entries(leagues).map(([id, { matches }]) => ({
    id,
    entries: [matches[0], ...matches.slice(10, 13)].map((m) => ({
      kickoff: null,
      fixture: {
        ...m,
        season: "2026/2027",
        home_team: m.home,
        away_team: m.away,
      },
    })),
  }));

/** The hook's own code; React, the football context and the reads are stubs. Gives the loader it hands to useResource. */
function loaderOf(leagues, read = async (value) => value) {
  const asked = [];
  let loader;
  const answer = (key, value) => [key, () => value];
  const stubs = {
    react: { useMemo: (make) => make() },
    "./FootballContext.jsx": {
      useFootball: () => ({
        statusKnown: true,
        season: "2026/2027",
        manifest: { publicationVersion: "1" },
      }),
    },
    "../services/analysis-models.js": models,
    "../services/pool.js": pools,
    "../services/standings-zones.js": zones,
    "../services/forecasts.js": {
      seasonProjectionResource: (id) =>
        answer(
          `projection:${id}`,
          leagues[id].teams && { teams: leagues[id].teams },
        ),
      winProbabilityResource: (id) =>
        answer(`before:${id}`, {
          points: [{ minute: 0, home: 0.4, draw: 0.3, away: 0.3 }],
        }),
    },
    "../services/match-nav.js": {
      loadMatchNav: (f, { league }) => ({ matches: leagues[league].matches }),
    },
    "../services/resources.js": {
      primeResource: async (key, load) => {
        asked.push(key);
        return read(load({}), key);
      },
      useResource: (key, load) => ((loader = load), {}),
    },
  };
  const module = { exports: {} };
  vm.runInThisContext(
    `(function(require,module,exports){${compileSource(fs.readFileSync(file, "utf8"), file)}})`,
    { filename: file },
  )(
    (name) => stubs[name] || assert.fail(`unexpected import ${name}`),
    module,
    module.exports,
  );
  module.exports.default(dayOf(leagues));
  return { loader, asked };
}
const leaguesOf = (...ids) =>
  Object.fromEntries(ids.map((id) => [id, leagueOf(id)]));

test("the day's figures are those of each league calculated in one go", async () => {
  const leagues = leaguesOf("l_a", "l_b"),
    { loader } = loaderOf(leagues),
    day = await loader({ signal: new AbortController().signal });
  assert.equal(day.length, 8);
  assert.deepEqual(
    day.filter((m) => m.before).map((m) => m.id),
    ["l_a_m0", "l_b_m0"],
  );
  for (const id of Object.keys(leagues)) {
    const targets = leagues[id].matches.slice(10, 13).map((m) => m.id),
      goals = new Map(
        leagues[id].teams.map((team) => [
          team.id,
          models.stakeOf(
            team.places,
            zones.projectionZones(id, leagues[id].teams),
          ),
        ]),
      ),
      odds = models.leagueStakes(leagues[id].matches, {
        targets,
        reaches: (place, club) => goals.get(club).reaches(place),
        official: leagues[id].teams,
        runs: 2000,
      });
    for (const target of targets) {
      const { stakes } = day.find((m) => m.id === target);
      assert.equal(stakes.length, 2);
      for (const { club, odds: shown } of stakes)
        assert.deepEqual(
          shown,
          models.anchored(odds.get(target).get(club), goals.get(club).share),
        );
    }
  }
});

test("a league without an answer leaves the others in place", async () => {
  const leagues = leaguesOf("l_a", "l_b", "l_c");
  const { loader } = loaderOf(leagues, async (value, key) => {
    if (key === "projection:l_b" || key.startsWith("match-nav:l_c"))
      throw new Error("503");
    return value;
  });
  const day = await loader({ signal: new AbortController().signal }),
    weighed = (id) =>
      day.filter((m) => m.league === id && m.stakes.length).length;
  assert.deepEqual([weighed("l_a"), weighed("l_b"), weighed("l_c")], [3, 0, 0]);
  assert.equal(day.length, 12);
});

test("a day left while it reads asks for nothing more and calculates nothing", async (t) => {
  const leagues = leaguesOf(...Array.from({ length: 12 }, (_, i) => `l_${i}`)),
    held = [],
    left = new AbortController();
  const { loader, asked } = loaderOf(leagues, (value) =>
    left.signal.aborted
      ? value
      : new Promise((answer) => held.push(() => answer(value))),
  );
  const day = loader({ signal: left.signal });
  await turn();
  assert.equal(asked.length, 8, "eight reads at once");
  const replayed = t.mock.method(Math, "log");
  left.abort();
  for (const answer of held) answer();
  await assert.rejects(day, { name: "AbortError" });
  assert.equal(asked.length, 8);
  assert.equal(replayed.mock.callCount(), 0);
});

test("a day left while it calculates stops there", async (t) => {
  const leagues = leaguesOf(...Array.from({ length: 12 }, (_, i) => `l_${i}`)),
    left = new AbortController(),
    { loader } = loaderOf(leagues);
  // Two for each of a league's six clubs at each of its 2,000 replays: 288,000 calls for the twelve.
  const log = Math.log;
  let calls = 0;
  t.mock.method(Math, "log", (x) => (++calls === 6000 && left.abort(), log(x)));
  await assert.rejects(loader({ signal: left.signal }), { name: "AbortError" });
  assert.ok(calls >= 6000 && calls < 100_000, `${calls} calls`);
});

test("between two slices, the page gets a turn", async (t) => {
  let now = 0,
    turns = 0;
  t.mock.method(performance, "now", () => now);
  const steps = (function* () {
    for (let i = 0; i < 100; i++) {
      now += 5; // each step takes 5 ms
      yield;
    }
    return "done";
  })();
  const ticker = setInterval(() => turns++, 0);
  t.after(() => clearInterval(ticker));
  assert.equal(await inSlices(steps), "done");
  assert.ok(turns >= 5, `${turns} turns in 500 ms of calculation`);
});

test("a hidden tab does not wait for its timers", async (t) => {
  t.after(() => delete globalThis.document);
  globalThis.document = { hidden: true };
  const timer = t.mock.method(globalThis, "setTimeout");
  let now = 0,
    turns = 0;
  t.mock.method(performance, "now", () => now);
  const channel = new MessageChannel();
  t.after(() => channel.port1.close());
  channel.port1.onmessage = () => {
    turns++;
    channel.port2.postMessage(null);
  };
  channel.port2.postMessage(null);
  const steps = (function* () {
    for (let i = 0; i < 100; i++) {
      now += 5; // each step takes 5 ms
      yield;
    }
    return "done";
  })();
  assert.equal(await inSlices(steps), "done");
  assert.equal(timer.mock.callCount(), 0);
  assert.ok(turns >= 5, `${turns} turns of the page in 500 ms of calculation`);
  // Left while hidden, it stops all the same.
  const left = new AbortController();
  left.abort();
  await assert.rejects(inSlices(steps, left.signal), { name: "AbortError" });
});

test("a calculation that fails says so", async () => {
  const steps = (function* () {
    yield;
    throw new Error("no season");
  })();
  await assert.rejects(inSlices(steps), { message: "no season" });
});
