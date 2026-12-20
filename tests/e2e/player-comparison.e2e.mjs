// Regression paths: both players must be readable at once, even on a narrow phone.
// A comparison link must not overwrite a saved selection or discard directory filters.
// Usage: ENGINE=webkit PLAYWRIGHT_CORE=... node tests/e2e/player-comparison.e2e.mjs URL OUTPUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , url, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await (
  process.env.ENGINE === "webkit" ? webkit : chromium
).launch();
const runs = [];
try {
  for (const width of (process.env.WIDTHS || "320,375,390,430,1440")
    .split(",")
    .map(Number)) {
    const mobile = width < 700;
    const height = { 320: 568, 375: 667, 390: 844, 430: 932 }[width] || 940;
    const p = await browser.newPage({
      locale: "fr",
      colorScheme: "dark",
      viewport: { width, height },
      isMobile: mobile,
      hasTouch: mobile,
    });
    const errors = [];
    p.on("pageerror", (e) => errors.push(e.message));
    p.setDefaultTimeout(25000);
    const el = (s) => p.locator(s);
    const click = async (s) => (mobile ? el(s).tap() : el(s).click());
    const shot = async (label, fullPage = false) => {
      await p.evaluate(() => document.fonts.ready);
      await p
        .locator("[data-comparison-player] img")
        .evaluateAll((images) =>
          Promise.all(images.map((img) => img.decode().catch(() => {}))),
        );
      assert.deepEqual(
        await p.evaluate(() =>
          [
            ...document.querySelectorAll(
              "html,[data-duel], [data-duel] section,[data-duel] button,[data-duel] article,[data-duel] header,dialog[open]",
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => [e.className, e.clientWidth, e.scrollWidth]),
        ),
        [],
      );
      assert.doesNotMatch(
        await el("[data-duel]").innerText(),
        /player\.cmp\.|directory\.|\bNaN\b|undefined|\bInfinity\b/,
      );
      await p.screenshot({
        path: dir + "/" + label + "-" + width + ".png",
        fullPage,
        animations: "disabled",
      });
    };
    try {
      await p.goto(url, { waitUntil: "domcontentloaded" });
      await el(".consent button")
        .last()
        .click({ timeout: 2200 })
        .catch(() => {});
      await el("[data-duel] [data-comparison-lead=xg]").waitFor();
      const cards = el("[data-duel] [data-comparison-player]");
      assert.equal(await cards.count(), 2);
      for (const e of await cards.all()) {
        const r = await e.boundingBox();
        assert(
          r.x >= 0 && r.x + r.width <= width + 1 && r.y + r.height < height,
          "both players above fold",
        );
      }
      assert.equal(await el("[data-comparison-rank]").count(), 12);
      assert.equal(await el("[data-finishing]").count(), 3);
      assert.equal(await el("[data-duel] [data-technical]").count(), 8);
      assert.doesNotMatch(
        await el("[data-duel]").innerText(),
        /Vega Labs|Rapport/i,
      );
      const quality = el("[data-technical=xgPerShot]");
      const fullQuality = await quality.innerText();
      assert.equal(await quality.locator("small").count(), 2);
      const maps = el("[data-duel-pitch]");
      await maps.nth(1).waitFor();
      const mapKeys = () =>
        maps.evaluateAll((nodes) => nodes.map((n) => n.dataset.duelPitch));
      const initialMaps = await mapKeys();
      assert.equal(await el("[data-signal=strong]").count(), 2);
      assert.equal(await el("[data-signal=watch]").count(), 2);
      await shot("main", true);
      const rightLane = el('[data-duel-pitch] [data-lane="0"]');
      const laneTotals = el(".pc-territory b");
      const allThirds = await laneTotals.allTextContents();
      await rightLane.first().click();
      await el('[data-lane="0"][aria-pressed=true]').nth(1).waitFor();
      assert.notDeepEqual(await laneTotals.allTextContents(), allThirds);
      await rightLane.last().click();
      await el('[data-lane="0"][aria-pressed=false]').nth(1).waitFor();
      assert.deepEqual(await laneTotals.allTextContents(), allThirds);
      await click("[data-scout-view=trend]");
      await el("[data-duel-trend]").nth(1).waitFor();
      const cursor = el("[data-duel-trend] input").first();
      const current = await el("[data-duel-trend] output").first().innerText();
      await cursor.press("Home");
      assert.notEqual(
        await el("[data-duel-trend] output").first().innerText(),
        current,
      );
      await shot("trend", true);
      await click("[data-scout-view=models]");
      await el("[data-action-model=xt]").nth(1).waitFor();
      assert.equal(await el("[data-action-model=vaep]").count(), 2);
      await shot("models", true);
      await click("[data-scout-view=zones]");
      const full = await el("[data-comparison-lead=xg]").innerText();
      await click('[data-scope="league"]');
      await el('[data-scope="league"][aria-pressed=true]').waitFor();
      assert.notEqual(await el("[data-comparison-lead=xg]").innerText(), full);
      assert.notEqual(await quality.innerText(), fullQuality);
      await maps.nth(1).waitFor();
      assert.notDeepEqual(await mapKeys(), initialMaps);
      await click('[data-scope="base"]');
      await el('[data-scope="base"][aria-pressed=true]').waitFor();
      assert.equal(await el("[data-comparison-lead=xg]").innerText(), full);
      const xg = el("[data-comparison-lead=xg]");
      const first = await xg.innerText();
      await click('[data-basis="per90"]');
      assert.notEqual(await xg.innerText(), first);
      await click("[data-comparison-lead=xg]");
      assert.equal(
        await el("[data-comparison-rank=xg]").getAttribute("aria-pressed"),
        "true",
      );
      const detail = el("[data-comparison-detail=xg]");
      assert.equal(await quality.innerText(), fullQuality);
      assert.match(await detail.innerText(), /Médiane au poste/);
      assert.match(await detail.innerText(), /#\d+/);
      await shot("detail", true);
      await click("[data-comparison-rank=xg]");
      await el("[data-comparison-rank=xg][aria-expanded=true]").waitFor();
      assert.equal(await detail.count(), 1);
      assert.equal(
        await el("[data-comparison-rank=xg]").getAttribute("aria-expanded"),
        "true",
      );
      await click("[data-comparison-rank=xg]");
      await detail.waitFor({ state: "detached", timeout: 3000 });
      assert.equal(await detail.count(), 0);
      await click('[data-preset="creation"]');
      await el("[data-comparison-lead=xa]").waitFor();
      await shot("creation", true);
      await click("[data-duel-options]");
      await el("[data-duel-settings]").waitFor();
      await shot("settings");
      await el("[data-duel-settings] input[type=number]").fill("9000");
      await click("[data-duel-apply]");
      assert.equal(
        await el("[data-comparison-rank] b").first().innerText(),
        "—",
      );
      assert.equal(await el("[data-signal]").count(), 0);
      await click("[data-comparison-lead=xa]");
      assert.doesNotMatch(
        await el("[data-comparison-detail=xa]").innerText(),
        /#\d+/,
      );
      await click("[data-duel-back]");
      await p.waitForURL(
        (u) =>
          !u.searchParams.has("duel") &&
          u.searchParams.get("season") ===
            new URL(url).searchParams.get("season"),
      );
      await el(".pd-roster").waitFor();
      assert.equal(await el(".pd-chips").count(), 0);
      assert.deepEqual(errors, []);
      console.log(width, "ok", first);
      runs.push({ width, height, first, errors });
    } catch (e) {
      await p.screenshot({ path: dir + "/failure-" + width + ".png" });
      console.log(errors);
      throw e;
    } finally {
      await p.close();
    }
  }
} finally {
  await writeFile(dir + "/runs.json", JSON.stringify(runs, null, 2));
  await browser.close();
}
