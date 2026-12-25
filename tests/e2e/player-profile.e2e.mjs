// ENGINE=webkit WIDTHS=320,375,390,430,1440 PLAYWRIGHT_CORE=… node tests/e2e/player-profile.e2e.mjs URL OUTPUT
// Use a qualified outfield profile with several scored fixtures, e.g.
// /joueurs?season=2026%2F2027&focus=europe&id=p_2e0FPo. Check the real
// controls, a legible percentile plot and the identity of the linked match.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";

const [, , url, dir] = process.argv;
const source = new URL(url);
const engine = process.env.ENGINE || "webkit";
const { webkit, chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const runs = [];
await mkdir(dir, { recursive: true });
assert.ok(["webkit", "chromium"].includes(engine));
const browser = await (engine === "webkit" ? webkit : chromium).launch();
try {
  for (const width of (process.env.WIDTHS || "320,375,390,430,1440")
    .split(",")
    .map(Number)) {
    const height = { 320: 568, 375: 667, 390: 844, 430: 932 }[width] || 940;
    const mobile = width < 700;
    const page = await browser.newPage({
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
      locale: "fr",
      colorScheme: "dark",
    });
    const run = { width, height, states: [], errors: [] };
    runs.push(run);
    page.on("pageerror", (e) => run.errors.push(e.message));
    page.setDefaultTimeout(25000);
    const el = (selector) => page.locator(selector);
    const activate = (item) => (mobile ? item.tap() : item.click());
    const bar = el(".ps-trend button[data-match]");
    const current = el(".ps-selected[data-match]");
    const chart = el(".ps-pizza svg[viewBox]").filter({
      has: el("g[aria-label]"),
    });
    const tab = (key) =>
      el(
        '[data-secondary-nav] [aria-controls="player-profile-panel"][id$="-' +
          key +
          '"]',
      );
    const shot = async (label) => {
      await page.evaluate(() => document.fonts.ready);
      const state = await page.evaluate(() => {
        // The secondary navigation intentionally scrolls within its own
        // viewport. Its individual labels must still fit their buttons.
        const nodes = document.querySelectorAll(
          [
            "html",
            // The crest header and scrollable tab bar are intentionally full bleed.
            ".ps-page .ps-overview",
            ".ps-page [role=tab]",
            ".ps-page .player-top .home-settings-segment",
            ".ps-page .player-top .home-settings-segment span",
            ".ps-identity h1",
            ".ps-overview .segmented-control button",
            ".ps-trend",
            ".ps-selected",
            ".ps-metrics",
            ".ps-metrics strong",
            ".ps-overview .ps-heading",
            ".ps-overview .ps-cols>section",
            ".ps-tabs",
            ".ps-pizza",
          ].join(","),
        );
        const clipped = [...nodes]
          .filter((n) => n.clientWidth && n.scrollWidth > n.clientWidth + 1)
          .map((n) => [n.className, n.clientWidth, n.scrollWidth]);
        const offscreen = [...document.querySelectorAll(".ps-pizza svg text")]
          .filter((n) => {
            const r = n.getBoundingClientRect();
            return r.width > 0 && (r.left < -1 || r.right > innerWidth + 1);
          })
          .map((n) => n.textContent);
        return {
          w: innerWidth,
          sw: document.documentElement.scrollWidth,
          clipped,
          offscreen,
        };
      });
      run.states.push({ label, url: page.url(), ...state });
      assert.equal(state.w, width);
      assert.ok(state.sw <= width + 1, JSON.stringify(state));
      assert.deepEqual(state.clipped, []);
      assert.deepEqual(state.offscreen, []);
      assert.doesNotMatch(
        await el("main").innerText(),
        /\b(?:player|players|directory|club|metrics|ui)\.[a-zA-Z]+\.|\b(?:NaN|undefined|Infinity)\b|Agonetic Labs|Application error/,
      );
      assert.deepEqual(run.errors, []);
      await page.screenshot({
        path: dir + "/" + label + "-" + width + ".png",
        fullPage: true,
        animations: "disabled",
      });
    };
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await el(".consent button")
        .last()
        .click({ timeout: 2200 })
        .catch(() => {});
      await bar.nth(2).waitFor();
      await chart.waitFor();
      await el(".ps-photo img, .ps-crest img").evaluateAll((images) =>
        Promise.all(images.map((i) => i.decode().catch(() => {}))),
      );
      run.player = await el(".player-profile-name").first().innerText();
      assert.ok(run.player.trim());
      assert.equal(await el(".ps-page a[href*='/labs']").count(), 0);
      for (const key of [
        "overview",
        "stats",
        "advanced",
        "physical",
        "compare",
        "similar",
        "evolution",
        "projection",
        "games",
      ]) {
        assert.ok(await tab(key).isVisible(), "missing player tab " + key);
      }
      assert.equal(await tab("overview").getAttribute("aria-selected"), "true");
      run.plotWidth = (await chart.boundingBox()).width;
      assert.ok(
        run.plotWidth >= Math.min(width - 44, 420),
        "undersized percentile chart",
      );
      run.axes = await chart.locator("g[aria-label]").count();
      assert.ok(run.axes >= 8);
      assert.ok(
        (await chart.locator("g > text:first-of-type").allTextContents()).some(
          (t) => /^\d+$/.test(t.trim()),
        ),
        "percentiles missing",
      );
      const metrics = el(".ps-metrics strong");
      const totals = await metrics.allTextContents();
      assert.equal(totals.length, 6);
      await shot("main");

      const period = el(".player-top .player-bar > button[aria-controls]");
      await activate(period);
      const dates = el('.player-top .player-bar + [role="dialog"]');
      await dates.waitFor();
      assert.equal(await dates.locator('input[type="date"]').count(), 2);
      const panel = await dates.evaluate((n) => ({
        background: getComputedStyle(n).backgroundColor,
        fits:
          n.getBoundingClientRect().left >= 0 &&
          n.getBoundingClientRect().right <= innerWidth,
      }));
      assert.ok(panel.fits);
      assert.doesNotMatch(panel.background, /transparent|rgba\(.*?, 0\)$/);
      await shot("period");
      await activate(period);
      await dates.waitFor({ state: "hidden" });

      const previous = await current.getAttribute("data-match");
      const selection = bar.nth((await bar.count()) - 3);
      const match = await selection.getAttribute("data-match");
      assert.notEqual(match, previous);
      await activate(selection);
      await el('.ps-selected[data-match="' + match + '"]').waitFor();
      // Crossing another bar on the way to the link must not change its target.
      if (!mobile) await bar.nth(1).hover();
      assert.equal(await current.getAttribute("data-match"), match);
      assert.equal(await selection.getAttribute("aria-pressed"), "true");
      const keys = el(".ps-key span");
      const expected = await keys.allTextContents();
      await activate(el(".ps-chart .segmented-control button").nth(1));
      assert.notDeepEqual(await keys.allTextContents(), expected);
      await activate(el(".ps-kpi-tools button").nth(1));
      assert.notDeepEqual(await metrics.allTextContents(), totals);
      assert.equal(await current.getAttribute("data-match"), match);
      await shot("actual");

      const details = el(".ps-tabs button");
      await activate(details.nth(1));
      await el(".ps-role").waitFor();
      await shot("role");
      await activate(details.nth(2));
      await el(".player-tiles").first().waitFor();
      await shot("details");
      await activate(details.first());
      await el(".ps-table").first().waitFor();
      assert.equal(await current.getAttribute("data-match"), match);
      await activate(tab("games"));
      await page.waitForURL(
        (u) => u.searchParams.get("playerView") === "games",
      );
      await el(
        '[aria-controls="player-profile-panel"][id$="-games"][aria-selected="true"]',
      ).waitFor();
      await el("#player-profile-panel table").first().waitFor();
      assert.equal(await tab("games").getAttribute("aria-selected"), "true");
      await shot("games");
      await activate(tab("overview"));
      await page.waitForURL(
        (u) => u.searchParams.get("playerView") === "overview",
      );
      await chart.waitFor();
      assert.equal(
        new URL(page.url()).searchParams.get("id"),
        source.searchParams.get("id"),
      );
      assert.equal(
        await el(".player-profile-name").first().innerText(),
        run.player,
      );
      await activate(selection);
      await el('.ps-selected[data-match="' + match + '"]').waitFor();
      const link = el(".ps-selected[href], .ps-selected a[href]").first();
      run.match = new URL(await link.getAttribute("href"), source).href;
      assert.equal(new URL(run.match).searchParams.get("id"), match);
      await activate(link);
      await page.waitForURL(
        (u) =>
          /^\/matchs\/?$/.test(u.pathname) &&
          u.searchParams.get("id") === match,
      );
      await el(".match-view-tabs [role=tab]").first().waitFor();
      await shot("fixture");
      run.ok = true;
      console.log(width, "ok", run.player, run.axes, match);
    } catch (e) {
      run.failure = String(e);
      await page
        .screenshot({
          path: dir + "/failure-" + width + ".png",
          fullPage: true,
        })
        .catch(() => {});
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await writeFile(
    dir + "/runs.json",
    JSON.stringify({ engine, url, runs }, null, 2),
  );
  await browser.close();
}
