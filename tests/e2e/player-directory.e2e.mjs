// PLAYWRIGHT_CORE=/path/to/playwright-core node tests/e2e/player-directory.e2e.mjs ORIGIN OUT
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, dir] = process.argv;
const browser = await (
  process.env.BROWSER === "webkit" ? webkit : chromium
).launch();
const runs = [];
await mkdir(dir, { recursive: true });
try {
  for (const width of (process.env.WIDTHS || "1440,390,320,1080")
    .split(",")
    .map(Number)) {
    const p = await browser.newPage({
      locale: "fr",
      colorScheme: "dark",
      viewport: { width, height: 930 },
      isMobile: width < 600,
      hasTouch: width < 600,
    });
    p.setDefaultTimeout(18000);
    const errors = [];
    p.on("pageerror", (err) => errors.push(err.message.slice(0, 200)));
    await p.goto(
      origin +
        "/joueurs?season=2026%2F2027&focus=europe&basis=total&ranking=goals&leagues=l_4WFCIZ%2Cl_0ErfuF%2Cl_1Isor4%2Cl_0ALvwF%2Cl_3FJFUl%2Cl_4QexZg%2Cl_4H43wr",
      { waitUntil: "domcontentloaded" },
    );
    await p
      .locator(".consent button")
      .last()
      .click({ timeout: 3500 })
      .catch(() => {});
    const $ = (s) => p.locator(s);
    const rows = $(".pd-roster tbody tr");
    await $(".pd-rate").first().waitFor();
    await $(".pd-leaders tbody tr").first().waitFor();
    assert.equal(await rows.count(), 12);
    assert.equal(await $(".pd-leaders tbody tr").count(), 8);
    const first = await rows.first().getAttribute("data-player-id");
    const second = await rows.nth(1).getAttribute("data-player-id");
    const save = async (name) => {
      await p.evaluate(async () => {
        window.scrollTo(0, 0);
        await document.fonts.ready;
      });
      const size = await p.evaluate(() => [
        innerWidth,
        document.documentElement.scrollWidth,
        document.querySelector(".pd-roster").offsetHeight,
      ]);
      assert.equal(size[0], size[1]);
      assert.ok(size[2] > 400);
      assert.ok(
        !(await $(".pd-root").innerText()).match(
          /NaN|undefined|directory\.|Infinity/,
        ),
      );
      await p.screenshot({
        path: dir + "/" + width + "-" + name + ".png",
        fullPage: true,
        animations: "disabled",
      });
      runs.push({ width, name, size, url: p.url(), errors });
    };
    await save("directory");
    await $(".pd-add").click();
    await rows.nth(1).locator("button").click();
    await $('.pd-report[data-id="' + second + '"] .pd-add').click();
    await $(".pd-compare-table tbody tr td:nth-of-type(2)").first().waitFor();
    assert.equal(await $(".pd-chips button").count(), 2);
    assert.equal(await $(".pd-compare-table tbody tr").count(), 8);
    await save("compare");
    await $(".pd-open").click();
    await $("dialog[open]").first().waitFor();
    await p.keyboard.press("Escape");
    await $("dialog[open]").first().waitFor({ state: "hidden" });
    await $(".pd-chips button").first().click();
    await $(".pd-chips button").first().click();
    if (width < 600) await $(".pd-return").click();
    await $(".pd-foot .pagination button").last().click();
    await p.waitForFunction((id) => {
      const el = document.querySelector(".pd-roster tbody tr");
      return el && el.dataset.playerId !== id;
    }, first);
    await $(".pd-tools .segmented-control button").last().click();
    await p.waitForURL(/basis=per90/);
    await $('.pd-roster [data-field="xg"] button').click();
    await $('.pd-roster th[aria-sort="descending"][data-field="xg"]').waitFor();
    await $(".players-search input").fill("Yamal");
    await p.waitForFunction(() =>
      document
        .querySelector(".pd-roster tbody tr")
        ?.innerText.includes("Yamal"),
    );
    await $(".pd-banner a").click();
    await p.waitForURL(/id=p_/);
    assert.deepEqual(errors, []);
    console.log(width, "ok");
    await p.close();
  }
} finally {
  await writeFile(dir + "/workflow.json", JSON.stringify(runs, null, 2));
  await browser.close();
}
