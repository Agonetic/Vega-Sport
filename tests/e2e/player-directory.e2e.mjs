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
    assert.equal(await rows.count(), 12);
    for (const field of ["goals", "xg", "chart"]) {
      assert.equal(await $(`.pd-roster th[data-field="${field}"]`).count(), 1);
    }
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
    if (width <= 480) {
      // No page overflow does not guarantee that the two filter labels are usable.
      for (const id of ["pd-position", "pd-minimum"]) {
        const box = await $("#" + id).boundingBox();
        assert.ok(box?.width > 100, id + " collapsed");
      }
      const toggle = $(".pd-more");
      const rates = await $(".pd-tools .segmented-control").boundingBox();
      const more = await toggle.boundingBox();
      assert.ok(Math.abs(rates.y - more.y) < 3, "filter action wrapped");
      await toggle.click();
      await $(".pd-secondary").waitFor();
      assert.equal(await toggle.getAttribute("aria-expanded"), "true");
      await toggle.click();
      await $(".pd-secondary").waitFor({ state: "hidden" });
    }
    await save("directory");
    assert.equal(await $(".pd-root table").count(), 1);
    if (width === 1440) {
      // A tall viewport should leave both actions aligned just above the footer.
      await p.setViewportSize({ width, height: 1080 });
      await save("tall");
      const spacing = await p.evaluate(() => {
        const footer = document.querySelector("footer").getBoundingClientRect();
        const actions = document.querySelectorAll(".pd-grid .pd-foot");
        return {
          gaps: Array.from(
            actions,
            (el) => footer.top - el.getBoundingClientRect().bottom,
          ),
          bottom: innerHeight - footer.bottom,
        };
      });
      assert.equal(spacing.gaps.length, 2);
      assert.ok(spacing.gaps.every((gap) => gap >= 0 && gap <= 12));
      assert.ok(Math.abs(spacing.bottom) < 1);
      await p.setViewportSize({ width, height: 930 });

      // A saved search must restore the same cohort, including total minutes.
      const original = new URL(p.url()).searchParams;
      const resultCount = $(".pd-grid section .pd-foot > span").first();
      const unfiltered = await resultCount.innerText();
      await $("#pd-minimum").click();
      await p.getByRole("button", { name: "900+ min", exact: true }).click();
      await p.waitForURL(/minTotalMinutes=900/);
      await p.waitForFunction((initial) => {
        const count = document.querySelector(
          ".pd-grid section .pd-foot > span",
        );
        return count && count.innerText !== initial;
      }, unfiltered);
      const filtered = await resultCount.innerText();
      const minutes = await $(".pd-roster td[data-field=time]").allInnerTexts();
      assert.equal(minutes.length, 12);
      for (const cell of minutes) {
        assert.ok(Number(cell.replace(/\s/g, "")) >= 900);
      }
      const searches = $(".pd-secondary").getByRole("button", {
        name: "Recherches",
      });
      await searches.click();
      await $(".research-inline-form input").fill("Buteurs 900");
      await $(".research-inline-form button").click();
      await $(".research-saved-list .inline-link").first().waitFor();
      await p.keyboard.press("Escape");
      await $(".filter-reset-button").click();
      await p.waitForURL((u) => !u.searchParams.has("minTotalMinutes"));
      await searches.click();
      await $(".research-saved-list .inline-link").first().click();
      await p.waitForURL(/minTotalMinutes=900/);
      for (const key of ["ranking", "leagues", "basis"]) {
        assert.equal(
          new URL(p.url()).searchParams.get(key),
          original.get(key),
          key,
        );
      }
      await p.waitForFunction(
        (expected) =>
          document.querySelector(".pd-grid section .pd-foot > span")
            ?.innerText === expected,
        filtered,
      );
      await save("restored");
      await $("#pd-minimum").click();
      await p
        .getByRole("button", { name: "Tous les temps de jeu", exact: true })
        .click();
      await p.waitForURL((u) => !u.searchParams.has("minTotalMinutes"));
      await p.waitForFunction(
        (expected) =>
          document.querySelector(".pd-grid section .pd-foot > span")
            ?.innerText === expected,
        unfiltered,
      );
    }
    await $(".pd-add").click();
    await rows.nth(1).locator("button").click();
    await $('.pd-report[data-id="' + second + '"] .pd-add').click();
    await $(".pd-compare-table tbody tr td:nth-of-type(2)").first().waitFor();
    assert.equal(await $(".pd-chips button").count(), 2);
    assert.equal(await $(".pd-compare-table tbody tr").count(), 8);
    await save("compare");
    if (width === 1440) {
      // Changing pages should keep the selected players' own values without
      // downloading full unfiltered competition cohorts for the inline table.
      const compared = $(".pd-compare-table tbody");
      const values = await compared.innerText();
      const reads = [];
      const record = (request) => {
        const { pathname, searchParams } = new URL(request.url());
        if (
          pathname.endsWith("/read/players") &&
          searchParams.get("limit") === "100" &&
          !searchParams.has("group") &&
          !searchParams.has("pos")
        )
          reads.push(request.url());
      };
      p.on("request", record);
      await $(".pd-foot .pagination button").last().click();
      await p.waitForFunction((id) => {
        const next = document.querySelector(".pd-roster tbody tr");
        return next && next.dataset.playerId !== id;
      }, first);
      await p.waitForFunction(
        (v) =>
          document.querySelector(".pd-compare-table tbody")?.innerText === v,
        values,
      );
      p.off("request", record);
      assert.deepEqual(reads, []);
      await save("off-page");
      await $(".pd-foot .pagination button").first().click();
      await p.waitForFunction(
        (id) =>
          document.querySelector(".pd-roster tbody tr")?.dataset.playerId ===
          id,
        first,
      );
      await $(".pd-open").waitFor();
    }
    await $(".pd-open").click();
    await $("dialog[open] .ps-duet").first().waitFor();
    assert.doesNotMatch(
      await $("dialog[open]").first().innerText(),
      /player\.cmp\.|directory\./,
    );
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
