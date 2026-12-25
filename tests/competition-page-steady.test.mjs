// docs/FAILURE_MODES_SITE_SPEED.md, RD-2: a competition's page keeps its place while its reads arrive.
import test from "node:test";
import assert from "node:assert/strict";
import {
  compile,
  React,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";
import { StaticRenderContext } from "../dashboard/frontend/src/hooks/useStaticRender.js";

const Nothing = () => null;
const h = React.createElement;

const { default: SeasonBoard } = await compile("components/SeasonBoard.jsx", {
  "../services/season-board.js": await src("services/season-board.js"),
  "../hooks/useLeagueStats.js": {
    __esModule: true,
    default: () => ({ teams: [] }),
  },
  "./UI.jsx": { Segments: Nothing },
  "./HomeCommon.jsx": { clubLabel: String },
  "./CompetitionStandings.jsx": { zoneLabel: String },
  "./SelectPill.jsx": { __esModule: true, default: Nothing },
  "./SeasonPanel.jsx": { __esModule: true, default: Nothing },
  "./SeasonScatter.jsx": {
    __esModule: true,
    default: Nothing,
    ScatterAxes: Nothing,
  },
  "./SeasonTip.jsx": { __esModule: true, default: ({ children }) => children },
  "../../../shared/competition-scope.js":
    await import("../dashboard/shared/competition-scope.js"),
  "./ToolLink.jsx": { ToolLink: Nothing },
  "./season-board-styles.js": { boardStyles: "" },
  "./season-board-format.jsx": {
    Crest: Nothing,
    FixtureChip: () => h("i", { className: "chip" }),
    fmt: (value) => (value == null ? "–" : String(value)),
    percent: String,
    signed: String,
    tone: () => "",
    useMatchText: () => ({ venue: String, day: String }),
  },
});
const clubs = ["a", "b", "c"].map((x, i) => ({
  id: `t_${x}`,
  name: x.toUpperCase(),
  rank: i + 1,
  points: 6 - 3 * i,
  played: 2,
  wins: 2 - i,
  draws: 0,
  losses: i,
  goalsFor: 3,
  goalsAgainst: i,
  difference: 3 - i,
}));
const team = ({ id, name }) => ({ id, name });
const coming = [
  {
    id: "m_1",
    status: "not_started",
    date: "2026-12-01",
    time_utc: "2026-12-01T20:00:00Z",
    home_team: team(clubs[0]),
    away_team: team(clubs[1]),
  },
  {
    id: "m_2",
    status: "not_started",
    date: "2026-12-02",
    time_utc: "2026-12-02T20:00:00Z",
    home_team: team(clubs[2]),
    away_team: team(clubs[0]),
  },
];
const board = (props) => {
  const html = renderToStaticMarkup(
    h(SeasonBoard, {
      rows: clubs,
      matches: [],
      competition: { id: "l_3FJFUl" },
      season: "2026/2027",
      ...props,
    }),
  );
  return {
    html,
    columns: [...html.matchAll(/<th scope="col" class="([^"]+)"/g)].map(
      ([, name]) => name.replace("sb-num ", ""),
    ),
  };
};
const NEXT = ["sb-next", "sb-nextx"],
  FINAL = ["sb-finish", "sb-proj"];

test("the columns of a read still running keep their place, empty", () => {
  const settled = board({});
  const waiting = board({ awaiting: { next: true, final: true } });
  assert.deepEqual(waiting.columns, [...settled.columns, ...NEXT, ...FINAL]);
  // Nothing is said before it is known: no dash of a value that does not exist.
  const cells = [
    ...waiting.html.matchAll(
      /<td class="([^"]*sb-(?:nextx|finish|proj)[^"]*)">(.*?)<\/td>/g,
    ),
  ];
  assert.equal(cells.length, 9);
  for (const [, , inside] of cells)
    assert.equal(inside.replace(/<[^>]+>/g, ""), "");
  // The next matches arrive: the same columns, filled.
  const arrived = board({
    matches: coming,
    awaiting: { next: false, final: true },
  });
  assert.deepEqual(arrived.columns, waiting.columns);
  assert.match(arrived.html, /class="chip"/);
  assert.deepEqual(board({ awaiting: { next: true, final: false } }).columns, [
    ...settled.columns,
    ...NEXT,
  ]);
});

test("a season whose matches are all played awaits nothing", () => {
  const over = clubs.map((club) => ({ ...club, played: 4 }));
  assert.deepEqual(
    board({ rows: over, awaiting: { next: true, final: true } }).columns,
    board({ rows: over }).columns,
  );
});

test("a competition's or a nation's own page is drawn without the bar of the lists, on the server too", async () => {
  const { usePhoneTab } = await compile("hooks/usePhoneTab.js", {
    "next/navigation": {
      usePathname: () => "/competitions",
      useSearchParams: () => new URLSearchParams(),
    },
    "../services/route-data.js": await src("services/route-data.js"),
    "../services/back-navigation.js": { pageIdentity: String },
    "../services/tab-memory.js": await src("services/tab-memory.js"),
    "../components/navigation.js": { currentSection: () => "competitions" },
    "./useEntityRoute.js": { useEntityRoute: () => false },
  });
  const Bar = () => String(usePhoneTab().root);
  const at = (query) =>
    renderToStaticMarkup(
      h(
        StaticRenderContext.Provider,
        {
          value: { renderedAt: 1, query: query && new URLSearchParams(query) },
        },
        h(Bar),
      ),
    );
  assert.equal(at("id=l_3FJFUl"), "false");
  assert.equal(at(null), "true");
  assert.equal(renderToStaticMarkup(h(Bar)), "true");
});
