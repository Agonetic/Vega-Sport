// The home's largest image on a phone: the two crests of the match of the week. The home's content comes hidden in its
// HTML until the last of it has arrived, and an image asked for lazily waits for that: the crests came last. Asked for
// first (`priority`), they are there when the content shows.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, defaultI18nContext, renderToStaticMarkup, src } from "./support/render-component.mjs";

const insights = await src("services/home-insights.js");
const Child = ({ children }) => children ?? null;
const asked = [];
const Media = ({ className, name, priority = false }) => (asked.push([className || "", name, priority]), null);
const { MatchOfTheWeek } = await compile("components/HomeMatchday.jsx", {
  "next/link": { __esModule: true, default: ({ prefetch, ...props }) => React.createElement("a", props) },
  "./Icon.jsx": { __esModule: true, default: () => null },
  "./PhoneFold.jsx": { PhoneFoldToggle: () => null },
  "./LiveFirst.jsx": {},
  "./UI.jsx": { Media, Segments: () => null },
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
  "../services/home-insights.js": { ...insights, homeShotReview: () => ({ rows: [], timeline: { events: [], total: {}, goals: [] } }) },
  "./HomeCommon.jsx": { shotMinute: String, clubLabel: String, Kicker: Child, lastName: String, matchHref: () => "/match", ordinal: String, shortDay: String },
  "../i18n/I18nProvider.jsx": { useI18n: () => defaultI18nContext },
});

test("the two crests of the match of the week are asked for first, and nothing else of its card", () => {
  const match = { id: "m", date: "2026-12-05", league: "L", home: { id: "a", name: "A", score: 1 }, away: { id: "b", name: "B", score: 0 } };
  renderToStaticMarkup(React.createElement(MatchOfTheWeek, { match, ranks: new Map() }));
  assert.deepEqual(asked.filter(([, , first]) => first), [["crest home-crest-lg", "A", true], ["crest home-crest-lg", "B", true]]);
  assert.ok(asked.length > 2, "the card draws other images");
});
