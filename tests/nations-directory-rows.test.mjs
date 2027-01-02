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

import { mount } from "./support/render-tree.mjs";

const Nothing = () => null;
const component = { __esModule: true, default: Nothing };
const link = {
  __esModule: true,
  default: ({ prefetch, children, ...props }) =>
    React.createElement("a", props, children),
};
const entry = await compile("hooks/useEntryState.js", {
  "./useStaticRender.js": { useHydrated: () => true },
});
let capture = null, season = "2026/2027";
const context = {
  useFootballData: () => ({
    season,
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
  "../hooks/useEntryState.js": entry,
  "next/link": link,
  "../services/format.js": format,
  "../services/dialog-opener.js": {},
  "./UI.jsx": { Media: Nothing },
  "./Icon.jsx": component,
});
const { NationIndex } = await compile("components/NationPages.jsx", {
  react: {
    ...React,
    createElement(type, props, ...children) {
      if (capture && type === "button" && props?.key === "all" && props["aria-pressed"] !== undefined) capture.all = props;
      return React.createElement(type, props, ...children);
    },
  },
  "next/link": link,
  "../hooks/FootballContext.jsx": context,
  "../hooks/ResearchContext.jsx": { useResearch: () => null },
  "../hooks/useTabParam.js": {},
  "../hooks/useMediaQuery.js": (await src("hooks/useMediaQuery.js")).default,
  "../services/format.js": format,
  ...Object.fromEntries([
    "fixtures", "reports", "team-absences", "cup-catalog",
    "tournament-runs", "nation-carousel", "international-scorers", "trophy-art",
  ].map((name) => [`../services/${name}.js`, {}])),
  "../services/preference-effects.js": { nationsOpeningScope: () => "ranked" },
  "../services/nations.js": {
    nationName: String, displayNationName: String,
    useNation: () => ({}),
    useNations: () => ({ value: { nations, ranked: TOTAL } }),
  },
  "../i18n/details-registry.js": {},
  "../hooks/useEntryState.js": entry,
  "./RatingBoard.jsx": {
    ...board,
    Panel: (props) => {
      if (!capture) return React.createElement(board.Panel, props);
      const table = props.children?.[0];
      if (table?.type === "table") {
        const [head] = table.props.children;
        capture.headers = head.props.children.props.children.flat().filter((item) => item?.props?.["aria-sort"]);
        capture.board = props.children.at(-1).props;
      }
      return null;
    },
  },
  ...Object.fromEntries([
    "IfOld", "BackLink", "NationSkeleton", "RankingSkeleton",
    "TeamHero", "TopBarDetailActions", "SeasonSelect", "FillChart", "NationalFlag",
  ].map((name) => [`./${name}.jsx`, component])),
  "./UI.jsx": { Empty: Nothing },
  "./ResearchUI.jsx": { BookmarkButton: Nothing },
  ...Object.fromEntries([
    "ClubScoutUI", "PlayerScoutCharts", "Absences", "CompetitionPicker",
  ].map((name) => [`./${name}.jsx`, {}])),
  "./Hint.jsx": { Term: Nothing },
});

const render = (query = "") => {
  const html = renderToStaticMarkup(
    React.createElement(NationIndex, { query }),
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

for (const [label, column] of [["reversed Elo", -1], ["Elo change", -2], ["default", null]]) {
  test("Back restores page three and its " + label + " order, a new search or season starts fresh", async (t) => {
    const page = await mount(t);
    const previous = globalThis.History, initial = season;
    class History {
      state = { router: "other state" };
      replaceState(next) { this.state = structuredClone(next); }
    }
    const list = (query = "") => React.createElement(NationIndex, { query });
    const read = () => ({
      order: capture.headers.map((cell) => cell.props["aria-sort"]),
      page: capture.board.page,
      ranks: capture.board.visible.map((row) => row.ranking.rank),
    });
    capture = {};
    window.history = new History();
    globalThis.History = History;
    try {
      await page.render(list());
      if (column) await page.act(() => capture.headers.at(column).props.children.props.onClick());
      await page.act(() => capture.board.turn(2));
      const before = read();
      assert.equal(before.page, 2);
      if (column === -1) assert.deepEqual(before.ranks, Array.from({length: 12}, (_, i) => 16 - i));
      const entry = window.history.state;
      await page.render(null); // The profile replaces the list and owns a new history entry.
      window.history.state = {};
      await page.render(list());
      assert.equal(read().page, 0);
      assert.equal(read().order.at(-1), "descending");
      await page.render(null);
      window.history.state = entry;
      await page.render(list());
      assert.deepEqual(read(), before);
      assert.equal(window.history.state.router, "other state");
      await page.render(list("Team"));
      assert.equal(read().page, 0);
      season = "2027/2028";
      await page.render(list());
      assert.equal(read().page, 0);
      assert.equal(read().order.at(-1), "descending");
    } finally {
      if (previous === undefined) delete globalThis.History;
      else globalThis.History = previous;
      capture = null;
      season = initial;
    }
  });
}

test("Back restores the nations directory after changing the scope and search", async (t) => {
  const page = await mount(t), previous = globalThis.History;
  class History {
    state = {};
    replaceState(next) { this.state = structuredClone(next); }
  }
  window.history = new History();
  globalThis.History = History;
  capture = {};
  const {default: NationsPage} = await compile("views/NationsPage.jsx", {
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "../hooks/FootballContext.jsx": context, "../hooks/useEntryState.js": entry,
    "../hooks/useItemTop.js": { useItemTop: Nothing }, "../hooks/useStaticRender.js": { useStaticQuery: (params) => params },
    "../components/Layout.jsx": { __esModule: true, default: ({children}) => children },
    "../components/Icon.jsx": component, "../components/SeasonSelect.jsx": component,
    "../components/NationSkeleton.jsx": component, "../components/RankingSkeleton.jsx": component,
    "../components/NationPages.jsx": { NationIndex(props) { capture.input = props; return React.createElement(NationIndex, props); } },
  });
  const render = () => page.render(React.createElement(NationsPage));
  const search = (value) => capture.input.actions.props.children[0].props.children[1].props.onChange({ target: { value } });
  const read = () => ({ query: capture.input.query, all: capture.all["aria-pressed"], page: capture.board.page });
  try {
    await render();
    await page.act(() => capture.all.onClick());
    await page.act(() => search("Team"));
    await page.act(() => capture.board.turn(2));
    assert.deepEqual(read(), { query: "Team", all: true, page: 2 });
    await page.render(null);
    await render();
    assert.deepEqual(read(), { query: "Team", all: true, page: 2 });
    await page.act(() => search("Team 1"));
    assert.equal(read().page, 0);
  } finally {
    capture = null;
    if (previous === undefined) delete globalThis.History;
    else globalThis.History = previous;
  }
});
