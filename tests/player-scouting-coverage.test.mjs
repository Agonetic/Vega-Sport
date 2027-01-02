import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./support/drive-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { aggregateSeason } from "../dashboard/frontend/src/services/season-player.js";
import { finishingRun } from "../dashboard/frontend/src/services/player-scouting.js";

const season = "2026/2027",
  id = "p_000001";
const games = Array.from({ length: 5 }, (_, i) => ({
  id: "m" + i,
  date: "2026-10-0" + (i + 1),
  status: "finished",
  season,
  home: { id: "t1", name: "Team", score: 0 },
  away: { id: "t2", name: "Opponent " + i, score: 0 },
  shots: [
    {
      id: 1,
      playerId: id,
      playerName: "One",
      teamId: "t1",
      minute: 11 + i,
      x: 98,
      y: 34,
      isOnTarget: true,
      goalCrossedY: 33 + i,
      goalCrossedZ: 1,
      xg: 0.1,
      situation: "throw_in_set_piece",
    },
  ],
}));
function player(playerId) {
  return aggregateSeason(
    games.map((game) => ({
      matchId: game.id,
      date: game.date,
      season,
      teamId: "t1",
      playerId,
      minutes: 90,
      positionId: 33,
      name: "One",
      shots: 1,
      goals: 0,
      xa: 0.3,
      assists: game.id === "m0" ? null : 1,
      npxg: 0.1,
      recoveries: 0,
      passesAttempted: 4,
      passesAccurate: 3,
    })),
    playerId,
  );
}

const none = () => null;
const inactive = () => ({});
const word = (key, vars) =>
  vars?.count != null ? key + " " + vars.count : key;

async function report(
  t,
  { access = "open", value = null } = {},
) {
  const page = openPage(t),
    requests = [];
  const read = { access, value };
  const load = tree({
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ season, manifest: {}, href: (path) => path }),
    },
    "hooks/useAccess.js": { useAccess: () => read.access },
    "hooks/useActorRead.js": inactive,
    "hooks/useWidth.js": () => [null, 560],
    "services/season-read.js": {
      useSeasonRead: (kind, measure, year, playerId) => {
        if (playerId) requests.push([kind, measure, year, playerId]);
        return { value: read.value };
      },
    },
    "services/resources.js": {
      useResource: (key, fn, enabled) => {
        if (enabled) requests.push(key);
        return {};
      },
    },
    "components/PlanGate.jsx": {
      __esModule: true,
      default: ({ children, none }) =>
        read.access === "open" ? children : none ? "absent" : "offer",
      LockMark: none,
    },
    "components/UI.jsx": {
      Media: none,
      Missing: ({ read }) => (read.value === null ? "absent" : "loading"),
      Segments: none,
      Skeleton: none,
    },
    "components/Icon.jsx": none,
    "i18n/tools.js": { useTools: () => ({ ready: true, tl: word }) },
    "i18n/I18nProvider.jsx": {
      useI18n: () => ({ locale: "en", t: word, td: word }),
    },
    "i18n/details-client.js": {
      formatLocalizedNumber: (n, d) => n.toFixed(d),
      formatShortIsoDate: (date) => date,
      localizePlayerMetricShort: (key) => key,
    },
  });
  const profile = player(id);
  const props = {
    id,
    profile,
    matches: games,
    zones: none,
  };
  const view = await page.mount(
    load("components/PlayerScouting.jsx").default,
    props,
  );
  const part = (key) =>
    view.fire((e) => e.props.label === "player.tab.pitch", "onChange", key);
  const drawChild = (parent, name) => {
    const node = parent.find((e) => e.type.name === name);
    return page.mount(node.type, node.props);
  };
  return {
    view,
    part,
    drawChild,
    requests,
    read,
    refresh: (changes) => view.render({ ...props, ...changes }),
  };
}

const passes = {
  season,
  id,
  matches: [
    {
      id: "m0",
      passes: [
        [1, 10, 20, 20, 20, 0],
        [2, 11, 22, 22, 22, 0],
        [3, 80, 5, 97, 50, 13],
      ],
    },
  ],
};

