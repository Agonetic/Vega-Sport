// The one table of a player's figures: what a subscriber and a free visitor see of it, its order, and its gaps.
import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./support/drive-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { buildCohorts } from "../dashboard/frontend/src/services/scouting.js";

const stat = (sum) => ({ sum, count: 5, minutes: 450 });
const keeper = (id, saves, goalsPrevented) => ({
  id,
  name: id,
  role: { group: "G" },
  minutes: 450,
  matches: 5,
  stats: {
    ...(saves == null ? {} : { saves: stat(saves) }),
    ...(goalsPrevented == null ? {} : { goalsPrevented: stat(goalsPrevented) }),
  },
  ratios: {},
  rows: [],
});
// Thirty goalkeepers: the more saves, the fewer goals prevented.
const peers = Array.from({ length: 30 }, (_, i) =>
  keeper("keeper" + i, 30 + i, 15 - i),
);
const cohorts = buildCohorts(peers);
const none = () => null;
const word = (key) => key;

async function table(t, profile, access = "open") {
  const load = tree({
    "hooks/useAccess.js": { useAccess: () => access },
    "hooks/FootballContext.jsx": { useFootball: () => ({ href: word }) },
    "hooks/usePreviousSeason.js": none,
    "i18n/I18nProvider.jsx": {
      useI18n: () => ({ t: word, td: word, lang: "en", locale: "en" }),
    },
    "i18n/glossary-client.js": { useGlossary: none },
    "components/SelectPill.jsx": { __esModule: true, default: none },
    "components/PlanGate.jsx": { __esModule: true, default: () => "offer" },
    "components/Hint.jsx": { Hint: none, Term: ({ children }) => children },
    "components/RankingDialog.jsx": {
      RankingTrigger: ({ target }) => "ranked:" + target.key,
    },
    "components/PlayerScoutCharts.jsx": {
      ToneLegend: none,
      PercentileBadge: none,
      PercentileBar: () => "bar",
      DistributionStrip: ({ metric }) => "strip:" + metric.key,
    },
  });
  const page = await openPage(t).mount(
    load("components/PlayerScoutOverview.jsx").PlayerScoutStats,
    { profile, cohorts, ready: true, mode: "per90" },
  );
  return {
    page,
    html: () => page.html(),
    ranked: () =>
      [...page.html().matchAll(/ranked:(\w+)/g)].map(([, key]) => key),
    sort: (value) =>
      page.fire((e) => e.props.label === "player.adv.sort", "onChange", value),
  };
}

test("a subscriber reads each figure's place among his peers, in its column and under the row on a phone", async (t) => {
  const { html, ranked } = await table(t, peers[20]);
  assert.deepEqual(ranked().toSorted(), ["goalsPrevented", "saves"]);
  for (const key of ranked()) {
    assert.equal(html().split("strip:" + key).length - 1, 2, key);
    assert.match(html(), new RegExp(`class="ps-spread"><td[^>]*>strip:${key}`));
  }
  assert.doesNotMatch(html(), /bar</);
});

test("a free visitor keeps the plain bars, without the distribution nor the order by percentile", async (t) => {
  const { page, html } = await table(t, peers[20], "locked");
  assert.doesNotMatch(html(), /strip:|ps-spread/);
  assert.match(html(), />bar</);
  assert.match(html(), /offer/);
  assert.ok(!page.has((e) => e.props.label === "player.adv.sort"));
});

test("by percentile, the best or the worst figure opens one table and the unranked ones close it", async (t) => {
  const { html, ranked, sort } = await table(t, peers[20]);
  await sort("desc");
  assert.deepEqual(ranked(), ["saves", "goalsPrevented"]);
  assert.equal(html().split("<table").length - 1, 1);
  assert.ok(
    html().indexOf("player.stats.unranked") >
      html().lastIndexOf("strip:goalsPrevented"),
  );
  await sort("asc");
  assert.deepEqual(ranked(), ["goalsPrevented", "saves"]);
  await sort("family");
  assert.ok(html().split("<table").length - 1 > 1);
});

test("a figure nobody measured has no rank, even when enough peers played", async (t) => {
  const { html, ranked } = await table(t, keeper("selected", 40, null));
  assert.deepEqual(ranked(), ["saves"]);
  assert.match(html(), /player.stats.unranked/);
  assert.doesNotMatch(html(), /NaN|undefined/);
});
