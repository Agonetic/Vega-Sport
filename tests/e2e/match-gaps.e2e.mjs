// node tests/e2e/match-gaps.e2e.mjs [origin] [screenshots directory]
// A match whose provider left something out still says what is known, and never shows a figure nobody measured.
//  1. Dila Gori–Apollon Limassol: no shot, no position. Its goals (one own goal), cards and substitutions make the
//     Résumé; both elevens stand in their formations; no xG of 0.00 anywhere;
//  2. a European qualifier with shots but without positions: the usual Résumé, the elevens in formation;
//  3. a finished match with nothing collected: said once per tab, without an error or a link to an empty tab;
//  4. a complete match: the provider's places and the usual Résumé are untouched.
import assert from "node:assert/strict";
import { onScreens } from "./support/analysis-page.mjs";

const [
  ,
  ,
  root = "http://127.0.0.1:3000",
  out = "dashboard/outputs/match-gaps",
] = process.argv;
const BARE = { id: "m_v0762063", competition: "l_2WZ2tt" },
  NO_PLACES = { id: "m_v0800064", competition: "l_38d9HA" },
  NOTHING = { id: "m_12vFtf" },
  FULL = { id: "m_2ATpSk", competition: "l_0bfbkO" };

await onScreens(root, out, async ({ page, $, open, name }) => {
  const main = page.locator("main");
  const visit = async (match, view) => {
    await page.goto("about:blank");
    await open("/matchs", {
      season: "2026/2027",
      focus: "all",
      ...match,
      ...(view && { view }),
    });
  };
  const seen = async (state) => {
    const wide = await page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
    assert.ok(wide <= 0, `${name} ${state}: the page scrolls sideways`);
    await page.screenshot({
      path: `${out}/${name}-${state}.png`,
      animations: "disabled",
      fullPage: true,
    });
  };
  // The centres of the players' discs, in hundredths of the pitch.
  const places = async (state) => {
    const pitch = $("[data-lineup-pitch]");
    await pitch.waitFor({ timeout: 45000 });
    await page.waitForFunction(
      () =>
        document.querySelectorAll("[data-lineup-pitch] [style*='left']")
          .length >= 22,
      null,
      { timeout: 45000 },
    );
    const spots = await pitch.evaluate((el) =>
      [...el.querySelectorAll("[style*='left']")].map(
        (p) =>
          `${Math.round(parseFloat(p.style.left))}:${Math.round(parseFloat(p.style.top))}`,
      ),
    );
    assert.equal(
      new Set(spots).size,
      22,
      `${name} ${state}: players share a place`,
    );
    return pitch.getAttribute("data-schematic");
  };

  await visit(BARE);
  const timeline = $("[data-match-timeline]");
  await timeline.waitFor({ timeout: 45000 });
  const goals = await timeline
    .locator("[data-event=goal]")
    .evaluateAll((all) =>
      all.map((li) => [li.dataset.side, li.querySelector("b")?.textContent]),
    );
  assert.deepEqual(goals, [
    ["away", "0–1"],
    ["away", "0–2"],
    ["away", "0–3"],
    ["away", "0–4"],
  ]);
  assert.match(await timeline.innerText(), /Kikabidze\s+contre son camp/);
  assert.match(await $(".ms-banner").innerText(), /Mi-temps 0–2/);
  assert.equal(await main.getByText("Analyser le match").count(), 0);
  await seen("bare-summary");

  await visit(BARE, "lineups");
  assert.equal(await places("bare"), "home away");
  assert.equal(await $("[data-lineup-metric=xg]").count(), 0);
  await seen("bare-lineups");

  await visit(BARE, "stats");
  await main
    .getByText("Statistiques d’équipe indisponibles.")
    .waitFor({ timeout: 45000 });
  assert.equal(await main.getByText("0,00").count(), 0);
  await seen("bare-stats");

  await visit(NO_PLACES, "lineups");
  assert.equal(await places("no places"), "home away");
  await seen("no-places-lineups");
  await visit(NO_PLACES);
  await $(".ms-story").waitFor({ timeout: 45000 });
  assert.equal(await timeline.count(), 0);

  await visit(NOTHING);
  await main
    .getByText("Aucun événement renseigné.")
    .waitFor({ timeout: 45000 });
  assert.equal(await main.getByText("Analyser le match").count(), 0);
  await seen("nothing-summary");
  await visit(NOTHING, "stats");
  await main
    .getByText("Statistiques d’équipe indisponibles.")
    .waitFor({ timeout: 45000 });
  assert.equal(await main.getByText("Réessayer").count(), 0);

  await visit(FULL, "lineups");
  assert.equal(await places("full"), null);
  await seen("full-lineups");
  await visit(FULL);
  await $(".ms-story").waitFor({ timeout: 45000 });
  assert.equal(await timeline.count(), 0);
  await seen("full-summary");
});