test("a locked pass map neither samples matches nor promises data, even after losing access", async (t) => {
  const { view, part, requests, read, refresh } = await report(t, {
    access: "locked",
  });
  await part("passing");
  assert.deepEqual(requests, []);
  const map = () => view.html().match(/<div class="locked">.*?<\/div>/s)[0];
  assert.match(map(), /scout.passesUnknown/);
  assert.doesNotMatch(map(), /absent|offer/);
  read.access = "open";
  for (const value of [null, { season, id, matches: [] }]) {
    read.value = value;
    await refresh();
    assert.match(view.html(), /absent/);
  }
  assert.deepEqual(requests[0], ["players", "passes", season, id]);
  read.value = passes;
  await refresh();
  assert.match(view.html(), /scout.passMap/);
  assert.match(view.html(), /common\.match_one 1</);
  read.access = "locked";
  await refresh();
  assert.match(view.html(), /scout.passesUnknown/);
  assert.doesNotMatch(view.html(), /scout.passMap/);
});

test("choosing a cross updates the passing strip and clearing it restores the ordinary passes", async (t) => {
  const { view, part, drawChild } = await report(t, { value: passes });
  await part("passing");
  const cross = async () => {
    const passing = await drawChild(view, "PlayerPassing");
    const filters = await drawChild(passing, "PassFilters");
    await filters.fire((e) => e.key === "cross");
  };
  const strip = () => view.html().match(/<div class="strip".*?<\/div>/s)[0];
  assert.match(strip(), /Opponent 0 0–0, 0/);
  await cross();
  assert.match(strip(), /Opponent 0 0–0, 1/);
  assert.match(strip(), /height:100%/);
  assert.match(strip(), /<i>/);
  await cross();
  assert.match(strip(), /Opponent 0 0–0, 0/);
  assert.doesNotMatch(strip(), /<i>/);
});

test("a shot belongs to a match even when every match starts at shot 1", async (t) => {
  const { view, part, drawChild } = await report(t);
  await part("finishing");
  const finishing = await drawChild(view, "Finishing");
  const map = await drawChild(finishing, "ShotMap");
  await map.fire((e) => e.props["aria-label"]?.startsWith("12′"), "onFocus");
  const show = (opponent) => {
    const html = finishing.html();
    assert.equal(html.match(/data-lit="true"/g)?.length, 2);
    assert.ok(html.includes("</b> Opponent " + opponent + " ·"));
  };
  show(1);
  const mouth = await drawChild(finishing, "GoalMouth");
  const last = mouth.all((item) => item.type === "circle").at(-1);
  await mouth.fire((e) => e === last, "onPointerEnter");
  show(4);
});

test("the measures to follow show what is known and leave a blank for what is not", async (t) => {
  const { view, part, drawChild } = await report(t);
  await part("zones");
  const zones = await drawChild(view, "Zones");
  const html = zones.html();
  assert.match(html, /xa<\/span><b>0\.30<\/b>/);
  assert.match(html, /passAccuracy<\/span><b>75\.0 %/);
  assert.match(html, /touches<\/span><b>–<\/b>/);
  assert.match(html, /recoveries<\/span><b>0\.00<\/b>/);
  assert.match(html, /tackles<\/span><b>–<\/b>/);
  await view.fire((e) => e.type.name === "Zones", "onMetric", "recoveries");
  const strip = () => view.html().match(/<div class="strip".*?<\/div>/s)[0];
  assert.match(strip(), /Opponent 0 0–0, 0/);
});

