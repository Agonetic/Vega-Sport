// S083-14: the « ? » of the VAEP row spoke French on the player's page in six languages, and English from a sentence
// written in the component. Each measure's help is a text of the details pack, in the visitor's language.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { React, compile, defaultI18nContext, renderToStaticMarkup, src } from "./support/render-component.mjs";
import { SUPPORTED_LANGUAGES, localeOf } from "../dashboard/frontend/src/i18n/config.js";

const pack = (lang) => JSON.parse(readFileSync(new URL(`../dashboard/frontend/public/i18n/details/${lang}.json`, import.meta.url), "utf8"));
const service = await src("services/player-actions.js");
// The answer of GET /api/players/{id}/actions (backend/api/src/routes/profiles.mjs).
const answer = {
  season: "2026/2027",
  competition: { id: "l_4Kl4Q3", name: "Premier League" },
  role: "winger",
  position: "Ailier / milieu offensif",
  minutes: 1204,
  peers: 61,
  values: [
    { key: "vaep", value: 0.41, rank: 3, percentile: 97, offensive: 0.38, defensive: 0.03 },
    { key: "pv", value: 0.12, rank: 9, percentile: 87, offensive: 0.11, defensive: 0.01 },
    { key: "xt", value: 0.2, rank: 5, percentile: 93 },
  ],
};
let i18n;
const helps = [];
const { default: PlayerActionValues } = await compile("components/PlayerActionValues.jsx", {
  "../hooks/FootballContext.jsx": { useFootballData: () => ({ season: "2026/2027" }) },
  "../services/player-actions.js": { ...service, usePlayerActions: () => ({ value: answer }) },
  "./PlayerScoutCharts.jsx": { PercentileBadge: () => null },
  "./Hint.jsx": { Hint: ({ label, text }) => (helps.push([label, text]), null) },
  "./UI.jsx": { Missing: () => null },
  "../i18n/I18nProvider.jsx": { useI18n: () => i18n },
  "./PlayerScout.module.css": { __esModule: true, default: {} },
});

test("the help of the VAEP and of the possession value is in the visitor's language", () => {
  const vaep = {};
  for (const lang of SUPPORTED_LANGUAGES) {
    const texts = pack(lang);
    i18n = { ...defaultI18nContext, lang, locale: localeOf(lang), td: (key) => texts[key] ?? key };
    helps.length = 0;
    const html = renderToStaticMarkup(React.createElement(PlayerActionValues, { id: "p_0pG7uM" }));
    assert.deepEqual(helps.map(([label]) => label), ["VAEP", texts["player.actions.pvLabel"]], lang);
    assert.equal(helps[1][1], texts["player.actions.pvHint"], lang);
    // The expected threat has no parts: its help is written on the row.
    assert.ok(html.includes(texts["player.actions.xtHint"]), lang);
    vaep[lang] = helps[0][1];
  }
  assert.equal(vaep.fr, "Ce que ses actions changent aux chances de marquer et d’encaisser");
  assert.equal(vaep.en, "How his actions change the chances of scoring and conceding");
  assert.equal(vaep.es, "Lo que sus acciones cambian en la probabilidad de marcar y de encajar");
  assert.equal(new Set(Object.values(vaep)).size, 8, "one text for each language");
});
