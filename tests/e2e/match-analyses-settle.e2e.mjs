// node tests/e2e/match-analyses-settle.e2e.mjs [origin] [screenshots directory]
// A match's Analyses tab always ends its loading: it shows what the match has, or says it has none.
//  1. a finished match without shots or events (a Conference League preliminary round);
//  2. the same, opened on a topic it does not have, and on « Revivre le match »;
//  3. a finished league match whose shots were never published;
//  4. a complete match, which keeps every topic;
//  5. the complete match when its reads fail: refused by the server, then cut by the network.
import assert from "node:assert/strict";
import { onScreens } from "./support/analysis-page.mjs";

const [
  ,
  ,
  root = "http://127.0.0.1:3000",
  out = "dashboard/outputs/analyses-settle",
] = process.argv;
const EMPTY = { id: "m_v0762063", competition: "l_2WZ2tt" },
  NO_SHOTS = { id: "m_4JAV1U" },
  FULL = { id: "m_2ATpSk", competition: "l_0bfbkO" };
const NONE = "Aucune analyse disponible pour ce match.";

await onScreens(root, out, async ({ page, $, open, name }) => {
  const main = page.locator("main");
  const visit = async (match, hash = "", extra = {}) => {
    await page.goto("about:blank");
    await open(`/matchs${hash}`, {
      season: "2026/2027",
      focus: "all",
      ...match,
      view: "analyses",
      ...extra,
    });
  };
  // Settled: the panel no longer waits, and what it shows is one of the two answers.
  const settled = async (state) => {
    const waiting = main.getByText("Chargement des analyses…");
    const answer = main.getByText(NONE).or($(".ma-analyses")).first();
    await answer.waitFor({ timeout: 45000 });
    // A view's code may still be on its way.
    await waiting.first().waitFor({ state: "detached", timeout: 15000 });
    const wide = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    assert.ok(wide <= 0, `${name} ${state}: the page scrolls sideways`);
    await page.screenshot({
      path: `${out}/${name}-${state}.png`,
      animations: "disabled",
    });
    return $(".ma-topics [data-topic]").evaluateAll((all) =>
      all.map((b) => b.dataset.topic),
    );
  };

  await visit(EMPTY);
  assert.deepEqual(await settled("empty"), []);
  await main.getByText(NONE).waitFor();
  await visit(EMPTY, "#threat");
  await settled("empty-topic");
  await visit(EMPTY, "", { rewind: "1" });
  await main
    .getByText("Aucune action", { exact: false })
    .or(main.locator(".vx-replay > p"))
    .first()
    .waitFor({ timeout: 45000 });
  assert.equal(
    await main.getByText("Chargement des analyses…").count(),
    0,
    `${name} rewind: still loading`,
  );

  await visit(NO_SHOTS);
  await settled("no-shots");

  await visit(FULL);
  const topics = await settled("full");
  for (const topic of [
    "chances",
    "passes",
    "threat",
    "impact",
    "zones",
    "pressing",
    "sequences",
    "momentum",
    "models",
  ])
    assert.ok(topics.includes(topic), `${name}: ${topic} is gone (${topics})`);

  for (const [state, answer] of [
    [
      "refused",
      (route) =>
        route.fulfill({
          status: 404,
          contentType: "application/json",
          body: '{"ok":false}',
        }),
    ],
    ["cut", (route) => route.abort("connectionreset")],
  ]) {
    const reads = /\/api\/matches\/m_2ATpSk\/(shots|advanced|heatmaps|stats)/;
    await page.route(reads, answer);
    await visit(FULL);
    await settled(state);
    await page.unroute(reads);
  }
});
