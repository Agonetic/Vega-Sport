// Exercise published seasons, including new data after hydration, on desktop and iPhone.
// Catch stale head-to-head picks, no-op sorts, broken tab URLs and false winners.
// node tests/e2e/award-ranking.e2e.mjs [origin] [screenshots directory]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const pw = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , root = "http://127.0.0.1:3293", dir = "dashboard/outputs/award12"] =
  process.argv;
await mkdir(dir, { recursive: true });

for (const width of (process.env.WIDTHS || "1440,390").split(",").map(Number)) {
  const mobile = width < 700;
  const engine = mobile ? "webkit" : "chromium";
  const browser = await pw[engine].launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? pw.devices["iPhone 13"] : {}),
      viewport: { width, height: mobile ? 844 : 960 },
      locale: "fr",
      colorScheme: mobile ? "light" : "dark",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    const el = (selector) => page.locator(selector);
    const click = (node) => (mobile ? node.tap() : node.click());
    const open = async (season, params = {}) => {
      const url = new URL("/classement-joueurs", root);
      url.search = new URLSearchParams({ season, focus: "europe", ...params });
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
    };
    const tabs = el(".award-tabs .segmented-control").first();
    const tab = async (index, view) => {
      await click(tabs.locator("button").nth(index));
      await page.waitForURL((u) => u.searchParams.get("awardView") === view);
      await tabs
        .locator(`button:nth-child(${index + 1})[aria-pressed="true"]`)
        .waitFor();
    };
    const save = async (name) => {
      await page.mouse.move(1, 1);
      // Scroll each screen into view to request lazy portraits before a full-page capture.
      await page.evaluate(async () => {
        await document.fonts.ready;
        const height = document.documentElement.scrollHeight;
        for (let top = innerHeight; top < height; top += innerHeight) {
          window.scrollTo({ top, behavior: "instant" });
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await el(".award-page img:visible").evaluateAll((images) =>
        Promise.race([
          Promise.all(images.map((img) => img.decode().catch(() => null))),
          new Promise((resolve) => setTimeout(resolve, 5000)),
        ]),
      );
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".png",
        animations: "disabled",
        fullPage: true,
        scale: "css",
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(overflow <= 1, name + " overflows by " + overflow + "px");
      assert.deepEqual(errors, []);
      console.log("PASS", engine, width, name);
    };

    await open("2026/2027");
    await el(".consent button")
      .last()
      .click({ timeout: 2700 })
      .catch(() => {});
    await el(".award-tabs .home-settings-segment").first().waitFor();
    assert.equal(await tabs.locator("button").count(), 3);
    const choices = el(".award-leaders button.rb-pick");
    const duel = el(".award-duel");
    await choices.nth(5).waitFor();
    const initial = await duel.innerText();
    const dates = el(".award-dates button");
    const trend = el(width <= 930 ? ".award-period" : ".award-changes");
    const leader = el(".award-page .rb-banner").first();
    const score = leader.locator(".award-score-trigger");
    await trend.waitFor();
    assert.equal(await el(".award-page .rb-banner").count(), 2);
    const latest = await leader.innerText();
    await save("race");

    await click(dates.first());
    await page.waitForURL(
      (u) => u.searchParams.get("awardDate") === "2026-12-14",
    );
    await trend.waitFor({ state: "detached" });
    assert.match(await leader.innerText(), /Arda Güler/);
    assert.equal(await score.innerText(), "59,4");
    assert.equal(await dates.first().getAttribute("aria-pressed"), "true");
    await save("archived");
    await click(score);
    const bubble = el('[role="dialog"][data-pinned] .award-criteria-bubble');
    await bubble.waitFor();
    assert.match(await bubble.innerText(), /Arda Güler/);
    assert.equal(await bubble.locator(".award-criteria-item").count(), 3);
    assert.equal(
      await bubble.locator(".award-criteria-total b").innerText(),
      "59,4",
    );
    if (mobile) await click(score);
    else await page.keyboard.press("Escape");
    await el(".award-criteria-bubble").waitFor({ state: "detached" });

    await click(dates.last());
    await page.waitForURL((u) => !u.searchParams.has("awardDate"));
    await trend.waitFor();
    assert.equal(await dates.last().getAttribute("aria-pressed"), "true");
    assert.equal(await leader.innerText(), latest);
    await click(choices.nth(2));
    assert.equal(await choices.nth(2).getAttribute("aria-pressed"), "true");
    assert.notEqual(await duel.innerText(), initial);
    await save("duel");

    await tab(1, "ranking");
    const ranking = el(".award-ranking");
    const rows = ranking.locator("tbody tr");
    await rows.nth(29).waitFor();
    assert.equal(await rows.count(), 30);
    await save("ranking");
    const sorted = ranking
      .locator('th[aria-sort="descending"]:visible')
      .first();
    const box = await sorted.boundingBox();
    assert.ok(
      box.x + box.width <= width,
      "The season score must be visible before horizontal scroll",
    );
    const first = await rows.first().innerText();
    await click(sorted.locator("button"));
    await ranking
      .locator('th[aria-sort="ascending"]:visible')
      .first()
      .waitFor();
    assert.notEqual(await rows.first().innerText(), first);

    await tab(2, "breakouts");
    await el("#breakouts-title").waitFor();
    await el(".award-breakouts tbody tr").first().waitFor();
    assert.equal(await dates.count(), 0);
    await save("breakouts");
    const point = el(".award-plot button").nth(1);
    await click(point);
    const picked = await point.getAttribute("aria-label");
    await el(".award-breakouts tr[data-selected=true]")
      .getByText(picked, { exact: true })
      .waitFor();
    assert.ok(
      (await el(".award-sample .rb-heading").innerText()).includes(picked),
    );
    // A refresh of a shared URL must hydrate straight back into its selected tab.
    await page.reload({ waitUntil: "domcontentloaded" });
    await el(".award-breakouts tbody tr").first().waitFor();
    await tab(0, null);

    // A bookmarked date for the following season must never replace a settled winner.
    await open("2025/2026", { awardDate: "2026-12-14" });
    await el(".award-page")
      .getByText(/Vainqueur.*2025\/2026/)
      .first()
      .waitFor();
    assert.equal(await el(".award-page .rb-banner").count(), 2);
    assert.equal(await dates.count(), 0);
    assert.equal(await trend.count(), 0);
    assert.match(await leader.innerText(), /Lamine Yamal/);
    await save("settled");
  } finally {
    await browser.close();
  }
}
