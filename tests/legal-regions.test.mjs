// The terms of sale by region (24 December 2026): one version per legal area, picked from the buyer's country.
// Failure modes and expected outcomes, written before the code:
//  G1 Four versions: eu (French, binding, the bare address), uk, us, intl (English, binding), each at its own static
//     address under /conditions-generales-de-vente, each a page of the app directory and a static page (no data
//     providers, so the server's HTML carries the whole text), and a public route of the proxy (otherwise the bare
//     address is served by the app shell and the text never reaches the server's HTML).
//  G2 The country decides: every EU and EEA state and the French overseas territories → eu; the United Kingdom
//     and the Crown dependencies → uk; the United States and its territories → us; any other known country → intl;
//     an unknown or malformed country → eu (the French site's default, the most protective version). Case and
//     spaces do not matter.
//  G3 saleTermsUrl(country) gives the absolute address of the right version on the public site, for the payment
//     page (Stripe shows it outside the site).
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const regions = await import("../dashboard/frontend/src/content/legal-regions.js");
const { STATIC_PAGES } = await import("../dashboard/frontend/src/services/route-data.js");
const proxy = readFileSync(new URL("../dashboard/frontend/proxy.js", import.meta.url), "utf8");
const publicRoutes = proxy.slice(proxy.indexOf("const PUBLIC_ROUTES"), proxy.indexOf("]);", proxy.indexOf("const PUBLIC_ROUTES")));
const app = fileURLToPath(new URL("../dashboard/frontend/app/(locale)/loc/[lang]", import.meta.url));

test("G1: four versions, each a static page of the app", () => {
  const list = regions.SALE_TERMS_REGIONS;
  assert.deepEqual(list.map((r) => r.id), ["eu", "uk", "us", "intl"]);
  assert.deepEqual(list.map((r) => r.path), [
    "/conditions-generales-de-vente",
    "/conditions-generales-de-vente/royaume-uni",
    "/conditions-generales-de-vente/etats-unis",
    "/conditions-generales-de-vente/international",
  ]);
  assert.deepEqual(list.map((r) => r.language), ["fr", "en", "en", "en"]);
  for (const r of list) {
    assert.ok(STATIC_PAGES.has(r.path), `${r.path} is a static page`);
    assert.ok(existsSync(`${app}${r.path}/page.jsx`), `${r.path}: page.jsx`);
    assert.ok(publicRoutes.includes(`"${r.path}"`), `${r.path} is a public route of proxy.js`);
  }
});

test("G2: the country picks the version", () => {
  const pick = regions.saleTermsRegion;
  for (const c of ["FR", "DE", "IE", "PL", "HR", "NO", "IS", "LI", "RE", "GP", "NC", "PF", "MF"]) assert.equal(pick(c), "eu", c);
  for (const c of ["GB", "IM", "JE", "GG"]) assert.equal(pick(c), "uk", c);
  for (const c of ["US", "PR", "GU", "VI", "AS", "MP"]) assert.equal(pick(c), "us", c);
  for (const c of ["CH", "CA", "BR", "AU", "JP", "MA", "SN"]) assert.equal(pick(c), "intl", c);
  for (const c of [undefined, null, "", "XX", "F", "FRA", 12]) assert.equal(pick(c), "eu", String(c));
  assert.equal(pick(" gb "), "uk");
  assert.equal(pick("us"), "us");
});

test("G3: the absolute address for the payment page", () => {
  assert.equal(regions.saleTermsUrl("GB"), "https://app.agonetic.com/conditions-generales-de-vente/royaume-uni");
  assert.equal(regions.saleTermsUrl("FR"), "https://app.agonetic.com/conditions-generales-de-vente");
  assert.equal(regions.saleTermsUrl("CH"), "https://app.agonetic.com/conditions-generales-de-vente/international");
});
