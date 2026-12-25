// S078-06: beside the scorer, the match of the week says « own goal » in the visitor's language. The home page never
// loads the details pack (td gives the key back there), so the text is one of the core pack.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, defaultI18nContext, renderToStaticMarkup, src } from "./support/render-component.mjs";
import { SUPPORTED_LANGUAGES } from "../dashboard/frontend/src/i18n/config.js";
import { loadMessages, translate } from "../dashboard/frontend/src/i18n/engine.js";

const insights = await src("services/home-insights.js");
const Child = ({ children }) => children ?? null;
let i18n;
const { MatchOfTheWeek } = await compile("components/HomeMatchday.jsx", {
  "next/link": { __esModule: true, default: ({ prefetch, ...props }) => React.createElement("a", props) },
  "./Icon.jsx": { __esModule: true, default: () => null },
  "./PhoneFold.jsx": { PhoneFoldToggle: () => null },
  "./LiveFirst.jsx": {},
  "./UI.jsx": { Media: () => null, Segments: () => null },
  "./NationalFlag.jsx": {},
  "../services/national-flags.js": {},
  "./Hint.jsx": { Term: Child },
  "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: (path) => path }) },
  "../hooks/useCrestColours.js": { __esModule: true, default: () => ({}) },
  "../hooks/useLiveMatch.js": {},
  "../services/resources.js": { useResource: () => ({}) },
  "../services/grades.js": {},
  "../services/format.js": { number: String },
  "../services/match-live.js": {},
  "../services/forecasts.js": {},
  "../services/match-shots.js": {},
  "../services/home-insights.js": {
    ...insights,
    homeShotReview: () => ({
      rows: [],
      timeline: { events: [], total: {}, goals: [{ side: "home", player: "Buteur", minute: 12, ownGoal: true }] },
    }),
  },
  "./HomeCommon.jsx": { shotMinute: (g) => `${g.minute}′`, clubLabel: String, Kicker: Child, lastName: String, matchHref: () => "/match", ordinal: String, shortDay: String },
  "../i18n/I18nProvider.jsx": { useI18n: () => i18n },
});

test("an own goal of the match of the week is marked in each of the eight languages", async () => {
  const match = { id: "m", date: "2026-12-05", league: "L", home: { id: "a", name: "A", score: 1 }, away: { id: "b", name: "B", score: 0 } };
  const marks = {};
  for (const lang of SUPPORTED_LANGUAGES) {
    const messages = await loadMessages(lang);
    i18n = { ...defaultI18nContext, lang, t: (key, vars) => translate(messages, key, vars), td: (key) => key };
    const html = renderToStaticMarkup(React.createElement(MatchOfTheWeek, { match, ranks: new Map() }));
    marks[lang] = html.match(/Buteur 12′\s*(.*?)<\/button>/)[1];
  }
  assert.deepEqual(marks, { fr: "(csc)", en: "(OG)", es: "(p.p.)", pt: "(GC)", de: "(ET)", nl: "(e.d.)", it: "(aut.)", ru: "(аг)" });
});
