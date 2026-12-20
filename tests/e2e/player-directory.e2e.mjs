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
    if (width === 390) {
      // A shared Forme URL must hydrate and translate without a prior profile visit.
      await p.goto(
        origin +
          "/joueurs?season=2026%2F2027&focus=europe&basis=total&ranking=all&forme=up",
        { waitUntil: "domcontentloaded" },
      );
      await p.locator(".pd-trend-actions").waitFor();
      await p.locator("[data-form-row]").first().waitFor();
      assert.doesNotMatch(
        await p.locator(".pd-root").innerText(),
        /player\.(form|chart)\./,
      );
      await p.screenshot({
        path: dir + "/390-form.png",
        animations: "disabled",
      });
    }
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
    const initialScope = new URL(p.url()).searchParams;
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
    // Keep an accessible heading if present, without a second visible title.
    const titles = p.getByText("Annuaire des joueurs", { exact: true });
    for (const title of await titles.all()) {
      const box = await title.boundingBox();
      assert.ok(!box || box.width <= 1 || box.height <= 1, "visible title");
    }
    const filters = $(".players-bar .advanced-toggle");
    const setFiltersOpen = async (open) => {
      if ((await filters.getAttribute("aria-expanded")) !== String(open)) {
        if (width <= 640 && !open) {
          await $(".pd-filter-sheet .modal-close").click();
        } else {
          await filters.click();
        }
      }
      await $("#pd-minimum").waitFor({ state: open ? "visible" : "hidden" });
      assert.equal(await filters.getAttribute("aria-expanded"), String(open));
    };
    const menu = $(".pd-secondary");
    const openMenu = async () => {
      await $(".pd-more").click();
      await menu.waitFor();
    };
    const closeMenu = async () => {
      if (await menu.isVisible()) await p.keyboard.press("Escape");
      await menu.waitFor({ state: "hidden" });
    };
    assert.equal(await filters.getAttribute("aria-expanded"), "false");
    assert.equal(await $("#pd-minimum").isVisible(), false);
    assert.equal(await menu.isVisible(), false);
    if (width >= 820) {
      const bounds = await $(".players-tabs-row").boundingBox();
      assert.ok(bounds.height <= 44, "desktop header wrapped");
    }
    if (width > 520) {
      await $(".pd-tools .segmented-control").waitFor();
    } else {
      await $("#pd-basis").waitFor();
      const ranking = $("#player-ranking-filter span");
      assert.ok(
        await ranking.evaluate((el) => el.clientWidth >= el.scrollWidth),
        "ranking collapsed",
      );
    }
    if (width <= 480) {
      await setFiltersOpen(true);
      await $(".advanced-position-field button").first().waitFor();
      await $("#minutes-filter").waitFor();
      await $("#pd-form").waitFor();
      const sheet = $(".pd-filter-sheet[open]");
      await sheet.waitFor();
      const body = sheet.locator(".modal-body");
      const checkSheet = async () => {
        assert.ok(
          await sheet.evaluate((dialog) => {
            const close = dialog
              .querySelector(".modal-close")
              .getBoundingClientRect();
            const done = dialog
              .querySelector(".modal-footer .button-primary")
              .getBoundingClientRect();
            const body = dialog.querySelector(".modal-body");
            return (
              close.top >= 0 &&
              done.bottom <= innerHeight &&
              body.scrollWidth <= body.clientWidth &&
              dialog.scrollWidth <= dialog.clientWidth
            );
          }),
          "mobile filters or their actions overflowed",
        );
      };
      await checkSheet();
      await sheet.locator(".advanced-position-field button").last().click();
      await p.waitForURL((u) => u.searchParams.get("pos") === "A");
      await $("#pd-minimum").click();
      await $('.select-pill-option[data-value="900"]').click();
      await p.waitForURL(/minTotalMinutes=900/);
      await body.evaluate((el) => {
        el.scrollTop = el.scrollHeight;
      });
      await checkSheet();
      await p.screenshot({
        path: dir + "/" + width + "-filters.png",
        animations: "disabled",
      });
      await sheet.locator(".modal-footer .button-primary").click();
      await sheet.waitFor({ state: "hidden" });
      assert.equal(await filters.locator(".advanced-count").innerText(), "2");
      await setFiltersOpen(true);
      await sheet.locator(".filter-reset-button").click();
      await p.waitForURL(
        (u) =>
          !u.searchParams.has("pos") && !u.searchParams.has("minTotalMinutes"),
      );
      await setFiltersOpen(false);
      const restored = new URL(p.url()).searchParams;
      for (const key of ["ranking", "leagues", "basis"]) {
        assert.equal(restored.get(key), initialScope.get(key));
      }
      await p.waitForFunction(
        (id) =>
          document.querySelector(".pd-roster tbody tr")?.dataset.playerId ===
          id,
        first,
      );
      await openMenu();
      await menu.getByRole("button", { name: "Recherches" }).waitFor();
      await menu.getByRole("button", { name: "Colonnes" }).waitFor();
      await $("#pd-sort").click();
      await $('.pd-secondary .select-pill-option[data-value="xg"]').click();
      await $(
        '.pd-roster th[aria-sort="descending"][data-field="xg"]',
      ).waitFor();
      await closeMenu();
      assert.notEqual(
        await p.evaluate(() => getComputedStyle(document.body).overflowY),
        "hidden",
        "nested sort left the page locked",
      );
      await $('.pd-roster th[data-field="goals"] button').click();
      await $(
        '.pd-roster th[aria-sort="descending"][data-field="goals"]',
      ).waitFor();
    }
    if (width === 1080) {
      await p.setViewportSize({ width, height: 590 });
      await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
      await $('.players-tabs-row[data-stuck="true"]').waitFor();
      await p.waitForFunction(() => {
        const bar = document.querySelector(".players-tabs-row");
        return (
          bar.getBoundingClientRect().top < 10 && !bar.getAnimations().length
        );
      });
      // Use the docked button's coordinates. Locator auto-scroll can move a
      // sticky element back to its in-flow position on WebKit.
      const trigger = await filters.boundingBox();
      const beforeOpen = await p.evaluate(() => window.scrollY);
      assert.ok(beforeOpen > 0);
      await p.mouse.click(
        trigger.x + trigger.width / 2,
        trigger.y + trigger.height / 2,
      );
      await $("#pd-minimum").waitFor();
      await p.waitForFunction(() => {
        const panel = document.querySelector(".players-filter-body");
        const bar = document.querySelector(".players-bar");
        const top = panel.getBoundingClientRect().top;
        return top >= bar.getBoundingClientRect().bottom && top < innerHeight;
      });
      assert.equal(
        await p.evaluate(() => window.scrollY),
        beforeOpen,
        "filter lost the table scroll position",
      );
      await setFiltersOpen(false);
      await p.evaluate(() => {
        window.scrollTo(0, 0);
      });
      await p.setViewportSize({ width, height: 930 });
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
      await setFiltersOpen(true);
      await $("#pd-minimum").click();
      await p.getByRole("button", { name: "900+ min", exact: true }).click();
      await p.waitForURL(/minTotalMinutes=900/);
      await setFiltersOpen(false);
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
      const searches = menu.getByRole("button", {
        name: "Recherches",
      });
      await openMenu();
      await searches.click();
      await $(".research-inline-form input").fill("Buteurs 900");
      await $(".research-inline-form button").click();
      await $(".research-saved-list .inline-link").first().waitFor();
      await p.keyboard.press("Escape");
      await $(".research-inline-form").waitFor({ state: "hidden" });
      await closeMenu();
      await setFiltersOpen(true);
      await $(".filter-reset-button").click();
      await p.waitForURL((u) => !u.searchParams.has("minTotalMinutes"));
      await setFiltersOpen(false);
      await openMenu();
      await searches.click();
      await $(".research-saved-list .inline-link").first().click();
      await p.waitForURL(/minTotalMinutes=900/);
      await $(".research-inline-form").waitFor({ state: "hidden" });
      await closeMenu();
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
      await setFiltersOpen(true);
      await $("#pd-minimum").click();
      await p
        .getByRole("button", { name: "Tous les temps de jeu", exact: true })
        .click();
      await p.waitForURL((u) => !u.searchParams.has("minTotalMinutes"));
      await setFiltersOpen(false);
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
    await $("dialog[open] [data-comparison-row]").first().waitFor();
    assert.equal(await $("dialog[open] [data-comparison-player]").count(), 2);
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
    if (width <= 520) {
      await $("#pd-basis").click();
      await $('.pd-tools .select-pill-option[data-value="per90"]').click();
    } else {
      await $(".pd-tools .segmented-control button").last().click();
    }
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
