// The nations' ranking drew its 222 teams and hid 200 of them: every opening, sort and tap paid for rows nobody
// saw. Only the current page is drawn now. The served HTML keeps its link to every nation (engines that read it
// without running scripts), in a noscript: a browser holds it as text, with no element in it.
import test from "node:test";
import assert from "node:assert/strict";
import {
  compile,
  React,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";

const Nothing = () => null;
const component = { __esModule: true, default: Nothing };
const link = {
  __esModule: true,
  default: ({ prefetch, children, ...props }) =>
    React.createElement("a", props, children),
};
const context = {
  useFootballData: () => ({
    season: "2026/2027",
    href: (path, params) => `${path}?${new URLSearchParams(params)}`,
  }),
};
const TOTAL = 40;
const nations = Array.from({ length: TOTAL }, (_, i) => ({
  id: `t_${String(i + 1).padStart(6, "0")}`,
  name: `Team ${i + 1}`,
  elo: 2000 - i,
  ranking: {
    rank: i + 1,
    elo: 2000 - i,
    eloChange: 0,
    matches: 3,
    wins: 1,
    draws: 1,
    losses: 1,
    results: 1.5,
    expected: 1.5,
  },
}));
const format = await src("services/format.js");
const board = await compile("components/RatingBoard.jsx", {
  "next/link": link,
  "../services/format.js": format,
  "./UI.jsx": { Media: Nothing },
  "./Icon.jsx": component,
});
const { NationIndex } = await compile("components/NationPages.jsx", {
  "next/link": link,
  "../hooks/FootballContext.jsx": context,
  "../hooks/ResearchContext.jsx": { useResearch: () => null },
  "../hooks/useTabParam.js": {},
  "../services/format.js": format,
  "../services/fixtures.js": {},
  "../services/preference-effects.js": { nationsOpeningScope: () => "ranked" },
  "../services/nations.js": {
    nationName: String,
    useNation: () => ({}),
    useNations: () => ({ value: { nations, ranked: TOTAL } }),
  },
  "../services/team-absences.js": {},
  "../services/cup-catalog.js": {},
  "../services/tournament-runs.js": {},
  "../services/nation-carousel.js": {},
  "../services/international-scorers.js": {},
  "../services/trophy-art.js": {},
  "../i18n/details-registry.js": {},
  "./RatingBoard.jsx": board,
  "./IfOld.jsx": component,
  "./UI.jsx": { Empty: Nothing },
  "./ResearchUI.jsx": { BookmarkButton: Nothing },
  "./ClubScoutUI.jsx": {},
  "./PlayerScoutCharts.jsx": {},
  "./Absences.jsx": {},
  "./Hint.jsx": { Term: Nothing },
  "./CompetitionPicker.jsx": {},
  "./BackLink.jsx": component,
  "./NationSkeleton.jsx": component,
  "./RankingSkeleton.jsx": component,
  "./TeamHero.jsx": component,
  "./TopBarDetailActions.jsx": component,
  "./SeasonSelect.jsx": component,
  "./FillChart.jsx": component,
  "./NationalFlag.jsx": component,
});

const render = (query = "") => {
  const html = renderToStaticMarkup(
    React.createElement(NationIndex, { query, onQueryChange: Nothing }),
  );
  const [, table] = html.match(
    /<table class="rb-table nations-list">(.*?)<\/table>/s,
  );
  const linked = (part) =>
    [...part.matchAll(/href="\/nations\/\?id=(t_\d{6})"/g)].map(([, id]) => id);
  const [, rest] = html.match(/<noscript>(.*?)<\/noscript>/s) || [];
  return {
    rows: table.match(/<tr data-selected/g).length,
    hidden: / hidden=/.test(table),
    range: html.match(/aria-live="polite">(.*?)<\/span>/s)[1],
    drawn: linked(table),
    rest: rest == null ? null : linked(rest),
  };
};

test("the ranking draws the rows of its current page, and no hidden one", () => {
  const { rows, hidden, range } = render();
  assert.equal(rows, 12);
  assert.equal(hidden, false);
  assert.equal(range, `1–12 / ${TOTAL}`);
  assert.equal(render("Team 40").rows, 1);
});

test("the served HTML links every nation once, the other pages' in a noscript", () => {
  const { drawn, rest } = render();
  assert.deepEqual(
    [...drawn, ...rest],
    nations.map(({ id }) => id),
  );
  assert.equal(drawn.length, 12);
});

test("a browser never makes the links of the other pages", () => {
  globalThis.window = {};
  try {
    assert.deepEqual(render().rest, []);
  } finally {
    delete globalThis.window;
  }
});
