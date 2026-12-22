// PLAYWRIGHT_CORE=… node tests/e2e/league-outlook.e2e.mjs [origin] [output]
// Current Ligue 1, during the season. Check hash restoration, incomplete layout
// on narrow screens, club vs game links and stale axis or projection selection.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium, webkit, devices } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [
  ,
  ,
  root = "http://127.0.0.1:3300",
  out = "dashboard/outputs/outlook17/e2e",
] = process.argv;
const base = new URL(
  "/competitions?season=2026%2F2027&focus=europe&id=l_3FJFUl&view=classement#xpts",
  root,
);
await mkdir(out, { recursive: true });
for (const width of [1440, 390, 320]) {
  const mobile = width < 600;
  const browser = await (mobile ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : {}),
      viewport: { width, height: mobile ? 844 : 950 },
      deviceScaleFactor: 1,
      locale: "fr",
      colorScheme: mobile ? "light" : "dark",
    });
    page.setDefaultTimeout(35000);
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    await page.addInitScript(() =>
      localStorage.setItem(
        "vega.consent.v1",
        JSON.stringify({ measurement: false, at: new Date().toISOString() }),
      ),
    );
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    const find = (s) => page.locator(s);
    const tab = async (name) =>
      find(".edition-tools").getByRole("button", { name, exact: true }).click();
    const snap = async (name) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        window.scrollTo(0, 0);
      });
      const overflow = await page.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert(overflow <= 1, name + " page overflow: " + overflow);
      await page.screenshot({
        path: out + "/" + name + "-" + width + ".png",
        animations: "disabled",
        fullPage: true,
      });
    };
    await page.goto(base.href, { waitUntil: "domcontentloaded" });
    const rows = find(".lo-expected tbody tr");
    await rows.nth(17).waitFor();
    await find(".lo-expected tr[data-xpts]").first().waitFor();
    const scores = await rows.evaluateAll((rr) =>
      rr.map((r) => Number(r.dataset.xpts)),
    );
    assert(scores.every(Number.isFinite) && scores[0] > scores.at(-1));
    assert.deepEqual(
      scores,
      [...scores].sort((a, b) => b - a),
    );
    const tabs = find(".edition-tools .segmented-control button");
    assert.equal(await tabs.count(), 6);
    assert(
      await tabs.evaluateAll((buttons) =>
        buttons.every((b) => {
          const { left, right } = b.getBoundingClientRect();
          return (
            left >= 0 &&
            right <= innerWidth &&
            b.scrollWidth <= b.clientWidth + 1
          );
        }),
      ),
    );
    const expected = find(".lo-expected");
    assert.equal(await expected.locator("thead th:visible").count(), 10);
    assert.equal(await rows.first().locator("td:visible").count(), 9);
    assert(
      await expected.evaluate((table) => {
        const row = table.tBodies[0].rows[0];
        const scroller = table.parentNode;
        const start = row.cells[0].getBoundingClientRect().left;
        const gap = row.cells[3].getBoundingClientRect().right;
        scroller.scrollLeft = scroller.scrollWidth;
        const end = row.cells[0].getBoundingClientRect().left;
        scroller.scrollLeft = 0;
        return (
          Math.abs(start - end) <= 1 &&
          gap <= scroller.getBoundingClientRect().right + 1
        );
      }),
      "Club, Pts, xPts and gap must be readable before scrolling",
    );
    await snap("expected");
    await find(".lo-period button").last().click();
    await find(".lo-expected[data-last='5']").waitFor();
    await find('.ls-filter [data-split="home"]').click();
    await find('.lo-expected[data-split="home"]').waitFor();
    assert(
      await rows.evaluateAll((rr) =>
        rr.every((r) => Number(r.dataset.played) <= 5),
      ),
    );
    assert.match(
      await rows.first().locator("a").getAttribute("href"),
      /clubs.*id=t_/,
    );
    await tab("Calendrier");
    await find(".lo-schedule td a[data-level]").first().waitFor();
    assert.equal(await find(".lo-schedule tbody tr").count(), 18);
    await snap("schedule");
    await find(".lo-modes button").nth(1).click();
    await find('.lo-schedule[data-mode="attack"]').waitFor();
    await find(".lo-modes button").last().click();
    await find('.lo-schedule[data-mode="defence"]').waitFor();
    const upcoming = find(".lo-schedule td a[data-level]").first();
    assert.match(await upcoming.getAttribute("href"), /matchs.*id=m_/);
    await tab("Explorer");
    await find(".lo-plot [data-club]").nth(5).waitFor();
    assert.equal(await find(".lo-pick [data-axis]").count(), 2);
    await snap("explore");
    const dot = find(".lo-plot [data-club]").nth(3);
    const team = await dot.getAttribute("data-club");
    await dot.focus();
    await page.keyboard.press("Enter");
    assert.equal(await find(".lo-pick").getAttribute("data-id"), team);
    await find(".lo-axis-y .home-settings-segment").click();
    await find('.lo-axis-y dialog[open] [data-value="ppg"]').click();
    await find('.lo-plot[data-y="ppg"]').waitFor();
    await page.reload({ waitUntil: "domcontentloaded" });
    await find(".lo-plot [data-club]").first().waitFor();
    await tab("Projection");
    await find(".ls-forecast tbody tr").nth(17).waitFor();
    await find("[data-open-places]").click();
    const cells = find(".lo-matrix td button");
    await cells.nth(17).waitFor();
    await cells.nth(1).click();
    assert.equal(await cells.nth(1).getAttribute("aria-pressed"), "true");
    await snap("projection");
    await tab("Matchs");
    await find(".ls-fixture-options .segmented-control button").nth(1).click();
    const games = find('.matchday-schedule[data-list="finished"] .match-row');
    await games.nth(11).waitFor();
    assert.equal(new URL(page.url()).hash, "#results");
    await snap("matches");
    await find(
      ".ls-fixture-options .select-pill .home-settings-segment",
    ).click();
    await find('.ls-fixture-options dialog[open] [data-value^="t_"]')
      .first()
      .click();
    await games.first().waitFor();
    await find(".ls-fixture-options .segmented-control button").last().click();
    await find('.matchday-schedule[data-list="not_started"] .match-row')
      .first()
      .waitFor();
    assert.equal(new URL(page.url()).hash, "#upcoming");
    await find(".ls-fixture-options .segmented-control button").first().click();
    assert.equal(new URL(page.url()).hash, "");
    await tab("Classement");
    await find(".league-table tbody tr").nth(17).waitFor();
    assert.equal(await find(".lo-expected").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS league outlook", width);
  } finally {
    await browser.close();
  }
}
