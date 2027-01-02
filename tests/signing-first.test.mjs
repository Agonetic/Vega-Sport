// « S'il signe là » opens on the site's example, in the page's HTML (docs/audits/2026-12-26/FAILURE_MODES_SIGNING_FIRST.md).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { compile, React, renderToStaticMarkup } from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as config from "../dashboard/frontend/src/i18n/config.js";
import * as details from "../dashboard/frontend/src/i18n/details-server.js";
import * as transfer from "../dashboard/frontend/src/services/transfer.js";
import { FEATURES } from "../dashboard/shared/plan-access.js";
import * as pageRead from "../dashboard/frontend/src/server/page-read.js";
import { examplePage, viewPage, viewQuery, viewsOf } from "../dashboard/frontend/src/services/view-pages.js";

const HOUR = 3600_000, NOW = Date.UTC(2026, 11, 26, 12);
// Once the tool is its plan's: while it is open to all, a transfer has its own page (transfer-share.test.mjs, S15).
const address = (query) => viewPage("/joueurs", new URLSearchParams(query), Infinity);

test("SF-1 an address that names a player, a club or a price never gets the example's page", () => {
  assert.equal(address("playersView=transfer"), "transfer-example");
  assert.equal(address("season=2026%2F2027&focus=europe&playersView=transfer"), "transfer-example");
  for (const setting of ["joueur=p_0pG7uM", "club=t_21IR9d", "prix=0", "vue=affiche", "joueur="])
    assert.equal(address(`playersView=transfer&${setting}`), "transfer", setting);
  // The page's own name is no view: typed in an address, it is the directory's.
  assert.equal(address("playersView=transfer-example"), "");
  assert.equal(address("playersView=finds"), "finds");
});

