// The plans' page (/offres) says what the grid does, in every language (docs/COMPTES_SITE.md section 13).
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { FEATURES, LEVELS, PRICES } from "../dashboard/shared/plan-access.js";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";
import { FREE_FEATURES, plansCopy } from "../dashboard/frontend/src/i18n/plans-server.js";

const SRC = new URL("../dashboard/frontend/src/", import.meta.url);
const holes = (text) => (text.match(/\{\w+\}/g) || []).sort().join();

test("O1 each language names exactly the features of the grid, and the free ones", () => {
  const reference = plansCopy("fr");
  const expected = [...FREE_FEATURES, ...Object.keys(FEATURES)].sort();
  for (const lang of SUPPORTED_LANGUAGES) {
    const copy = plansCopy(lang);
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(reference).sort(), lang);
    assert.deepEqual(Object.keys(copy.features).sort(), expected, lang);
    for (const [key, texts] of Object.entries(copy.features))
      assert.ok(texts.length === 2 && texts.every(Boolean), `${lang} ${key}`);
    for (const key of ["everything", "trial", "choose"])
      assert.equal(holes(copy[key]), holes(reference[key]), `${lang} ${key}`);
    if (lang !== "fr") assert.notEqual(copy.metaDescription, reference.metaDescription, lang);
  }
});

test("O2 every paid plan has both prices, and the year costs less than twelve months", () => {
  assert.deepEqual(Object.keys(PRICES), Object.keys(LEVELS).filter((plan) => plan !== "free"));
  for (const { month, year } of Object.values(PRICES))
    assert.ok(Number.isInteger(month) && Number.isInteger(year) && year < 12 * month);
});

test("O3 every feature of the grid is locked somewhere on the site", () => {
  const code = ["components", "hooks"]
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
