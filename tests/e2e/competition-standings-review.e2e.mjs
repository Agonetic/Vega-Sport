// Compare venue totals and both form tables against the published Ligue 1 standings.
// PLAYWRIGHT_CORE=... node tests/e2e/competition-standings-review.e2e.mjs ORIGIN OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, out] = process.argv;
const league = new URL(
  "/competitions?season=2026%2F2027&focus=europe&id=l_3FJFUl&view=standings",
  origin,
);
const lang = process.env.LANG_CODE || "fr",
  theme = process.env.THEME || "dark";
const report = { lang, theme, errors: [], screens: [] };
await mkdir(out, { recursive: true });
const b = await chromium.launch();
try {
  for (const width of (process.env.WIDTHS || "1440,1067,768,390,320")
    .split(",")
    .map(Number)) {
    const p = await b.newPage({
      locale: lang,
      timezoneId: "Europe/Paris",
      colorScheme: theme,
      viewport: { width, height: width > 640 ? 940 : 844 },
      isMobile: width <= 640,
      hasTouch: width <= 640,
    });
    await p
      .context()
      .addCookies([{ name: "vega.lang", value: lang, url: origin }]);
    await p.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem("statarena.language", lang);
        localStorage.setItem("statarena.theme", theme);
      },
      { lang, theme },
    );
    p.on("pageerror", (error) =>
      report.errors.push([width, error.message.slice(0, 200)]),
    );
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydration|React error|unique.*key|TypeError|ReferenceError/i.test(
          m.text(),
        )
      )
        report.errors.push([width, m.text().slice(0, 190)]);
    });
    p.setDefaultTimeout(15500);
    const $ = (s) => p.locator(s);
    const table = $(".standings-table").first();
    const snap = async (name) => {
      await p.mouse.move(1, 1);
      await p.evaluate(async () => {
        await document.fonts.ready;
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      const size = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
        document.documentElement.scrollHeight,
      ]);
      assert(
        size[0] <= size[1] + 1,
        "overflow " + width + " " + name + " " + size.join(" "),
      );
      const file = name + "-" + width + ".png";
      const viewport = p.viewportSize();
      // Keep mobile's fixed toolbar at the foot of the gallery capture.
      if (width <= 640) await p.setViewportSize({ width, height: size[2] });
      try {
        await p.screenshot({
          path: join(out, file),
          fullPage: true,
          animations: "disabled",
        });
      } finally {
        if (width <= 640) await p.setViewportSize(viewport);
      }
      report.screens.push({ file, size });
    };
    await p.goto(league.href, { waitUntil: "domcontentloaded" });
    await $(".consent button").last().click();
    await table.locator("tbody tr").nth(17).waitFor();
    await snap("standings");
    const buttons = $(".standings-split button");
    assert.equal(await buttons.count(), 5);
    const select = async (key) => {
      const button = buttons.nth(
        ["all", "home", "away", "five", "ten"].indexOf(key),
      );
      await button.click();
      const container = $(`[data-table-split="${key}"]`);
      await container.locator("tbody tr").nth(17).waitFor();
      assert.equal(await button.getAttribute("aria-pressed"), "true");
      assert.equal(
        await $(
          ".season-projection-view,.competition-highlights,.league-race-view,.calendar-row",
        ).count(),
        0,
      );
      const rows = await table.locator("tbody tr").evaluateAll((rows) =>
        rows.map((row) => ({
          id: new URL(row.querySelector("a").href).searchParams.get("id"),
          stats: Array.from(row.cells)
            .slice(2)
            .map((cell) => Number(cell.textContent)),
          right: row.cells[3].getBoundingClientRect().right,
        })),
      );
      assert.equal(rows.length, 18);
      assert.equal(new Set(rows.map((r) => r.id)).size, 18);
      assert(rows[0].right <= width, `games played cut off at ${width}`);
      if (key !== "all") {
        assert.equal(
          await container.locator("tr[data-zone],.standings-legend").count(),
          0,
        );
        for (const { stats } of rows) {
          const [points, played, w, d, l, gf, ga, diff] = stats;
          assert.equal(points, 3 * w + d);
          assert.equal(played, w + d + l);
          assert.equal(diff, gf - ga);
        }
      }
      return Object.fromEntries(rows.map((r) => [r.id, r.stats]));
    };
    const season = await select("all");
    const home = await select("home");
    await snap("home");
    const away = await select("away");
    for (const [id, stats] of Object.entries(season)) {
      // The published points column may include deductions.
      for (let i = 1; i < stats.length; i++)
        assert.equal(home[id][i] + away[id][i], stats[i], `${id} field ${i}`);
    }
    for (const [key, limit] of [
      ["five", 5],
      ["ten", 10],
    ]) {
      const results = await select(key);
      for (const [id, stats] of Object.entries(results))
        assert.equal(stats[1], Math.min(limit, season[id][1]));
      if (key === "five") {
        await p.waitForURL(/#five$/);
        await snap("last-five");
      }
      await p.reload({ waitUntil: "domcontentloaded" });
      await $(`[data-table-split="${key}"] tbody tr`).nth(17).waitFor();
      const bounds = await $(
        ".standings-split [aria-pressed=true]",
      ).boundingBox();
      assert(
        bounds && bounds.x >= 0 && bounds.x + bounds.width <= width,
        `selected filter ${key} not visible at ${width}px after reload`,
      );
      assert.deepEqual(await select(key), results);
    }
    assert.deepEqual(await select("all"), season);
    const tab = (fr, en) =>
      $(".competitions-page")
        .getByRole("button", { name: lang === "fr" ? fr : en, exact: true })
        .first();
    await tab("Matchs", "Matches").click();
    await $('[data-competition-view="matches"] .competition-highlights')
      .first()
      .waitFor();
    assert.equal(
      await $(".standings-split,.season-projection-view").count(),
      0,
    );
    await tab("Projection", "Projection").click();
    await $(".season-projection-view").first().waitFor();
    assert.equal(
      await $(".competition-highlights,.standings-split").count(),
      0,
    );
    await tab("Joueurs", "Players").click();
    await $(".league-race-view").first().waitFor();
    assert.equal(
      await $(".competition-highlights,.standings-split").count(),
      0,
    );
    await tab("Classement", "Standings").click();
    await table.locator("tbody tr").nth(17).waitFor();
    assert.deepEqual(await select("all"), season);
    await table.locator("a").first().click();
    await p.waitForURL(/\/clubs\/?\?.*id=t_/);
    await $("#club-profile-panel").waitFor();
    console.log("OK", width, lang);
    await p.close();
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(join(out, "review.json"), JSON.stringify(report, null, 2));
  await b.close();
}
