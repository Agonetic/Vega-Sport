// The « Analyse » views of a nation and of a coming match, on live data.
// PLAYWRIGHT_CORE=… node tests/e2e/analysis-simulators.e2e.mjs [origin] [output]
//
// Failure modes checked: the page's header or its other views lost, chances that no longer add
// up to 100, a change that does not move them or that « Rétablir » leaves behind, the same
// substitute sent on twice, and a European match read as a race for the first four places.
import assert from "node:assert/strict";
import { onScreens, SCREENS } from "./support/analysis-page.mjs";
const [
  ,
  ,
  root = "http://127.0.0.1:3302",
  out = "dashboard/outputs/analysis-simulators/e2e",
] = process.argv;
const season = { season: "2026/2027", focus: "europe" };
const api = process.env.VEGA_API || "https://dngp6kh9jx2bl.cloudfront.net";

/** The next match of a league that has its forecast. */
async function nextMatch(league) {
  const answer = await fetch(
    `${api}/api/fixtures/season?league=${league}&season=2026%2F2027&detail=nav`,
  ).then((r) => r.json());
  const match = (answer.data?.matches || answer.matches)
    .filter((m) => m.status === "not_started" && m.rates)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
  return { id: match.id, competition: league, preview: "analysis" };
}
const [league, europe] = await Promise.all(
  ["l_4WFCIZ", "l_0bfbkO"].map(nextMatch),
);

await onScreens(
  root,
  out,
  async ({ page, $, act, snap, open, lang, name }) => {
    // 15: the opponent and the venue move the chances.
    await open("/nations", {
      ...season,
      id: "t_2ysHaw",
      nationView: "analysis",
    });
    await $("[data-scores]").first().waitFor();
    assert.ok(await $("h1").first().isVisible());
    const cells = () => $("[data-scores]").first().innerText();
    const neutral = await cells();
    await act($("#nation-duel .segmented-control button").first());
    await page.waitForTimeout(150);
    assert.notEqual(await cells(), neutral, `${name}: the venue counts`);
    await snap("nation");

    // 16: a starter leaves, another one too, then everything comes back.
    await open("/matchs", { ...season, ...league });
    await $("[data-options] button").first().waitFor();
    assert.ok(await $("h1, .match-hero, .scoreboard").first().isVisible());
    const odds = () =>
      $("[data-odds] strong")
        .allInnerTexts()
        .then((list) => list.map((v) => parseInt(v, 10)));
    const start = await odds();
    assert.ok(Math.abs(start.reduce((a, b) => a + b, 0) - 100) <= 1);
    await act($("[data-options] button").last());
    await $("[data-changed]").waitFor();
    const listed = $("[data-costs] button");
    for (let i = 0; i < Math.min(4, await listed.count()); i++)
      await act(listed.nth(i));
    const faces = await $("[data-changed] > span:last-child").allInnerTexts();
    assert.equal(new Set(faces).size, faces.length, `${name}: ${faces}`);
    const moved = await odds();
    assert.ok(Math.abs(moved.reduce((a, b) => a + b, 0) - 100) <= 1);
    assert.notDeepEqual(moved, start, `${name}: the absences count`);
    await snap("preview");
    await act($("[data-reset]"));
    assert.deepEqual(await odds(), start);
    assert.equal(await $("[data-changed]").count(), 0);

    // 16: a European night is played for the first 8 or 24 places.
    await open("/matchs", { ...season, focus: "all", ...europe });
    await $("[data-steps]").waitFor();
    await $("[data-goal]").first().waitFor();
    for (const goal of await $("[data-goal]").evaluateAll((list) =>
      list.map((e) => e.dataset.goal),
    ))
      assert.match(goal, /^(direct|playoff)$/, name);
    await snap("preview-europe");
  },
  [...SCREENS, [SCREENS[0][0], 1440, "ru"], [SCREENS[2][0], 390, "de"]],
);
