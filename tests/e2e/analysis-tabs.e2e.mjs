// The « Analyse » views of a day, a club, a player, and a match's « Menace », on live data.
// PLAYWRIGHT_CORE=… node tests/e2e/analysis-tabs.e2e.mjs [origin] [output]
//
// Failure modes checked: an existing tab or the page's header lost to the new view, a view
// that a reload or the « back » button forgets, a control that changes nothing, a text missing
// from a language, a page wider than a phone, and a hydration error.
import assert from "node:assert/strict";
import { onScreens, SCREENS } from "./support/analysis-page.mjs";
const [
  ,
  ,
  root = "http://127.0.0.1:3302",
  out = "dashboard/outputs/analysis-tabs/e2e",
] = process.argv;
const season = { season: "2026/2027", focus: "europe" };

const screens = [
  ...SCREENS,
  [SCREENS[0][0], 1440, "ru"],
  [SCREENS[2][0], 390, "de"],
];
await onScreens(
  root,
  out,
  async ({ page, $, act, snap, open, name }) => {
    // 02: a played day. The other days keep the view, and leaving it brings the list back.
    await open("/matchs", {
      ...season,
      day: "2026-12-20",
      dayView: "analysis",
    });
    await $("[data-games]").waitFor();
    const games = $("[data-games] button[data-match]");
    assert.ok((await games.count()) > 10, `${name}: the day's matches`);
    const chosen = await games.nth(3).getAttribute("data-match");
    await act(games.nth(3));
    await $(
      `[data-games] [data-match="${chosen}"][aria-pressed="true"]`,
    ).waitFor();
    await snap("day");
    await act($(".calendar-analysis"));
    await $("[data-day-analysis]").waitFor({ state: "detached" });
    assert.ok(!new URL(page.url()).searchParams.has("dayView"));
    await page.goBack();
    await $("[data-day-analysis]").waitFor();

    // 02: a day to come.
    await open("/matchs", {
      ...season,
      day: "2027-01-03",
      dayView: "analysis",
    });
    await $("[data-games]").waitFor();
    await snap("day-coming");

    // 04: beside the pass network, one player's threat and a time window.
    await page.goto(
      `${root}/matchs?season=2026%2F2027&focus=europe&id=m_2ATpSk&competition=l_0bfbkO&view=analyses#threat`,
      { waitUntil: "domcontentloaded" },
    );
    await $("[data-ledger] button").first().waitFor();
    const total = () => $("[data-ledger] output").allInnerTexts();
    const before = await total();
    await act($("[data-ledger] button").first());
    await $('[data-ledger] [aria-pressed="true"]').waitFor();
    await $('[data-handle="hi"]').focus();
    for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowLeft");
    await page.waitForTimeout(200);
    assert.notDeepEqual(await total(), before, `${name}: the window filters`);
    await snap("threat");

    // 05: the header and the nine other tabs stay.
    await open("/clubs", { ...season, id: "t_1gkhxH", clubView: "analysis" });
    await $("[data-club-analysis]").waitFor();
    assert.ok(await $("h1").first().isVisible());
    await $("[data-swap]").first().waitFor();
    await $("[data-stakes]").waitFor();
    await snap("club");
    await page.reload({ waitUntil: "domcontentloaded" });
    await $("[data-club-analysis]").waitFor();

    // 10: another player's curve, then a substitute's estimate.
    await open("/joueurs", {
      ...season,
      id: "p_2HDCEW",
      playerView: "analysis",
    });
    await $("[data-curve]").first().waitFor();
    assert.ok(await $("h1").first().isVisible());
    await $("[data-swap]").first().waitFor();
    await snap("player");
  },
  screens,
);
