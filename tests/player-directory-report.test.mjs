// docs/FAILURE_MODES_SITE_SPEED.md, SL-4: the first player's report reads the players of the same position only once it
// is near the screen, and shows its place until then, never "sample too small".
import test from "node:test";
import assert from "node:assert/strict";
import {
  compile,
  React,
  renderToStaticMarkup,
  src,
} from "./support/render-component.mjs";

const Nothing = () => null;
const reads = [];
let near = false,
  answer = { loading: false };
const { default: PlayerDirectory } = await compile(
  "components/PlayerDirectory.jsx",
  {
    "next/link": {
      __esModule: true,
      default: ({ children }) => React.createElement("a", null, children),
    },
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "../hooks/FootballContext.jsx": {
      useFootball: () => ({
        compactMode: true,
        season: "2026/2027",
        manifest: { publicationVersion: "7" },
        allCompetitions: [],
        data: { teams: [] },
        href: (path) => path,
      }),
    },
    // As the real one, a read not asked for is waiting (resources.js).
    "../hooks/useCompactRead.js": {
      __esModule: true,
      default: (kind, params, options) => {
        reads.push({ kind, enabled: options.enabled });
        return options.enabled ? answer : { loading: true };
      },
    },
    "../hooks/ResearchContext.jsx": {
      useResearch: () => ({
        ready: true,
        isComparing: () => false,
        data: { comparison: [], settings: { columns: [] } },
      }),
    },
    "../hooks/useFantasySquads.js": {
      __esModule: true,
      default: () => ({ hasFantasyPlayers: false, badgesForPlayer: () => [] }),
    },
    "../hooks/useVisibleIntent.js": {
      __esModule: true,
      default: (key, enabled) => [() => {}, Boolean(enabled && near)],
    },
    "./FantasyBadge.jsx": { FantasyBadges: Nothing },
    "./PageFeedback.jsx": { __esModule: true, default: Nothing },
    "../services/research-storage.js": {
      DEFAULT_COLUMNS: [],
      playerSelection: () => ({}),
      comparisonKey: () => "",
    },
    "../services/scouting.js": { SCOUT_METRICS: {}, profileValue: () => null },
    "../services/directory-report.js": await src(
      "services/directory-report.js",
    ),
    "../services/format.js": await src("services/format.js"),
    "../services/season-player.js": { aggregateSeasonPlayers: () => [] },
    "./UI.jsx": {
      Empty: Nothing,
      Media: Nothing,
      Pager: Nothing,
      Segments: Nothing,
      Skeleton: () => React.createElement("i", { className: "waiting" }),
    },
    "./HomeCommon.jsx": { clubLabel: String },
    "./ToolLink.jsx": { ToolLink: Nothing },
    "./Icon.jsx": { __esModule: true, default: Nothing },
    "./SelectPill.jsx": { __esModule: true, default: Nothing },
    "../services/player-form.js": { FORM_FILTERS: [], formFilter: () => "all" },
    "lucide-react": { Ellipsis: Nothing },
    "./SettingsPicker.jsx": { __esModule: true, default: Nothing },
    "../services/compact-reads.js": {
      compactGeneration: () => "7",
      playerReadParams: (f, params) => params,
      cohortGroupParams: () => ({}),
    },
    "../services/player-leaderboard.js": {
      MINUTE_THRESHOLDS: [],
      PLAYER_RANKINGS: {},
    },
    "./ResearchUI.jsx": {
      BookmarkButton: Nothing,
      MetricInfo: Nothing,
      MetricPicker: Nothing,
      SavedViews: Nothing,
    },
    "../services/resources.js": { useResource: () => ({ loading: false }) },
  },
);
const profile = {
  id: "p_aaaaaa",
  name: "Ada",
  leagueIds: ["l_1"],
  teamIds: ["t_1"],
  role: { group: "forward" },
  stats: {},
};
const render = () => {
  reads.length = 0;
  const rows = [{ playerId: profile.id, name: "Ada", profile }];
  const html = renderToStaticMarkup(
    React.createElement(PlayerDirectory, {
      rows,
      summaryRows: [],
      sort: { key: "goals" },
      mode: "total",
    }),
  );
  return { html, asked: reads.some((read) => read.enabled) };
};

test("far from the screen, the report keeps its place and reads nothing", () => {
  near = false;
  const { html, asked } = render();
  assert.equal(asked, false);
  assert.match(html, /class="waiting"/);
  assert.doesNotMatch(html, /pd-empty/);
});

test("near the screen, the report reads its players, then shows them", () => {
  near = true;
  answer = { loading: true };
  const waiting = render();
  assert.equal(waiting.asked, true);
  assert.match(waiting.html, /class="waiting"/);
  answer = { loading: false, value: { data: { players: [] } } };
  assert.doesNotMatch(render().html, /class="waiting"/);
});
