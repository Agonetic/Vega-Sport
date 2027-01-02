// A tool opened by a link of the site (docs/FAILURE_MODES_TOOLS.md, LK-1 and LK-2), on a real React root. Next draws
// the new page first and writes its address in an insertion effect of the same commit: the tool's first render still
// reads the address of the page just left. Found on 24 December 2026: a second club's style map showed the default
// club, then took the club's name out of the address.
import assert from "node:assert/strict";
import test from "node:test";
import { compile, React } from "./support/render-component.mjs";
import { openPage } from "./support/drive-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as toolState from "../dashboard/frontend/src/services/tool-state.js";
import * as format from "../dashboard/frontend/src/services/format.js";
import { bench } from "../dashboard/frontend/src/services/bench.js";
import { EUROPE_FOCUS } from "../dashboard/shared/competition-scope.js";

const h = React.createElement;
const SHAPE = { equipe: "", minute: [60, 0, 90] };

function open(t, address) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const page = openPage(t);
  const go = (to) => { page.window.location = new URL(to, "https://site.example"); };
  go(address);
  page.window.history.replaceState = (_state, _title, to) => go(to);
  return {
    ...page, go,
    here: () => page.window.location.pathname + page.window.location.search,
    wait: () => React.act(() => t.mock.timers.tick(400)),
  };
}

async function site(t, address) {
  const page = open(t, address);
  const { default: useToolState } = await compile("hooks/useToolState.js", { "../services/tool-state.js": toolState });
  const render = page.place();
  let tool;
  const Tool = () => ((tool = useToolState(SHAPE)), null);
  // As next/dist/client/components/app-router.js, HistoryUpdater.
  const Router = ({ to, children }) => {
    React.useInsertionEffect(() => page.go(to), [to]);
    return children;
  };
  const visit = (to) => render(h(Router, { to }, to.startsWith("/analyses") ? h(Tool) : null));
  return { ...page, visit, state: () => tool[0], patch: (change) => React.act(() => tool[1](change)) };
}

test("LK-1 LK-2 opened from a second club, the map is that club's and its address keeps it", async (t) => {
  const { visit, state, here, wait } = await site(t, "/clubs/fiorentina");
  await visit("/clubs/fiorentina");
  await visit("/analyses?outil=carte&equipe=t_fiorentina");
  assert.equal(state().equipe, "t_fiorentina");
  await visit("/clubs/milan");
  await visit("/analyses?outil=carte&equipe=t_milan");
  assert.equal(state().equipe, "t_milan");
  await wait();
  assert.equal(here(), "/analyses?outil=carte&equipe=t_milan");
});

test("LK-1 the settings of the page just left are not taken for the tool's", async (t) => {
  const { visit, state, here, wait } = await site(t, "/clubs/milan?minute=75");
  await visit("/clubs/milan?minute=75");
  await visit("/analyses?outil=banc");
  assert.deepEqual(state(), { equipe: "", minute: 60 });
  await wait();
  assert.equal(here(), "/analyses?outil=banc");
});

test("LK-2 a choice made on the tool is still written once the hand has stopped", async (t) => {
  const { visit, state, here, wait, patch } = await site(t, "/");
  await visit("/analyses?outil=carte&equipe=t_milan");
  await patch({ equipe: "t_inter", minute: 30 });
  assert.equal(here(), "/analyses?outil=carte&equipe=t_milan");
  await wait();
  assert.equal(here(), "/analyses?outil=carte&equipe=t_inter&minute=30");
  assert.deepEqual(state(), { equipe: "t_inter", minute: 30 });
});

const { default: Bench } = tree({
  "i18n/tools.js": { useTools: () => ({ tl: (key, vars) => vars?.count ? key + " " + vars.count : key }) },
  "hooks/FootballContext.jsx": { useFootballData: () => ({ allCompetitions: [{ id: "l_cup", name: "FA Cup" }, { id: "l_league", name: "Ligue 1" }] }) },
  "components/HomeCommon.jsx": { clubLabel: String },
  "components/ToolView.jsx": () => null,
  "components/UI.jsx": { Segments: () => null },
  "components/analysis-kit.jsx": { ...format, fmt: n => n },
})("components/tools/Bench.jsx");

const rates = { home: 1.55, away: 1.25 };
const inplay = { profile: [0.135, 0.141, 0.156, 0.183, 0.16, 0.165, 0.06], down: 0.545, up: 1.605 };

async function tactics(page, events, leagueId) {
  const match = { leagueId, home: { name: "North" }, away: { name: "South" } };
  const live = { status: events ? "finished" : "not_started", rates, inplay, events };
  const { type, props } = Bench({ match, live }).props.children;
  const tool = await page.mount(type, props);
  const named = key => el => el.props.label === "bench." + key;
  const cards = () => tool.all(el => el.type === "button");
  return {
    move: (name, value) => tool.fire(named(name), "onChange", value),
    sendOff: i => React.act(() => cards()[i].props.onClick()),
    cards: () => cards().map(el => el.props["aria-pressed"]),
    setting: name => tool.find(named(name)).props.value,
    board: () => tool.find(el => el.props.onPick).props,
    pick: (minute, gap) => React.act(() => tool.find(el => el.props.onPick).props.onPick(minute, gap)),
    // Attack, the usual game, defend.
    points: () => tool.all(el => el.type === "output").map(el => el.props.children),
    verdict: () => tool.find(el => el.props.when).props,
  };
}

test("a dismissal stays with the same club when changing sides", async t => {
  const tool = await tactics(open(t, "/matchs?preview=bench"));
  await tool.sendOff(0);
  assert.deepEqual(tool.cards(), [true, false]);
  await tool.move("side", "away");
  assert.deepEqual(tool.cards(), [false, true]);
  await tool.sendOff(1);
  await tool.sendOff(1);
  assert.deepEqual(tool.cards(), [false, false]);
});

