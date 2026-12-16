// Exercise a finished match from the calendar. The default game is the
// gallery's Arsenal–Real Madrid fixture (28 shots, 6 goals, 2–3 at the break).
// PLAYWRIGHT_CORE=... node tests/e2e/match-summary-review.e2e.mjs ORIGIN OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, dir] = process.argv;
const matchUrl = new URL(
  "/matchs?season=2026%2F2027&focus=europe&id=m_2ATpSk&competition=l_0bfbkO&sourceSeason=2026%2F2027&from=calendar&day=2026-12-09",
  origin,
);
const log = { screens: [], errors: [], widths: [] };
await mkdir(dir, { recursive: true });
const b = await chromium.launch();
try {
  for (const width of (process.env.WIDTHS || "1440,1067,768,390,320")
    .split(",")
    .map(Number)) {
    const lang = process.env.LANG_CODE || "fr";
    const p = await b.newPage({
      locale: lang,
      timezoneId: "Europe/Paris",
      colorScheme: process.env.THEME || "dark",
      viewport: { width, height: width > 640 ? 960 : 844 },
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
      { lang, theme: process.env.THEME || "dark" },
    );
    p.on("pageerror", (err) => log.errors.push([width, err.message]));
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydration|React error|unique.*key|TypeError|ReferenceError/i.test(
          m.text(),
        )
      )
        log.errors.push([width, m.text().slice(0, 200)]);
    });
    p.setDefaultTimeout(12500);
    const $ = (s) => p.locator(s);
    const snap = async (name, fullPage = false) => {
      const file = `${name}-${width}.png`;
      assert(
        await p.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
        `page overflow ${width} ${name}`,
      );
      await p.screenshot({
        path: join(dir, file),
        fullPage,
        animations: "disabled",
      });
      log.screens.push(file);
    };
    await p.goto(matchUrl.href, { waitUntil: "domcontentloaded" });
    await $(".consent button").last().click();
    await $(".ms-log [data-shot]").nth(27).waitFor({ state: "attached" });
    await $(".ms-grade-row").first().waitFor({ state: "attached" });
    await $(".ms-goals [data-change]").first().waitFor();
    assert.equal(
      await $(".ms-replay,.ma-profile,.ms-details[open]").count(),
      0,
    );
    await p.evaluate(() => document.fonts.ready);
    assert.equal(await $(".ms-goals [data-shot]").count(), 6);
    await $(".ms-pitch [data-shot]").nth(27).waitFor({ state: "attached" });
    assert.equal(await $(".ms-pitch [data-shot]").count(), 28);
    assert.equal(await $(".ms-curve [data-shot]").count(), 28);
    assert.equal(await $(".match-view-tabs [role=tab]").count(), 6);
    assert.equal(await $(".ms-summary .ms-jumps").count(), 0);
    assert.match(
      (await $(".scoreboard-main").innerText()).replace(/\s/g, ""),
      /2–4/,
    );
    assert.match((await $(".ms-banner").innerText()).replace(/\s/g, ""), /2–3/);
    assert.equal(await $(".ms-chart-select").inputValue(), "vega");
    const vega = await $(".ms-legend").innerText();
    assert.match(vega, /1[.,]38/);
    assert.match(vega, /2[.,]36/);
    // The pair of maps, chart, stats and breakdown must describe the same chances.
    const pitches = $(".ms-map .ms-pitch");
    assert.equal(await pitches.count(), 2);
    assert.equal(
      await pitches.first().getAttribute("viewBox"),
      await pitches.last().getAttribute("viewBox"),
    );
    for (const [side, n] of [
      ["home", 17],
      ["away", 11],
    ]) {
      assert.equal(
        await $(`[data-club-side=` + side + `] .ms-pitch [data-shot]`).count(),
        n,
      );
    }
    assert.equal(await $(".ms-shot-readout").count(), 1);
    assert.equal(await $(".ms-pitch [data-target=true]").count(), 8);
    await $(".ms-stats [data-stat='field_tilt']").waitFor();
    assert.match(
      await $(".ms-stats [data-stat='ppda']").innerText(),
      /11[.,]2/,
    );
    const openPlay = await $(
      ".ms-origins [data-situation='RegularPlay']",
    ).innerText();
    assert.match(openPlay, /1[.,]15/);
    assert.match(openPlay, /1[.,]06/);
    assert.match(
      await $(".ms-origins [data-situation='FromCorner']").innerText(),
      /1[.,]30/,
    );
    await $(".ms-standouts [data-vaep]").first().waitFor();
    const offensive = await $(".ms-standouts").innerText();
    await $(".ms-standouts button[data-value=defensive]").click();
    assert.notEqual(await $(".ms-standouts").innerText(), offensive);
    await $(".ms-standouts button[data-value=offensive]").click();
    await $(".ms-standouts [data-vaep]").first().click();
    await $("dialog[open]").first().waitFor();
    await p.keyboard.press("Escape");
    await $("dialog[open]").first().waitFor({ state: "hidden" });
    await $(".ms-pressure svg[data-pressure]").waitFor();
    await $(".ms-control [data-cell]").first().waitFor();
    assert.equal(await $(".ms-control [data-cell]").count(), 48);
    await $(".ms-control [data-cell]").nth(9).click();
    assert.equal(
      await $(".ms-control [data-cell]").nth(9).getAttribute("aria-pressed"),
      "true",
    );
    const stats = await $(".ms-stats [data-stat='expected_goals']").innerText();
    assert.match(stats, /1[.,]38/);
    assert.match(stats, /2[.,]36/);
    await $(".ms-chart-select").selectOption("xg");
    const total = await $(".ms-legend").innerText();
    assert.match(total, /2[.,]11/);
    assert.match(total, /2[.,]75/);
    assert.match(
      await $(".ms-stats [data-stat='expected_goals']").innerText(),
      /2[.,]75/,
    );
    await $(".ms-chart-select").selectOption("vega");
    const pick = async (from, idx) => {
      const node = $(from + " [data-shot]").nth(idx);
      const id = await node.getAttribute("data-shot");
      await node.click();
      for (const target of [".ms-log", ".ms-pitch", ".ms-curve"]) {
        const selected = $(target + " [data-shot][aria-pressed=true]");
        assert.equal(
          await selected.getAttribute("data-shot"),
          id,
          `selection in ${target} @ ${width}`,
        );
      }
      return id;
    };
    await $(".ms-control [data-cell]").nth(9).click();
    await $(".ms-control [data-cell]").nth(9).blur();
    await pick(".ms-goals", 3);
    assert.equal(await $(".ms-pressure .ms-spell b").innerText(), "18′");
    await $(".ms-pressure svg[data-pressure]").press("ArrowRight");
    assert.equal(await $(".ms-pressure .ms-spell b").innerText(), "19′");
    await $(".ms-pressure svg[data-pressure]").press("Escape");
    assert.equal(await $(".ms-pressure .ms-spell b").innerText(), "18′");
    const change = await $(".ms-swing").innerText();
    assert.match(change, /60\s*%?\s*→\s*83\s*%/);
    assert.match(await $(".ms-shot-readout").first().innerText(), /0[.,]150/);
    assert.match(await $(".ms-shot-readout").first().innerText(), /Mbapp/);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.mouse.move(1, 1);
    await snap("summary", true);
    await snap("top");
    await $(".ms-period [data-period=FirstHalf]").click();
    assert.equal(await $(".ms-log [data-shot]").count(), 12);
    assert.match(await $(".ms-legend").innerText(), /0[.,]55/);
    assert.match(await $(".ms-legend").innerText(), /0[.,]65/);
    assert.equal(await $(".ms-stats [data-stat='ppda']").count(), 0);
    await $(".ms-period [data-period=SecondHalf]").click();
    assert.equal(await $(".ms-log [data-shot]").count(), 16);
    assert.equal(
      await $(".ms-stats [data-stat=total_shots] b").last().innerText(),
      "6",
    );
    assert.equal(
      await $(".ms-stats [data-stat=ShotsOnTarget] b").last().innerText(),
      "2",
    );
    assert.equal(await $(".ms-pitch [data-target=true]").count(), 2);
    assert.equal(await $(".ms-goals [data-shot]").count(), 6);
    await pick(".ms-goals", 5);
    await p.evaluate(() => window.scrollTo(0, 0));
    await snap("second", true);
    await pick(".ms-goals", 0);
    assert.equal(await $(".ms-log [data-shot]").count(), 28);
    await pick(".ms-pitch", 0);
    await pick(".ms-curve", 1);
    if (await $(".ms-video summary").count()) {
      await $(".ms-video summary").click();
      await $(".ms-video[open]").waitFor();
      await $(".ms-video summary").click();
    }
    await $(".ms-details summary").click();
    await pick(".ms-log", 0);
    await $(".ms-log-toggle").click();
    assert.equal(
      await $(".ms-log-toggle").getAttribute("aria-expanded"),
      "true",
    );
    await $(".ms-log-toggle").click();
    const all = await $(".ms-grade-row").count();
    assert(all > 20);
    for (const team of ["home", "away"]) {
      await $(`.ms-grades [data-team="${team}"]`).click();
      const n = await $(".ms-grade-row").count();
      assert(n > 0 && n < all);
    }
    await $(".ms-grades [data-team=all]").click();
    assert.equal(await $(".ms-grade-row").count(), all);
    await $(".ms-grades .ms-grade-row button").first().click();
    await $("dialog[open]").first().waitFor();
    await $(".player-performance").first().waitFor();
    if (width === 1440 || width === 390) {
      await snap("player");
    }
    await p.keyboard.press("Escape");
    await $("dialog[open]").first().waitFor({ state: "hidden" });
    await $(".ms-details summary").click();
    await $(".ms-network").click();
    await p.waitForURL((u) => u.searchParams.get("view") === "analyses");
    await $(".ms-matrix td[data-actual]").waitFor();
    await $(".ma-profile [data-stat='field_tilt']").waitFor();
    assert.equal(await $(".ms-summary").count(), 0);
    const analysis = await $(".ma-profile").innerText();
    assert.match(analysis, /72\s*%/);
    assert.match(analysis, /28\s*%/);
    const pressing = await $(".ma-analyses").innerText();
    assert.match(pressing, /11[.,]2/);
    assert.match(pressing, /38[.,]3/);
    assert.match(analysis, /0[.,]081/);
    assert.match(analysis, /0[.,]214/);
    const replay = await $(".ms-replay").innerText();
    assert.match(replay, /1–2/);
    assert.match(replay, /11[.,]8\s*%/);
    assert.match(replay, /3[.,]1\s*%/);
    assert.match(replay, /62\s*%/);
    assert.equal(await $(".ms-matrix td").count(), 36);
    assert.match(await $(".ms-matrix td[data-actual]").innerText(), /3[.,]1/);
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.mouse.move(1, 1);
    await snap("replay", true);
    // Match-wide totals must survive removing a situation and resetting. A
    // partial replay must not label its remaining goals as the final score.
    const corners = $('[data-situation="FromCorner"]');
    assert.match(await corners.innerText(), /1[.,]30/);
    await corners.locator('[role="button"]').last().focus();
    await $(".ma-attempt-list").waitFor();
    assert.equal(await $(".ma-attempt-list [data-minute='47']").count(), 3);
    assert.match(await $(".ma-attempt-list").innerText(), /Bellingham/);
    await p.keyboard.press("Escape");
    await corners.locator("input").uncheck();
    const filtered = await $(".ma-profile [data-stat=vega]").innerText();
    assert.match(filtered, /1[.,]28/);
    assert.match(filtered, /1[.,]06/);
    const chances = await $(".ma-outcomes").innerText();
    assert.match(chances, /41\s*%/);
    assert.match(chances, /30\s*%/);
    assert.match(await $(".ms-replay output").innerText(), /1–3/);
    await $('[data-situation="SetPiece"] input').uncheck();
    assert.equal(
      await $('[data-situation="RegularPlay"] input').isDisabled(),
      true,
    );
    await $(".ma-reset").click();
    assert.match(await $(".ma-outcomes").innerText(), /62\s*%/);
    assert.match(await $(".ms-replay output").innerText(), /2–4/);
    await $(".ms-matrix td button").first().click();
    assert.match(await $(".ms-replay output").innerText(), /0–0/);
    await $(".ms-matrix td[data-actual] button").click();
    assert.match(await $(".ms-replay output").innerText(), /2–4/);
    await $(".match-view-tabs button[id$='-overview']").click();
    await $(".ms-log [data-shot]").nth(27).waitFor({ state: "attached" });
    if (width === 1440 || width === 390) {
      await $(".ms-odds").click();
      await $(".match-flow-card [data-chart=win-probability]").waitFor();
      await p.evaluate(() => window.scrollTo(0, 0));
      await snap("probability");
      await p.keyboard.press("Escape");
      await $(".ms-chart-select").selectOption("xg");
      await $(".ms-curve").waitFor();
      assert.equal(await $(".ms-chart-select").inputValue(), "xg");
      await $(".ms-pressure header button").click();
      await $(".match-flow-card svg").first().waitFor();
      await p.keyboard.press("Escape");
      await $(".ms-curve").waitFor();
      if (width === 1440) {
        await $(".ms-fixture-toggle").click();
        await $("[data-match-strip]").waitFor();
        await $(".ms-fixture-toggle").click();
      }
      await $(".ms-banner [data-match-picker]").click();
      await $("dialog[open]").first().waitFor();
      await p.keyboard.press("Escape");
      await $("dialog[open]").first().waitFor({ state: "hidden" });
      await $(".ms-details summary").click();
      await $(".match-kpis").waitFor();
      await $(".ms-details summary").click();
    }
    console.log("OK", width, lang);
    log.widths.push(width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await b.close();
}
