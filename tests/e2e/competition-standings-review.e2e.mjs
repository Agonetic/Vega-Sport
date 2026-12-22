// Review Ligue 1 selection, venue filters, analytical sorting and navigation.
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
    const table = $(".league-table").first();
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
    const rows = table.locator("tbody tr");
    await rows.nth(17).waitFor();
    await $(".ls-place").nth(17).waitFor();
    await $(".ls-history circle").first().waitFor();
    assert.equal(await $(".ls-games tbody tr").count(), 12);
    const season = await rows.allTextContents();
    const id = await rows.first().getAttribute("data-id");
    const selected = async () => $(".ls-detail").getAttribute("data-id");
    assert.equal(await selected(), id);
    const activeTab = async (key) => {
      const nav = $(".edition-tools .segmented-control");
      const active = nav.locator('[aria-pressed="true"]');
      assert.equal(await active.count(), 1);
      const index = ["standings", "matches", "projection", "players"].indexOf(
        key,
      );
      assert.equal(
        await nav.locator("button").nth(index).getAttribute("aria-pressed"),
        "true",
      );
      const positions = await nav
        .locator("button")
        .evaluateAll((buttons) =>
          buttons.map((b) => b.getBoundingClientRect().top),
        );
      const compact = width <= 650 && positions.length > 4;
      assert.equal(new Set(positions).size, compact ? 2 : 1);
      if (compact) {
        assert.equal(positions[0], positions[2]);
        assert.equal(positions[3], positions.at(-1));
        assert.ok(positions[3] > positions[2]);
      }
      assert.ok(await nav.evaluate((n) => n.scrollWidth <= n.clientWidth + 1));
    };
    await activeTab("standings");
    await snap("standings");
    await rows.nth(1).locator("button").click();
    assert.equal(await selected(), await rows.nth(1).getAttribute("data-id"));
    await snap("second");
    await rows.first().locator("button").click();
    for (const key of ["home", "away", "all"]) {
      await $(`.ls-filter [data-split="${key}"]`).click();
      await $(`.league-table[data-split="${key}"]`).waitFor();
      assert.equal(await rows.count(), 18);
      assert.equal(await selected(), id);
      if (key === "home") await snap("home");
      if (key !== "all")
        assert.notDeepEqual(await rows.allTextContents(), season);
    }
    assert.deepEqual(await rows.allTextContents(), season);
    const chooseOrder = async (key) => {
      const trigger = $(".ls-sort .home-settings-segment");
      await trigger.click();
      await $(`.ls-sort dialog[open] [data-value="${key}"]`).click();
      await $(".ls-sort dialog").waitFor({ state: "hidden" });
      assert.equal(await trigger.getAttribute("data-value"), key);
    };
    for (const key of ["xpts", "gap"]) {
      await chooseOrder(key);
      const scores = await rows.evaluateAll(
        (rs, k) => rs.map((r) => Number(r.dataset[k])),
        key,
      );
      assert.ok(scores.every(Number.isFinite) && scores[0] > scores.at(-1));
      assert.deepEqual(
        scores,
        scores.slice().sort((a, b) => b - a),
      );
      if (key === "xpts") await snap("xpts");
    }
    await chooseOrder("points");
    const tab = (fr, en) =>
      $(".edition-tools")
        .getByRole("button", { name: lang === "fr" ? fr : en, exact: true })
        .first();
    await tab("Matchs", "Matches").click();
    await $('[data-competition-view="matches"] .matchday-current .match-row')
      .first()
      .waitFor();
    assert.equal(await $(".league-table,.season-projection-view").count(), 0);
    await activeTab("matches");
    await tab("Projection", "Projection").click();
    await $(".season-projection-view").first().waitFor();
    assert.equal(await $(".matchday-schedule,.league-table").count(), 0);
    await activeTab("projection");
    await tab("Joueurs", "Players").click();
    await $(".league-race-view").first().waitFor();
    assert.equal(await $(".matchday-schedule,.league-table").count(), 0);
    await activeTab("players");
    await tab("Classement", "Standings").click();
    await table.locator("tbody tr").nth(17).waitFor();
    assert.deepEqual(await rows.allTextContents(), season);
    await activeTab("standings");
    await $(".ls-detail a").first().click();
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
