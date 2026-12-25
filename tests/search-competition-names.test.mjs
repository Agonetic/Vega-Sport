// What a visitor types for a competition: its name in their language, once, the best known first.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSearchIndex,
  searchIndex,
} from "../dashboard/frontend/src/services/global-search.js";

const catalogue = [
  { id: "l_a1", name: "CAF Champions League", country: "Africa", seasons: ["2026/2027"] },
  { id: "l_0bfbkO", name: "Champions League", country: "UEFA", seasons: ["2026/2027"] },
  { id: "l_38d9HA", name: "Europa League", country: "UEFA", seasons: ["2026/2027"] },
  { id: "l_f1", name: "Ligue 1", country: "France", seasons: ["2026/2027"] },
  { id: "l_f2", name: "Ligue 2", country: "France", seasons: ["2026/2027"] },
  { id: "l_c1", name: "Coupe de France", country: "France", seasons: ["2026/2027", "2025/2026"] },
  { id: "l_c2", name: "Coupe de France", country: "France", seasons: ["2025/2026"] },
  { id: "l_c3", name: "Coupe de France", country: "", seasons: ["2024/2025"] },
  { id: "l_g", name: "Premier League", country: "Ghana", seasons: ["2026/2027"] },
  { id: "l_4WFCIZ", name: "Premier League", country: "England", seasons: ["2026/2027"] },
  { id: "l_n", name: "Premier League", country: "", seasons: ["2020/2021"] },
];
const index = buildSearchIndex({ appearances: [], matches: [] }, catalogue);
const ids = (query) => searchIndex(index, query).competitions.map((c) => c.id);

test("Europe's cups answer to their French, Spanish, Portuguese and Russian names", () => {
  for (const name of ["Ligue des champions", "ligue des ch", "Liga de Campeones", "Liga dos Campeões", "Лига чемпионов"])
    assert.equal(ids(name)[0], "l_0bfbkO", name);
  assert.equal(ids("Ligue Europa")[0], "l_38d9HA");
});

test("« ligue » is still the leagues that bear the word first", () => {
  assert.deepEqual(ids("ligue").slice(0, 2), ["l_f1", "l_f2"]);
});

test("the same cup filed by several sources is offered once", () => {
  assert.deepEqual(ids("coupe de france"), ["l_c1"]);
});

test("leagues of one name in several countries all stay, the great one first", () => {
  assert.deepEqual(ids("premier league").sort(), ["l_4WFCIZ", "l_g", "l_n"]);
  assert.equal(ids("premier league")[0], "l_4WFCIZ");
});