test("a single source and location each occupy the entire xG bar below one expected goal", async (t) => {
  const { view, part } = await report(t);
  await part("supply");
  assert.deepEqual(view.html().match(/flex-grow:[^"]+/g), [
    "flex-grow:1",
    "flex-grow:1",
  ]);
});

test("a throw-in belongs to set pieces in both the supply and finishing filters", async (t) => {
  const { view, part } = await report(t);
  await part("supply");
  assert.match(view.html(), /scout.filter.dead/);
  assert.doesNotMatch(view.html(), /scout.filter.open/);
  await part("finishing");
  assert.match(view.html(), /scout.filter.dead/);
  assert.doesNotMatch(view.html(), /scout.filter.open/);
});

test("the finishing band includes a cumulative probability exactly on each decile", () => {
  const limits = (...shots) =>
    finishingRun(shots.map((xg) => ({ xg, goal: false }))).at(-1);
  // 0 or 1 goal has exact probability 0.90. The upper endpoint is 1 − 0.70.
  for (const shots of [
    [0.08, 0.12, 0.5],
    [0.5, 0.12, 0.08],
  ]) {
    assert.ok(Math.abs(limits(...shots).high - 0.3) < 1e-12);
  }
  assert.equal(limits(0.9).low, -0.9);
  assert.equal(limits(0.1).high, -0.1);
  assert.equal(limits(0.900001).low, 1 - 0.900001);
  assert.equal(limits(0.100001).high, 1 - 0.100001);
});

for (const mode of ["PassMap", "RouteMap"]) {
  test(mode + " offers keyboard inspection through one tab stop", async (t) => {
    const rows = [
      [11, 10, 20, 70, 20, 1],
      [12, 10, 20, 70, 20, 1],
      [13, 10, 20, 70, 20, 0],
      [20, 20, 80, 50, 80, 1],
      [21, 20, 80, 50, 80, 1],
      [22, 20, 80, 50, 80, 1],
    ];
    const { view, part, drawChild } = await report(t, {
      value: { id, season, matches: [{ id: "m0", passes: rows }] },
    });
    await part("passing");
    const passing = await drawChild(view, "PlayerPassing");
    const routes = mode === "RouteMap";
    if (routes)
      await passing.fire(
        (e) => e.props.label === "scout.passMap",
        "onChange",
        "routes",
      );
    const map = await drawChild(passing, mode);
    const svg = (e) => e.type === "svg";
    const inspect = () => map.find(svg).props;
    const refresh = () =>
      map.render(passing.find((e) => e.type.name === mode).props);
    assert.equal(map.all((e) => e.props.tabIndex === 0).length, 1);
    assert.equal(inspect().role, "slider");
    assert.equal(inspect()["aria-valuemax"], routes ? 2 : 6);
    assert.ok(
      passing.has(
        (e) => e.props.id && e.props.id === inspect()["aria-describedby"],
      ),
    );
    const arrow = async (key) => {
      let handled = false;
      await map.fire(svg, "onKeyDown", {
        key,
        preventDefault: () => {
          handled = true;
        },
      });
      assert.equal(handled, key !== "Tab");
      await refresh();
    };
    await map.fire(svg, "onFocus");
    await refresh();
    const first = routes
      ? /<b>3<\/b> scout.passes · 67 % scout.completed/
      : /<b>11′<\/b> Opponent 0 · 63 m/;
    assert.match(passing.html(), first);
    await arrow("ArrowRight");
    assert.equal(inspect()["aria-valuenow"], 2);
    assert.match(
      passing.html(),
      routes ? /100 % scout.completed/ : /<b>12′<\/b>/,
    );
    await arrow("End");
    assert.equal(inspect()["aria-valuenow"], routes ? 2 : 6);
    await arrow("ArrowUp");
    assert.equal(inspect()["aria-valuenow"], routes ? 2 : 6);
    await arrow("Tab");
    await arrow("Home");
    await arrow("ArrowLeft");
    assert.match(passing.html(), first);
    await map.fire(svg, "onBlur");
    assert.doesNotMatch(passing.html(), first);
  });
}

test("no keyboard stop on a pass map with only excluded crosses", async (t) => {
  const { view, part, drawChild } = await report(t, {
    value: {
      id,
      season,
      matches: [{ id: "m0", passes: [[4, 15, 20, 40, 35, 9]] }],
    },
  });
  await part("passing");
  const passing = await drawChild(view, "PlayerPassing");
  const map = await drawChild(passing, "PassMap");
  assert.equal(map.find((e) => e.type === "svg").props.role, "img");
  assert.ok(!map.has((e) => e.props.tabIndex === 0));
});