test("SF-2 the example's page is one of its own, for the same view, and no other view has one", () => {
  assert.deepEqual(viewsOf("/joueurs"), ["finds", "compare", "transfer"]);
  const own = readFileSync(new URL("../dashboard/frontend/app/(locale)/loc/[lang]/joueurs/v/transfer-example/page.jsx", import.meta.url), "utf8");
  // Its code comes with the page's: a lazy one took the tool away for half a second as the page woke up.
  assert.match(own, /^import Transfer from .*tools\/Transfer\.jsx";$/m);
  for (const page of ["transfer", "transfer-example"]) assert.equal(viewQuery("/joueurs", page), "playersView=transfer");
  assert.equal(viewQuery("/joueurs", "finds-example"), "");
  assert.equal(viewQuery("/clubs", "transfer-example"), "");
  assert.equal(examplePage("/joueurs", "transfer-example"), "transfer");
  for (const page of ["transfer", undefined, "-example", "constructor-example"]) assert.equal(examplePage("/joueurs", page), "", String(page));
});

const club = (id, name) => ({ id, name });
const EXAMPLE = {
  player: { id: "p_0pG7uM", name: "A", team: club("t_aaaaaa", "Fenerbahçe Spor Kulübü") },
  clubs: [{ ...club("t_bbbbbb", "Manchester United FC"), z: 0 }], best: "t_bbbbbb", past: [],
};
const THERE = { near: [{ player: { id: "p_1" }, from: club("t_c", "Paris FC"), to: club("t_d", "Manchester City FC") }], dots: { 50: [1] } };
const BOOT = { resources: { manifest: { defaultSeason: "2026/2027" } }, createdAt: 1 };

async function server(answers, { lang = "fr", now = NOW, at } = {}) {
  const asked = [];
  const { withTransferExample } = await compile("server/transfer-example.js", {
    "../i18n/config.js": config, "../i18n/details-server.js": details, "../services/transfer.js": transfer,
    "./page-read.js": pageRead, "./directory-bootstrap.js": { serverJson: () => assert.fail("the real API") },
  });
  const fetchJson = async (path, { onKept }) => {
    asked.push(path);
    const answer = answers[path.split("signing-example")[1]];
    if (answer instanceof Error || answer === undefined) throw answer || new Error(`unexpected ${path}`);
    if (at) onKept(at);
    return structuredClone(answer);
  };
  return { asked, page: await withTransferExample(BOOT, lang, { fetchJson, now }) };
}
const KEY = "transfer:signing-example", ONE = `${KEY}?club=t_bbbbbb`;

test("SF-3 the page holds the example, his best club and the tool's texts, under the names the browser reads", async () => {
  const { asked, page } = await server({ "": EXAMPLE, "?club=t_bbbbbb": THERE }, { lang: "de" });
  assert.deepEqual(asked, ["/api/forecasts/signing-example", "/api/forecasts/signing-example?club=t_bbbbbb"]);
  assert.equal(page.resources[KEY].player.team.name, "Fenerbahçe");
  assert.equal(page.resources[KEY].clubs[0].name, "Man United");
  assert.equal(page.resources[ONE].near[0].to.name, "Man City");
  assert.deepEqual(page.resources["tool-texts:de"], JSON.parse(readFileSync(new URL("../dashboard/frontend/public/i18n/tools/de.json", import.meta.url), "utf8")));
  assert.equal(page.resources.manifest, BOOT.resources.manifest);
  assert.equal(page.resourceTimes[KEY], NOW);
  assert.equal(page.resourceUntil[KEY], NOW + 12 * HOUR);
  // The texts change with the site alone.
  assert.ok(Date.now() - page.resourceTimes["tool-texts:de"] < 0);
  assert.equal(page.resourceUntil["tool-texts:de"], undefined);
});

test("SF-4 without an answer, a player or his club, the page is the one of before", async () => {
  const down = new Error("503");
  for (const answers of [
    { "": down }, { "": null }, { "": { ...EXAMPLE, player: null } }, { "": { ...EXAMPLE, best: "t_zzzzzz" } }, { "": {} },
  ])
    assert.equal((await server(answers)).page, BOOT);
  // His club alone missing: the map is there, the browser asks for the rest.
  const { page } = await server({ "": EXAMPLE, "?club=t_bbbbbb": down });
  assert.ok(page.resources[KEY]);
  assert.ok(!(ONE in page.resources));
});

test("SF-5 an answer kept through an outage is dated when it was read, and not shown past twelve hours", async () => {
  const answers = { "": EXAMPLE, "?club=t_bbbbbb": THERE };
  const { page } = await server(answers, { at: NOW - HOUR });
  assert.equal(page.resourceTimes[KEY], NOW - HOUR);
  assert.equal(page.resourceUntil[KEY], NOW + 11 * HOUR);
  assert.equal((await server(answers, { at: NOW - 13 * HOUR })).page, BOOT);
});

test("SF-6 every language of the site has its file of texts on the server", async () => {
  for (const file of readdirSync(new URL("../dashboard/frontend/public/i18n/tools", import.meta.url)))
    assert.ok((await details.readTextsJson("tools", file.slice(0, -5)))["ask.transfer"], file);
});

/** The tool as it is drawn for a reader whose plan is `access`, before or after the page's code. */
function tool(access, code = true, { state, response, capture, level = null } = {}) {
  const figure = [[0.6, 0.4, 0.8]];
  const data = {
    player: { id: "p_0pG7uM", name: "Victor", role: "O", price: 65, share: 70, team: club("t_aaaaaa", "Galatasaray") },
    clubs: [{ ...club("t_bbbbbb", "Everton"), league: "l_1", z: 0, to: figure }], best: "t_bbbbbb", fee: [0, 0, 0],
    leagues: [{ id: "l_1", name: "Premier League" }], stats: ["goals"], now: [0.5], ideas: [], past: [], dots: {},
    record: { bars: [[20, 50, 45]], arrivals: 20, since: "2025-01-01" },
    ...response,
  };
  const load = tree({
    react: { ...React, createElement(...args) {
      const element = React.createElement(...args);
      if (element.type === "button" && element.props.children === "transfer.open") capture?.(element.props.onClick);
      return element;
    } },
    "next/link": { __esModule: true, default: ({ prefetch, ...rest }) => React.createElement("a", rest) },
    "hooks/useAccess.js": { useAccess: () => access, useLevel: () => level },
    "hooks/useStaticRender.js": { useHydrated: () => code },
    "hooks/useToolState.js": { __esModule: true, default: () => [{ joueur: "", club: "", prix: -1, vue: "", ...state }, () => {}] },
    "hooks/useCrestColours.js": { __esModule: true, default: () => ({}) },
    "i18n/I18nProvider.jsx": { useI18n: () => ({ t: (key) => key, lang: "fr" }) },
    "i18n/tools.js": { useTools: () => ({ tl: (key, vars) => (vars?.date ? `${key} ${vars.date}` : key), ready: true }) },
    "services/resources.js": { useResource: (_, __, enabled) => ({ value: enabled ? data : null }), json: () => {} },
    "components/ClubPicker.jsx": { PlayerPicker: () => React.createElement("search") },
    "components/IfOld.jsx": { __esModule: true, default: () => null },
    "components/SelectPill.jsx": { __esModule: true, default: () => null },
  });
  return renderToStaticMarkup(React.createElement(load("components/tools/Transfer.jsx").default));
}

test("SF-7 only a reader without the plan is sent to the plans: not one whose plan is on its way, or whose account did not answer", () => {
  assert.match(tool("locked"), /href="\/offres\?offre=pro"/);
  assert.match(tool("open"), /<search>/);
  for (const access of ["pending", "error"]) {
    const html = tool(access);
    assert.match(html, /Victor/);
    assert.doesNotMatch(html, /offres|<search>/, access);
  }
});

test("SF-9 while the tool is open to all, who would lose it reads until when; nobody else does", (t) => {
  const until = FEATURES.transfer.free * 1000, before = until - 30 * 86_400_000;
  t.mock.timers.enable({ apis: ["Date"], now: before });
  for (const now of [before, until - 1]) {
    t.mock.timers.setTime(now);
    for (const level of [0, 1, 2]) assert.match(tool("open", true, { level }), /<p class="tr-free">transfer\.everyone 1er février<\/p>/, String(level));
    for (const level of [3, 4, null, "error"]) assert.doesNotMatch(tool("open", true, { level }), /tr-free/, String(level));
  }
  t.mock.timers.setTime(until);
  assert.doesNotMatch(tool("locked", true, { level: 0 }), /tr-free/);
  assert.deepEqual(["en", "de", "es", "ru"].map((lang) => transfer.lastDay(until / 1000, lang)), ["1 February", "1. Februar", "1 de febrero", "1 февраля"]);
  assert.equal(transfer.lastDay(Date.parse("2027-09-02T00:00:00+02:00") / 1000, "fr"), "1er septembre");
  assert.equal(transfer.lastDay(Date.parse("2027-09-12T00:00:00+02:00") / 1000, "fr"), "11 septembre");
});

test("SF-8 the price does not move before the page's code can follow it", () => {
  assert.match(tool("pending", false), /<label class="tool-range" inert="">/);
  assert.match(tool("pending", true), /<label class="tool-range">/);
});

test("no example leaves the picker available to a subscriber and an empty message to everyone", () => {
  for (const access of ["open", "locked", "pending", "error"]) {
    const html = tool(access, true, { response: { player: null } });
    assert.match(html, /transfer.none/);
    assert.equal(html.includes("<search>"), access === "open");
  }
});

for (const vue of ["", "affiche"]) test(`playing time remains available without common stats on the ${vue || "map"}`, () => {
  const response = {
    stats: [], now: [], clubs: [{ ...club("t_bbbbbb", "Everton"), z: 0, to: [], league: "l_1" }],
    dots: { 50: Array.from({ length: 100 }, (_, i) => i + 1) },
  };
  const html = tool("open", true, { response, state: { vue } });
  assert.match(html, /Everton/);
  assert.match(html, /tr-seasons/);
  assert.match(html, /<output>50<small>%/);
  assert.doesNotMatch(html, /transfer\.(does|per90)|90 min|NaN|undefined/);
  assert.match(tool("open", true, { state: { vue } }), /transfer\.stat\.goals/);
});

test("the selected club stays on a fixed chance scale over both sides of the fee curve", () => {
  const response = {
    fee: [0, 0.24, -0.6],
    clubs: [{ ...club("t_bbbbbb", "Everton"), z: -0.575, to: [[0.6, 0.4, 0.8]], league: "l_1" }],
  };
  let axis;
  for (const [prix, chance] of [[15, 52], [0, 36], [80, 38]]) {
    const html = tool("open", true, { state: { prix }, response });
    const ticks = [...html.matchAll(/<text x="([\d.]+)"[^>]*>(\d+) %<\/text>/g)].map(([, x, v]) => [Number(v), Number(x)]);
    const x = Number(html.match(/--x:([\d.]+)/)[1]) * 338 / 100;
    const at = new Map(ticks);
    assert.ok(Math.abs(x - (at.get(0) + (at.get(40) - at.get(0)) * chance / 40)) < 0.01, `${chance}% at ${x} on ${ticks}`);
    axis ??= ticks;
    assert.deepEqual(ticks, axis);
  }
});

test("opening the poster before the slider settles preserves the map price for Back", (t) => {
  let click;
  tool("open", true, { state: { prix: 15 }, capture: (open) => { click = open; } });
  const location = new URL("https://site.test/joueurs?playersView=transfer&prix=5#result");
  const entries = [location];
  globalThis.window = { location, history: {
    replaceState: (_, __, url) => { entries[entries.length - 1] = new URL(url, location); },
    pushState: (_, __, url) => entries.push(new URL(url, location)),
  }, scrollTo() {} };
  t.after(() => { delete globalThis.window; });
  click();
  assert.equal(entries.length, 2);
  for (const url of entries) {
    assert.equal(url.searchParams.get("prix"), "15");
    assert.equal(url.searchParams.get("playersView"), "transfer");
    assert.equal(url.hash, "#result");
  }
  assert.equal(entries[0].searchParams.has("vue"), false);
  assert.equal(entries[1].searchParams.get("vue"), "affiche");
  assert.equal(entries[1].searchParams.get("club"), "t_bbbbbb");
});
