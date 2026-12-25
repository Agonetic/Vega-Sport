// The nations a nation is set beside in its « Analyse » tab (hooks/useNationRivals.js), read in one request.
// Failure modes, written before the code:
//  N1. The tab sent some 98 requests. It sends one, /api/nations/lines, beside the list of nations the site has.
//  N2. The twelve strongest nations compare the same ones: their pages ask one address, whatever the nation. A nation
//      that is not one of them comes as a thirteenth, never in place of one.
//  N3. The read fails: before, a nation that failed was left out and the rest was drawn; now everything fails
//      together. The tab says so with « Réessayer », and keeps what needs no other nation: the duel and the matches.
//  N4. The list of nations fails: the tab says it too, and its button reads the list again. It stayed a skeleton.
//  N5. A nation the answer does not hold has nobody and no history. It is still there.
//  N6. Every player of a squad counts, and a mean is that of scores rounded to one decimal, as his page gives them.
import assert from "node:assert/strict";
import test from "node:test";
import * as inplay from "../dashboard/shared/inplay.js";
import * as models from "../dashboard/frontend/src/services/analysis-models.js";
import * as levels from "../dashboard/frontend/src/services/level-analysis.js";
import * as nationServices from "../dashboard/frontend/src/services/nations.js";
import { compile, React, renderToStaticMarkup } from "./support/render-component.mjs";

const e = React.createElement, season = "2026/2027";
const id = (n) => `t_nat${String(n).padStart(3, "0")}`;
// Fifteen nations, the strongest first; the sixteenth has no Elo.
const list = Array.from({ length: 16 }, (_, i) => ({ id: id(i * 7 % 16), name: `Nation ${i}`, imageUrl: null, elo: i === 15 ? null : 2100 - i * 20, ranking: { rank: i + 1 } }));
const [first, , third] = list, outside = list[13];

/** The hook on the page of `nation`: what it gives, and the read it asked for. */
async function rivals(nation, { nations = { value: { nations: list }, loading: false }, lines = { loading: true } } = {}) {
  const asked = [];
  const services = await compile("services/nations.js", {
    "./national-flags.js": { nationalTeamLabel: () => null },
    "./resources.js": {
      json: async (url) => (asked.push(url), { data: { nations: [] } }),
      useResource: (key, loader, enabled) => (enabled && loader(), key.startsWith("nations:") ? nations : enabled ? lines : { loading: true }),
    },
  });
  const { default: useNationRivals } = await compile("hooks/useNationRivals.js", {
    react: { useMemo: (make) => make() }, "../services/level-analysis.js": levels, "../services/nations.js": services,
  });
  return { given: useNationRivals({ id: nation.id, season }), asked: asked.filter((url) => !url.startsWith("/api/nations?")) };
}
const names = (url) => new URL(url, "https://site.test").searchParams.get("nations").split(",");

test("N1, N2: one request, the same for two of the strongest nations, thirteen names for another", async () => {
  const [a, b, other] = await Promise.all([first, third, outside].map((nation) => rivals(nation)));
  assert.equal(a.asked.length, 1);
  assert.deepEqual(a.asked, b.asked);
  const twelve = list.slice(0, 12).map((n) => n.id).sort();
  assert.deepEqual(names(a.asked[0]), twelve);
  assert.deepEqual(names(other.asked[0]), [...twelve, outside.id].sort());
  assert.deepEqual([a.given.nations, a.given.loading], [null, true]);
});

test("N5, N6: the answer, nation by nation", async () => {
  const player = (n, positionKey, score) => ({ id: `p_${n}`, name: `P${n}`, imageUrl: null, score, positionKey });
  const squad = [player(1, "centre_back", 59.6), player(2, "full_back", 57.7), player(3, "centre_back", 56.1), player(4, "full_back", 54.4), player(5, "centre_back", 55.7)];
  const value = [{ id: first.id, elo: [{ date: "2025-10-10", elo: 2101.5 }, { date: "2021-09-01", elo: 1990 }], players: squad }];
  const { given } = await rivals(first, { lines: { value, loading: false } });
  assert.deepEqual(given.nations.map((n) => n.id), list.slice(0, 12).map((n) => n.id), "by Elo");
  assert.deepEqual([given.nations[0].rank, given.nations[0].history.map((p) => p.elo)], [1, [1990, 2101.5]]);
  assert.deepEqual([given.nations[1].history, given.nations[1].players], [[], []]);
  assert.ok(Math.abs(levels.nationLines(given.nations[0].players)[1].score - 57.275) < 1e-9);
  assert.equal(given.error, undefined);
});

/** The tab as the page draws it: which blocks, and the message with its button. */
async function tab(nation, reads) {
  const { given } = await rivals(nation, reads), pressed = [];
  const { default: NationAnalysis } = await compile("components/NationAnalysis.jsx", {
    "next/link": ({ href, children }) => e("a", { href }, children),
    "../../../shared/inplay.js": inplay,
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: (url) => url }) },
    "../hooks/useForecastModel.js": () => ({ model: null, loading: true }),
    "../hooks/useNationRivals.js": () => given,
    "../services/analysis-models.js": models, "../services/level-analysis.js": levels, "../services/nations.js": nationServices,
    "./SelectPill.jsx": () => null,
    "./UI.jsx": {
      Missing: ({ read }) => (read.error ? (pressed.push(read.retry), e("p", { role: "alert" })) : read.value === undefined ? null : e("i", { "data-none": "" })),
      Segments: () => null, Skeleton: ({ lines }) => e("i", { "data-skeleton": lines }),
    },
    "./analysis-kit.jsx": {
      Analysis: ({ children }) => e("div", null, children), Block: ({ id: name, children }) => e("section", { id: name }, children), Chart: () => null,
      Face: () => null, Findings: () => null, fmt: String, Legend: () => null, percent: String, scale: () => () => 0, Scores: () => null, signed: String, Three: () => null, ticks: () => [],
    },
  });
  const game = (date, homeScore) => ({ date, home: { id: nation.id, name: "A" }, away: { id: "t_x", name: "B" }, homeScore, awayScore: 1, competition: "Friendly" });
  const days = ["2025-09-05", "2025-10-10", "2025-11-14", "2026-03-20"];
  const page = { id: nation.id, name: "A", season, elo: days.map((date, i) => ({ date, elo: 1900 + i * i })) };
  const html = renderToStaticMarkup(e(NationAnalysis, { nation: page, matches: days.map((date, i) => game(date, i)), nameOf: String }));
  return { html, blocks: [...html.matchAll(/<section id="([\w-]+)"/g)].map((m) => m[1]), pressed };
}

test("N3: a read that fails says so with its button, beside the duel and the matches", async () => {
  const retry = () => {};
  const { html, blocks, pressed } = await tab(first, { lines: { error: "Données indisponibles (HTTP 503)", loading: false, retry } });
  assert.equal(html.match(/role="alert"/g).length, 1);
  assert.deepEqual(pressed, [retry]);
  assert.deepEqual(blocks, ["nation-duel", "nation-moves"]);
});

test("N4: a list of nations that fails says so too; one without the nation has nothing to say", async () => {
  const retry = () => {};
  const failed = await tab(first, { nations: { error: "HTTP 503", loading: false, retry } });
  assert.deepEqual([failed.html, failed.pressed], ['<p role="alert"></p>', [retry]]);
  assert.match((await tab(first, { nations: { loading: true } })).html, /data-skeleton/);
  assert.equal((await tab(first, { nations: { value: { nations: [] }, loading: false } })).html, '<i data-none=""></i>');
});
