// The twelve tools on the real read API: its handler (backend/api) on the seeded base of its own suite, behind the real
// gate and paywall table. What fixtures/api.mjs invents, this holds to what the API answers.
//
//   VEGA_V2_API_NODE_TEST_DSN=postgresql://<owner>@127.0.0.1:5432/vega_v2_api_node_test node --test test/tools-contract.test.mjs
//
// Needs `npm ci` in backend/api too, and a python3 with backend/requirements.txt for the seed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createKeyring, verifyPass } from "../../account/src/pass.mjs";
import { createApi } from "../src/tools/api.mjs";
import { runTool, TOOLS } from "../src/tools/index.mjs";
import { createCatalogue } from "../src/tools/scope.mjs";

const skip = !process.env.VEGA_V2_API_NODE_TEST_DSN && "requires VEGA_V2_API_NODE_TEST_DSN (local vega_v2_api_node_test)";
// Its hooks seed the base before the first test: loaded only with a base, pg being backend/api's own.
const { context } = skip ? {} : await import("../../api/test/context.mjs");
const NOW = Date.parse("2025-09-04T12:00:00Z") / 1000;
const keyring = createKeyring({ current: "k1", keys: { k1: Buffer.alloc(32, 7) } });

function setup(level = 3) {
  const refused = [];
  const api = createApi({
    origin: "https://api.test",
    keyring,
    clock: () => NOW,
    async fetch(url, { headers }) {
      assert.equal(verifyPass(headers["x-vega-pass"], keyring, NOW).level, level);
      const response = await context.handle(new Request(url, { headers }));
      if (!response.ok) refused.push(`${response.status} ${new URL(url).pathname}${new URL(url).search}`);
      return response;
    },
  });
  return { refused, context: { read: api.reader({ accountId: "acc-1", level }), catalogue: createCatalogue(), today: "2025-09-04", redistributes: true } };
}

/** Each tool, what it is asked, and a field its answer holds on the seeded base. */
const CALLS = [
  ["rechercher", { texte: "durand" }, (v) => v.joueurs[0].id === "p_aaaab1"],
  ["rechercher", { texte: "olympique" }, (v) => v.clubs[0].id === "t_aaaaa1" && v.clubs[0].competition === "Ligue 1"],
  ["fiche_joueur", { joueur: "p_aaaab1" }, (v) => v.saison_total.buts === 2 && v.derniers_matchs.length === 3 && v.score_agonetic.score > 0],
  ["fiche_club", { club: "t_aaaaa1" }, (v) => v.nom === "Olympique Été" && v.competitions[0].bilan.joues === 3 && v.derniers_matchs.length === 3],
  ["match", { match: "m_aaaaa1" }, (v) => v.score === "2-0" && v.evenements.length > 0],
  ["match", { match: "m_aaaaa6" }, (v) => v.statut === "à venir" && !v.score],
  ["calendrier", { competition: "Ligue 1" }, (v) => v.matchs[0].match === "m_aaaaa6"],
  ["calendrier", { club: "t_aaaaa1", statut: "joues" }, (v) => v.matchs.length === 3 && v.matchs[0].date > v.matchs[2].date],
  ["calendrier", { club: "t_aaaaa1", adversaire: "t_aaaaa2" }, (v) => v.matchs[0].score === "2-0"],
  ["classement", { competition: "Ligue 1" }, (v) => v.tableaux[0].clubs[0].rang === 1],
  ["classement_agonetic", { liste: "joueurs" }, (v) => v.lignes[0].score > 0],
  ["classement_agonetic", { liste: "clubs" }, (v) => v.lignes[0].elo > 0],
  ["classement_agonetic", { liste: "selections" }, (v) => v.selections_classees === 0],
  ["meilleurs_joueurs", { statistique: "buts", competitions: ["ligue 1"] }, (v) => v.joueurs[0].buts === 3 && v.joueurs[0].minutes > 0],
  ["meilleurs_joueurs", { statistique: "forme" }, (v) => v.saison === "2025/2026"],
  ["prevision_match", { match: "m_aaaaa6" }, (v) => Math.abs(v.chances_pourcent.domicile + v.chances_pourcent.nul + v.chances_pourcent.exterieur - 100) < 0.2],
  ["prevision_saison", { competition: "Ligue 1" }, (v) => v.clubs[0].points_projetes > 0],
  ["ballon_or", {}, (v) => v.lignes[0].note > 0],
];

test("every tool reads the real API without a refused request", { skip }, async () => {
  for (const [name, input, holds] of CALLS) {
    const { refused, context: asked } = setup();
    const { ok, value } = await runTool(name, input, asked);
    assert.ok(ok && holds(value), `${name} ${JSON.stringify(input)}: ${JSON.stringify(value)}`);
    // A 404 is an answer (no probable line-up, no grade); a 400 is a parameter the API does not know.
    assert.deepEqual(refused.filter((line) => !line.startsWith("404")), [], name);
    assert.ok(!/https?:|image|market|contract|odds|foot"/i.test(JSON.stringify(value)), `${name}: ${JSON.stringify(value)}`);
  }
});

test("every statistic, base and position the schema offers is one the API ranks", { skip }, async () => {
  const { statistique, base, poste } = TOOLS.meilleurs_joueurs.input.shape;
  const asked = [...statistique.options.map((s) => ({ statistique: s })), ...base.unwrap().options.map((b) => ({ statistique: "buts", base: b, minutes_minimum: 90 })), ...poste.unwrap().options.map((p) => ({ statistique: "buts", poste: p, ordre: "croissant" }))];
  for (const input of asked) {
    const { refused, context: with_ } = setup();
    const { ok, value } = await runTool("meilleurs_joueurs", input, with_);
    assert.ok(ok, `${JSON.stringify(input)}: ${JSON.stringify(value)}`);
    assert.deepEqual(refused, [], JSON.stringify(input));
  }
  for (const position of TOOLS.classement_agonetic.input.shape.poste.unwrap().options) {
    const { refused, context: with_ } = setup();
    await runTool("classement_agonetic", { liste: "joueurs", poste: position }, with_);
    // 404: a position the API knows, held by nobody in the seeded base.
    assert.deepEqual(refused.filter((line) => !line.startsWith("404")), [], position);
  }
});
