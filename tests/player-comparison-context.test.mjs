import assert from "node:assert/strict";
import test from "node:test";
import {
  performanceProfileFromCounts,
  percentile,
} from "../dashboard/shared/player-profile.js";
import {
  defaultI18nStub,
  React,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { openPage } from "./support/drive-component.mjs";

const empty = () => null;
const children = ({ children }) => children;
const draw = (View, props) =>
  renderToStaticMarkup(React.createElement(View, props));
const stubs = {
  "i18n/I18nProvider.jsx": defaultI18nStub,
  "components/UI.jsx": {
    Modal: children,
    Empty: children,
    Media: empty,
    Segments: empty,
  },
  "components/Hint.jsx": { Term: children },
  "components/CompetitionPicker.jsx": { CompetitionPicker: empty },
  "next/link": children,
};

test("a forward can be measured against the whole forward line or against the exact role", () => {
  const block = {
    name: "League",
    games: [],
    matches: 6,
    minutes: 540,
    metrics: [],
  };
  const Physical = tree({
    ...stubs,
    "services/resources.js": {
      useResource: () => ({ value: { competitions: [block] } }),
    },
    "components/PlayerContextCompare.jsx": { RestComparison: empty },
  })("components/PlayerPhysical.jsx").default;
  const render = (cohort) => {
    block.cohort = cohort;
    return draw(Physical, { id: "p_000001", season: "2025/2026", rows: [] });
  };
  const all = render({
    scope: "line",
    key: "A",
    label: "attaquants",
    players: 15,
  });
  assert.match(all, /attaquants.*?15 joueurs/i);
  assert.doesNotMatch(all, /joueurs du même poste/);
  assert.match(
    render({
      scope: "role",
      key: "centre_forward",
      label: "avant-centres",
      players: 35,
    }),
    /joueurs du même poste.*?35 joueurs/,
  );
  assert.match(
    render({ scope: "line", key: "D", label: "défenseurs", players: 20 }),
    /défenseurs.*?20 joueurs/i,
  );
});

test("when every sprint count ties, P50 does not claim that anyone was beaten", () => {
  const { PercentileBadge } = tree(stubs)("components/PlayerScoutCharts.jsx");
  const value = percentile(Array(31).fill(1), 1);
  assert.equal(value, 50);
  const html = draw(PercentileBadge, { value });
  assert.match(html, /title="[^"]*50[^"]*moitié[^"]*"/i);
  assert.doesNotMatch(html, /meilleur que/);
  assert.match(
    draw(PercentileBadge, { value, title: "Special" }),
    /title="Special"/,
  );
});

test("the match dialog describes the percentile of performances, with half credit for ties", () => {
  const row = {
    id: "appearance",
    name: "A",
    minutes: 90,
    positionId: 31,
    interceptions: 1,
  };
  const profile = performanceProfileFromCounts(row, {
    peers: 30,
    metrics: { interceptions: { known: 30, below: 0, equal: 30 } },
  });
  const f = {
    compactMode: true,
    comparison: [],
    href: () => "#",
    performanceSummary: { value: { data: { row, profile } } },
    performanceData: { appearances: [], matches: [], competitions: [] },
  };
  const Dialog = tree({
    ...stubs,
    "hooks/FootballContext.jsx": { useFootball: () => f },
    "hooks/useLiveMatch.js": empty,
    "services/live-client.js": { isLiveWindow: () => false },
    "services/match-live.js": { livePerformance: (row) => ({ row }) },
    "components/PlayerData.jsx": empty,
    "components/MessiGoats.jsx": empty,
    "components/Icon.jsx": empty,
  })("components/PlayerDetails.jsx").default;
  const html = draw(Dialog, {});
  assert.match(
    html,
    /title="[^"]*50[^"]*performances[^"]*défenseurs[^"]*moitié[^"]*"/i,
  );
  assert.doesNotMatch(html, /Au-dessus de 50/);
});

test("a missing tool pack leaves a named retry and usable player analysis tabs after recovery", async (t) => {
  let state = {},
    retries = 0,
    selected;
  const Analysis = tree({
    ...stubs,
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ season: "2025/2026", data: {} }),
    },
    "hooks/useAgeCurves.js": empty,
    "services/resources.js": { useResource: () => state },
    "services/club-scout.js": { useEuropeLevels: () => ({}) },
    "services/power-ranking.js": { useWholeRanking: () => ({}) },
    "components/ToolLink.jsx": {},
    "components/PlanGate.jsx": empty,
    "components/HomeCommon.jsx": {},
    "components/analysis-boards.jsx": {},
    "components/SelectPill.jsx": empty,
  })("components/PlayerAnalysis.jsx").default;
  const props = {
    view: "analysis",
    onView: (view) => (selected = view),
    power: null,
    profile: { rows: [] },
    shots: [],
  };
  const page = await openPage(t).mount(Analysis, props);
  state = { error: "503", retry: () => retries++ };
  await page.render(props);
  assert.doesNotMatch(page.html(), /data-view="(analysis|reliability)"/);
  assert.match(page.html(), /<button[^>]*>Réessayer<\/button>/);
  const nav = () => page.find((el) => Object.hasOwn(el.props, "nav")).props.nav;
  nav().props.onRetry();
  assert.equal(retries, 1);
  state = { value: { "truth.level": "Niveau", "truth.tab": "Fiabilité" } };
  await page.render(props);
  const buttons = nav().props.children;
  assert.deepEqual(
    buttons.map((b) => [b.type, b.props.type, b.props.children]),
    [
      ["button", "button", "Niveau"],
      ["button", "button", "Fiabilité"],
    ],
  );
  assert.equal(buttons[0].props["aria-current"], "true");
  buttons[1].props.onClick();
  assert.equal(selected, "reliability");
});