test("reopening a shared bench restores the cards, tempo and advice", async t => {
  const page = open(t, "/matchs?preview=bench#choice");
  const tool = await tactics(page);
  await tool.move("minute", 57);
  await tool.move("more", 0);
  await tool.move("risk", 0);
  await tool.sendOff(0);
  await page.wait();
  assert.equal(page.window.location.hash, "#choice");
  assert.equal(page.window.location.searchParams.get("preview"), "bench");
  const reopened = await tactics(page);
  assert.equal(reopened.setting("minute"), 57);
  assert.deepEqual(reopened.cards(), [true, false]);
  assert.equal(reopened.setting("more"), 0);
  assert.equal(reopened.setting("risk"), 0);
  assert.equal(reopened.verdict().title, tool.verdict().title);
  assert.deepEqual(reopened.points(), tool.points());
});

const goals = [9, 17, 28, 47].map(minute => ({ kind: "goal", side: "home", minute }));

for (const query of ["minute=50.5", "ecart=1.5", "ecart=-1e-16", "minute=%20", "cote=other&enjeu=other"]) {
  test("invalid bench settings fall back to the real score and default minute: " + query, async t => {
    const page = open(t, "/matchs?preview=bench&" + query);
    const tool = await tactics(page, goals.slice(0, 2));
    assert.equal(tool.setting("minute"), 60);
    assert.equal(tool.board().gap, 2);
    await page.wait();
    assert.equal(page.here(), "/matchs?preview=bench");
  });
}

test("the verdict follows the played margin and event cards beyond the rows of the board", async t => {
  const tool = await tactics(open(t, "/matchs?cote=away&rougesExt=2"),
    [...goals, { kind: "red", side: "home", minute: 40 }]);
  assert.deepEqual(tool.cards(), []);
  const model = bench({
    rates: [rates.away, rates.home], model: inplay, reds: [0, 1],
    tempo: { open: [1.3, 1.5], close: [1 / 1.3, 1 / 1.5] },
  });
  assert.match(tool.verdict().when, /bench.now.down 4/);
  const worth = (minute, gap) => ["open", "usual", "close"].map(plan => model.hold(plan, minute, gap).value);
  assert.deepEqual(tool.points(), worth(60, -4));
  assert.equal(tool.board().gap, -4);
  assert.deepEqual(tool.board().sentOff, [40]);
  await tool.pick(60, 0);
  assert.deepEqual(tool.points(), worth(60, 0));
  await tool.move("minute", 61);
  assert.deepEqual(tool.points(), worth(61, -4));
});

for (const [league, worth] of [["l_cup", "cup"], ["l_league", "league"], [undefined, "league"]])
  test(`a cup tie opens on the chance of going through, a league match on points: ${league}`, async t => {
    const page = open(t, "/matchs?preview=bench");
    const tool = await tactics(page, undefined, league);
    assert.equal(tool.setting("worth"), worth);
    await page.wait();
    assert.equal(page.here(), "/matchs?preview=bench");
  });

const sample = [
  { id: "m1", date: "2025-08-03", result: 0, goals: [1, 0], chances: [0.94, 0.03, 0.03] },
  { id: "m2", date: "2026-09-10", result: 1, goals: [0, 0], chances: [0.5, 0.3, 0.2] },
].map((game, i) => ({ ...game, league: EUROPE_FOCUS[i].id, home: "h", away: "a" }));

async function accuracy(t, query, resource = { value: { list: sample } }) {
  const page = open(t, "/matchs?tab=record" + query);
  const { default: Record } = tree({
    "i18n/tools.js": { useTools: () => ({ tl: key => key }) },
    "i18n/I18nProvider.jsx": { useI18n: () => ({ t: key => key }) },
    "i18n/details-client.js": { formatDayMonthIso: String },
    "hooks/FootballContext.jsx": { useFootballData: () => ({ href: String }) },
    "services/resources.js": { useResource: () => resource },
    "components/HomeCommon.jsx": { clubLabel: String },
    "components/ToolView.jsx": () => null,
    "components/SelectPill.jsx": "select",
    "components/UI.jsx": { Empty: "aside", Skeleton: "progress", Segments: "nav" },
    "components/SeasonTip.jsx": () => null,
  })("components/tools/ForecastRecord.jsx");
  const tool = await page.mount(Record().props.children.type);
  return { ...page, ...tool };
}

test("unknown accuracy filters open the full record and leave the link usable", async t => {
  const tool = await accuracy(t, "&ligue=missing&saison=other");
  assert.equal(tool.find(el => el.props.label === "home.seasonLabel")?.props.value, "all");
  assert.equal(tool.find(el => el.props.label === "nav.competitions")?.props.value, "all");
  await tool.wait();
  assert.equal(tool.here(), "/matchs?tab=record");
});

test("an empty selection keeps the controls once accuracy data has loaded", async t => {
  const read = { loading: true };
  const tool = await accuracy(t, "&saison=now&ligue=" + EUROPE_FOCUS[0].id, read);
  assert.ok(tool.has(el => el.props.label === "ui.loading"));
  Object.assign(read, { loading: false, value: { list: sample } });
  await tool.render({});
  assert.ok(tool.has(el => el.props.children === "ui.noData"));
  await tool.fire(el => el.props.label === "home.seasonLabel", "onChange", "all");
  assert.ok(tool.has(el => el.props.bands));
});

test("the calibration legend distinguishes single intervals from the overall result", async t => {
  const tool = await accuracy(t, "");
  const caption = () => tool.find(el => el.props.className === "an-card").props.children;
  assert.match(String(caption()), /record\.intervals/);
  assert.match(String(caption()), /record\.(true|off)/);
});
