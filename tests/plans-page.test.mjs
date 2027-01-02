// The plans' page (/offres) says what the grid does, in every language (docs/COMPTES_SITE.md section 14).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { FEATURES, LEVELS, LISTS, PRICES } from "../dashboard/shared/plan-access.js";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";
import { loadServerDetails } from "../dashboard/frontend/src/i18n/details-server.js";
import { loadServerCoreMessages } from "../dashboard/frontend/src/i18n/server-messages.js";
import { PLAN_PLACES, PLAN_TABLE, plansCopy } from "../dashboard/frontend/src/i18n/plans-server.js";

const SRC = new URL("../dashboard/frontend/src/", import.meta.url);
const holes = (text) => (text.match(/\{\w+\}/g) || []).sort().join();

const ROWS = Object.assign({}, ...Object.values(PLAN_TABLE));
/** The rows named after one block of the site, with the block's own title. */
const TITLES = {
  chances: "match.review.chances",
  turns: "analysis.turns.tab",
  zones: "match.zonesTitle",
  network: "match.passNetworksTitle",
  threat: "analysis.threat.tab",
  pressing: "match.mx.pressing",
  sequences: "match.mx.sequences",
  momentum: "match.vx.momentum",
  impact: "match.review.impact",
  bench: "match.bench",
  gamePlan: "opposition.plan",
  absence: "analysis.preview.sim",
  costs: "analysis.preview.costs",
  signing: "analysis.signing.tab",
  actions: "player.actions.title",
  partners: "player.partners.title",
  halves: "player.halves.title",
  faced: "player.faced.title",
  physical: "player.phys.title",
  alike: "player.tab.similar",
  swap: "player.swap.title",
  circuits: "club.passing.title",
  changes: "club.subs.title",
  ages: "club.age.title",
  clubsAlike: "club.tab.similar",
  atlas: "club.style.mapTitle",
  season: "league.finalPlace",
  exact: "match.preview.exactScoreTab",
  preStyle: "match.mx.teamStyle",
  matchModels: "match.vx.models",
  percentiles: "player.radar.percentiles",
  advanced: "player.tab.advanced",
  scouting: "player.tab.scouting",
  level: "analysis.player.age",
  contexts: "player.x.paneContext",
  roles: "player.overview.statProfile",
  compareAll: "player.cmp.everyFigure",
  clubStats: "club.stats.every",
  style: "club.tab.style",
  trends: "analysis.evo.tab",
  deserved: "analysis.evo.deserved",
};

const toolsFor = (lang) => JSON.parse(fs.readFileSync(new URL(`../public/i18n/tools/${lang}.json`, SRC), "utf8"));

test("O1 O5 plan rows use the site’s titles and locations in each language, ordered from Free to Pro", async () => {
  const features = new Set(Object.values(ROWS).filter(Boolean));
  assert.deepEqual([...features].sort(), Object.keys(FEATURES).sort());
  const reference = plansCopy("fr");
  for (const lang of SUPPORTED_LANGUAGES) {
    const copy = plansCopy(lang);
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(reference).sort(), lang);
    assert.deepEqual(Object.keys(copy.groups), Object.keys(PLAN_TABLE), lang);
    assert.deepEqual(Object.keys(copy.pitch), Object.keys(LEVELS), lang);
    assert.deepEqual(Object.keys(copy.rows).sort(), Object.keys(ROWS).sort(), lang);
    for (const [id, texts] of Object.entries(copy.rows))
      assert.ok(texts.length === 2 && texts.every(Boolean), `${lang} ${id}`);
    for (const key of ["trial", "choose"])
      assert.equal(holes(copy[key]), holes(reference[key]), `${lang} ${key}`);
    if (lang !== "fr") assert.notEqual(copy.metaDescription, reference.metaDescription, lang);
    const titles = await loadServerDetails(lang);
    for (const [id, key] of Object.entries(TITLES))
      assert.equal(copy.rows[id][0], titles[key], `${lang} ${id}`);
    assert.equal(copy.rows.reliability[0], toolsFor(lang)["truth.tab"], lang);
    assert.equal(copy.rows.ball[0], toolsFor(lang)["board.ballTitle"], lang);
    assert.equal(copy.rows.passMaps[0], toolsFor(lang)["scout.passTitle"], lang);
    const names = { ...(await loadServerCoreMessages(lang)), ...titles };
    assert.equal(copy.rows.finds[0], names["nav.finds"], lang);
    const { free, paid } = LISTS;
    assert.deepEqual(copy.rows.lists[1].match(/\d+/g).map(Number), [free.lists, free.players, paid.lists, paid.players], lang);
    for (const [id, keys] of Object.entries(PLAN_PLACES))
      for (const key of keys) assert.ok(names[key], `${lang} ${id} ${key}`);
  }
  const paid = Object.keys(ROWS).filter((id) => ROWS[id]);
  assert.deepEqual(Object.keys(PLAN_PLACES).sort(), paid.sort());
  for (const [group, rows] of Object.entries(PLAN_TABLE)) {
    const levels = Object.values(rows).map((feature) => (feature ? FEATURES[feature].level : LEVELS.free));
    assert.deepEqual(levels, levels.toSorted(), group);
  }
});

