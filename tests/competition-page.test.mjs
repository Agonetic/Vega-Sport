// What a competition's page writes, and where its buttons lead.
import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultI18nContext,
  defaultI18nStub,
  React,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as formatters from "../dashboard/frontend/src/i18n/formatters.js";

const h = React.createElement;
const stubs = {
  "next/link": {
    __esModule: true,
    default: ({ children }) => h("a", null, children),
  },
  "i18n/I18nProvider.jsx": defaultI18nStub,
  "hooks/FootballContext.jsx": {
    useFootballData: () => ({ href: (path) => path }),
    useFootballFilters: () => ({}),
  },
};

test("the hours of the next matches are the visitor's, and nothing says they are those of Paris", (t) => {
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-20T12:00:00Z"),
  });
  const { default: Highlights } = tree({
    ...stubs,
    "i18n/formatters.js": {
      ...formatters,
      useVisitorTimeZone: () => "America/New_York",
    },
  })("components/CompetitionHighlights.jsx");
  const text = renderToStaticMarkup(
    h(Highlights, {
      competition: { id: "l_3FJFUl" },
      season: "2026/2027",
      matches: [
        {
          id: "m_aaaaaa",
          status: "not_started",
          date: "2026-12-20",
          time_utc: "2026-12-20T20:00:00Z",
          home_team: { id: "t_a", name: "Lens" },
          away_team: { id: "t_b", name: "Lille" },
        },
      ],
    }),
  ).replace(/<[^>]+>/g, " ");
  assert.match(text, /15:00/);
  assert.doesNotMatch(text, /Paris/);
});
