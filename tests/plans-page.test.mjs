// The plans' page (/offres) says what the grid does, in every language (docs/COMPTES_SITE.md section 14).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { FEATURES, LEVELS, PRICES } from "../dashboard/shared/plan-access.js";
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
  fit: "player.proj.heading",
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
};

test("O1 the table names every feature of the grid and nothing else, complete in each language", () => {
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
  }
});

test("O5 a row bears the title its block has on the site, and each page goes from Free to Pro", async () => {
  for (const lang of SUPPORTED_LANGUAGES) {
    const titles = await loadServerDetails(lang);
    for (const [id, key] of Object.entries(TITLES))
      assert.equal(plansCopy(lang).rows[id][0], titles[key], `${lang} ${id}`);
    const tools = JSON.parse(fs.readFileSync(new URL(`../public/i18n/tools/${lang}.json`, SRC), "utf8"));
    assert.equal(plansCopy(lang).rows.reliability[0], tools["truth.tab"], lang);
  }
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

test("O6 every lock says what is behind it, in the words of its row on /offres", () => {
  const code = fs
    .readdirSync(new URL("components/", SRC))
    .filter((file) => file.endsWith(".jsx") && file !== "PlanGate.jsx")
    .map((file) => fs.readFileSync(new URL(`components/${file}`, SRC), "utf8"))
    .join("\n")
    // ClubGate is the club's PlanGate: its own tag passes its props on.
    .replace(/<PlanGate\s+feature="clubDepth"[^>]*\{\.\.\.gate\}/, "")
    .replaceAll("<ClubGate", '<PlanGate feature="clubDepth"');
  const locks = [...code.matchAll(/<Plan(?:Gate|Lock)\b[^>]*?feature="(\w+)"[^]*?>/g)].filter(([tag]) => !/\srow\s/.test(tag));
  assert.ok(locks.length > 15);
  for (const [tag, feature] of locks) {
    const row = /says="(\w+)"/.exec(tag)?.[1];
    if (row) assert.equal(ROWS[row], feature, tag);
    else assert.match(tag, /says=\{TOPIC_ROWS\[current\] \|\| current\}/, tag);
  }
  const rows = [...code.matchAll(/says="(\w+)"/g)].map(([, row]) => row);
  const topics = Object.keys(ROWS).filter((row) => ROWS[row] === "matchAnalysis" && row in TITLES);
  for (const lang of SUPPORTED_LANGUAGES) {
    const tools = JSON.parse(fs.readFileSync(new URL(`../public/i18n/tools/${lang}.json`, SRC), "utf8"));
    for (const row of [...rows, ...topics]) assert.equal(tools[`lock.${row}`], plansCopy(lang).rows[row][1], `${lang} ${row}`);
    assert.equal(holes(tools["lock.trial"]), holes("{days} {price}"), lang);
  }
});

test("O3 every feature of the grid is locked somewhere on the site", () => {
  const code = ["components", "components/tools", "hooks"]
    .flatMap((dir) => fs.readdirSync(new URL(`${dir}/`, SRC)).map((file) => `${dir}/${file}`))
    .filter((file) => /\.jsx?$/.test(file))
    .map((file) => fs.readFileSync(new URL(file, SRC), "utf8"))
    .join("\n");
  for (const feature of Object.keys(FEATURES))
    assert.match(code, new RegExp(`(feature=|useAccess\\()"${feature}"`), feature);
});

test("O4 the page's texts stay out of the client's code", () => {
  for (const dir of ["components", "hooks", "services"])
    for (const file of fs.readdirSync(new URL(`${dir}/`, SRC)))
      if (/\.jsx?$/.test(file))
        assert.doesNotMatch(fs.readFileSync(new URL(`${dir}/${file}`, SRC), "utf8"), /plans-server/, file);
});

test("each paid row, and no free one, says where its block is, by names the site gives in every language", async () => {
  const paid = Object.keys(ROWS).filter((id) => ROWS[id]);
  assert.deepEqual(Object.keys(PLAN_PLACES).sort(), paid.sort());
  for (const lang of SUPPORTED_LANGUAGES) {
    const names = { ...(await loadServerCoreMessages(lang)), ...(await loadServerDetails(lang)) };
    for (const [id, keys] of Object.entries(PLAN_PLACES))
      for (const key of keys) assert.ok(names[key], `${lang} ${id} ${key}`);
  }
});