test("O2 every paid plan has both prices, and the year costs less than twelve months", () => {
  assert.deepEqual(Object.keys(PRICES), Object.keys(LEVELS).filter((plan) => plan !== "free"));
  for (const { month, year } of Object.values(PRICES))
    assert.ok(Number.isInteger(month) && Number.isInteger(year) && year < 12 * month);
});

const client = ["components", "components/tools", "hooks", "services"].flatMap((dir) =>
  fs.readdirSync(new URL(`${dir}/`, SRC))
    .filter((file) => /\.jsx?$/.test(file))
    .map((file) => ({ dir, file, code: fs.readFileSync(new URL(`${dir}/${file}`, SRC), "utf8") })),
);

test("O3 O6 every paid feature has a lock and each lock describes its plan row", () => {
  const all = client.filter(({ dir }) => dir !== "services").map(({ code }) => code).join("\n");
  for (const feature of Object.keys(FEATURES))
    assert.match(all, new RegExp(`(feature=|useAccess\\()"${feature}"`), feature);
  const code = client
    .filter(({ dir, file }) => dir === "components" && file.endsWith(".jsx") && file !== "PlanGate.jsx")
    .map(({ code }) => code)
    .join("\n")
    // ClubGate is the club's PlanGate: its own tag passes its props on.
    .replace(/<PlanGate\s+feature="clubDepth"[^>]*\{\.\.\.gate\}/, "")
    .replaceAll("<ClubGate", '<PlanGate feature="clubDepth"');
  const locks = [...code.matchAll(/<Plan(?:Gate|Lock)\b[^>]*?feature="(\w+)"[^]*?>/g)].filter(([tag]) => !/\srow\s/.test(tag));
  assert.ok(locks.length > 15);
  const rows = [...code.matchAll(/says="(\w+)"/g)].map(([, row]) => row);
  for (const [tag, feature] of locks) {
    const row = /says="(\w+)"/.exec(tag)?.[1];
    if (tag.includes(TITLES.deserved) || tag.includes(TITLES.trends)) {
      const pair = /says=\{view === "analysis" \? "(\w+)" : "(\w+)"\}/.exec(tag)?.slice(1);
      assert.deepEqual(pair, ["deserved", "trends"], tag);
      for (const name of pair) assert.equal(ROWS[name], feature, tag);
      rows.push(...pair);
    } else if (row) assert.equal(ROWS[row], feature, tag);
    else assert.match(tag, /says=\{TOPIC_ROWS\[current\] \|\| current\}/, tag);
  }
  const topics = Object.keys(ROWS).filter((row) => ROWS[row] === "matchAnalysis" && row in TITLES);
  for (const lang of SUPPORTED_LANGUAGES) {
    const tools = toolsFor(lang);
    for (const row of [...rows, ...topics]) assert.equal(tools[`lock.${row}`], plansCopy(lang).rows[row][1], `${lang} ${row}`);
    assert.equal(holes(tools["lock.trial"]), holes("{days} {price}"), lang);
  }
});

test("O4 the page's texts stay out of the client's code", () => {
  for (const { dir, file, code } of client)
    assert.doesNotMatch(code, /plans-server/, `${dir}/${file}`);
});

test("Plus scouting keeps pass maps on Pro in every language", () => {
  assert.ok(FEATURES[ROWS.scouting].level < FEATURES[ROWS.passMaps].level);
  for (const lang of SUPPORTED_LANGUAGES) {
    const { scouting, passMaps } = plansCopy(lang).rows;
    assert.match(scouting[1], /\bPro\b/, lang);
    assert.ok(passMaps[1].length > 0, lang);
  }
});
