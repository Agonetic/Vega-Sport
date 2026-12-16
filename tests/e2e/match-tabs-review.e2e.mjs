// Exercise a finished match from the calendar. The default game is the
// gallery's Arsenal–Real Madrid fixture (28 shots, 6 goals, 2–3 at the break).
// PLAYWRIGHT_CORE=... node tests/e2e/match-tabs-review.e2e.mjs ORIGIN OUT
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
    const tab = (view) => $('button[role=tab][id$="-' + view + '"]');
    const capture = async (name) => {
      await p.evaluate(async () => {
        await document.fonts.ready;
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      await p.mouse.move(1, 1);
      assert.equal(await $(".ms-banner").count(), 1);
      await snap(name, true);
    };
    await $(".ms-story [data-shot]").nth(27).waitFor({ state: "attached" });
    await $(".ms-baseline").first().waitFor();
    await $("[data-analysis-link]").nth(3).waitFor();
    assert.equal(await $("[data-analysis-link]").count(), 4);
    // Each preview must open its own analysis and preserve the calendar and
    // fixture on Back. No jump into an unrelated panel while data is loading.
    for (const key of ["chances", "passes", "impact", "zones"]) {
      const link = $('[data-analysis-link="' + key + '"]');
      const target = new URL(await link.getAttribute("href"), p.url());
      for (const [k, v] of matchUrl.searchParams)
        assert.equal(target.searchParams.get(k), v);
      assert.equal(target.hash, "#" + key);
      await link.click();
      await p.waitForURL(target.href);
      await $('.ma-analyses[data-current-topic="' + key + '"]').waitFor();
      assert.equal(await $("[data-topic][aria-pressed=true]").count(), 1);
      assert.equal(
        await $(".ms-replay:visible").count(),
        key === "chances" ? 1 : 0,
      );
      if (key === "passes") {
        // The summary features the busiest pair across both clubs. Follow
        // that exact connection even when the visiting team owns it.
        await $(".pn-team[data-side=away] .pn-exchange").waitFor();
        const pair = await $(".pn-exchange button").allTextContents();
        assert.match(pair.join(" "), /Cucurella/);
        assert.match(pair.join(" "), /Huijsen/);
        assert.match(await $(".pn-share").first().innerText(), /24\s*\/\s*403/);
        await $(".pn-clear").click();
        assert.equal(
          await $(".pn-team[data-side=away] [data-node]").count(),
          11,
        );
        assert.equal(await $(".pn-exchange").count(), 0);
      }
      if (key === "impact") {
        await $(".mx-impact [data-point]").nth(28).waitFor();
        await $(".mx-switch button").last().click();
        await $(".ma-impact [data-value-player]").nth(9).waitFor();
        assert.match(await $(".ma-impact").innerText(), /Mbappé/);
        const firstName = $(".ma-impact [data-value-player] b").first();
        assert(
          await firstName.evaluate((el) => el.scrollWidth <= el.clientWidth),
          "clipped leader",
        );
      }
      if (key === "zones") {
        await $(".mx-zones [data-cell]").nth(47).waitFor();
        await $(".mx-switch button").last().click();
        const breakdown = $(".ma-territory");
        await breakdown.nth(1).waitFor();
        assert.match(await breakdown.first().innerText(), /761/);
        assert.match(await breakdown.last().innerText(), /742/);
        assert.equal(await $(".ma-lanes b").count(), 6);
      }
      if (key === "impact" || key === "zones") await capture(key);
      if (key === "zones") {
        const home = $(".ma-zone[data-side=home]");
        const previous = await home.locator(".ma-territory").innerText();
        await home.locator(".select-pill button").first().click();
        await $(".select-pill-option[aria-pressed=false]:visible")
          .first()
          .click();
        assert.notEqual(
          await home.locator(".ma-territory").innerText(),
          previous,
        );
      }
      await p.goBack();
      await $(".ms-story").waitFor();
    }
    await tab("lineups").click();
    await $("[data-lineup-metric=xg]").click();
    await $("[data-player-metric=xg]").first().waitFor();
    assert.match(
      await $("[data-player-metric=xg]").first().innerText(),
      /\d[.,]\d\d/,
    );
    await $(".match-lineups-view [data-marker]").nth(21).waitFor();
    await capture("lineups");
    // All numbers and names must be legible even with 22 starters on a phone.
    assert(
      await $("[data-lineup-pitch]").evaluate((el) => {
        const pitch = el.getBoundingClientRect();
        return (
          pitch.left >= 0 && pitch.right <= document.documentElement.clientWidth
        );
      }),
      "clipped pitch",
    );
    const overlaps = await $("[data-marker]").evaluateAll((nodes) => {
      const collisions = [];
      for (const a of nodes)
        for (const b of nodes) {
          if (a === b) continue;
          const badge = a
            .querySelector("[data-player-metric]")
            ?.getBoundingClientRect();
          const label = b.children[1]?.getBoundingClientRect();
          if (
            badge &&
            label &&
            Math.min(badge.right, label.right) >
              Math.max(badge.left, label.left) &&
            Math.min(badge.bottom, label.bottom) >
              Math.max(badge.top, label.top)
          )
            collisions.push([
              a.getAttribute("aria-label"),
              b.getAttribute("aria-label"),
            ]);
        }
      return collisions;
    });
    assert.deepEqual(overlaps, []);
    for (const metric of ["xa", "passes", "grade"]) {
      await $('[data-lineup-metric="' + metric + '"]').click();
      if (metric === "grade")
        assert.equal(await $("[data-player-metric]").count(), 0);
      else
        await $('[data-player-metric="' + metric + '"]')
          .first()
          .waitFor();
    }
    await $("[data-lineup-view=players]").click();
    await $(".match-lineups-view table tbody tr").nth(21).waitFor();
    await capture("roster");
    assert.equal(new URL(p.url()).searchParams.get("view"), "players");
    await $(".match-lineups-view input[type=search]").fill("Mbappe");
    assert.equal(await $(".match-lineups-view table tbody tr").count(), 1);
    await tab("stats").click();
    await $(".ms-quality").waitFor();
    assert.match(await $(".ms-quality").innerText(), /1[.,]38/);
    await capture("stats");
    await $(".stats-board-head button").last().click();
    await p.waitForFunction(() =>
      /1[.,]71/.test(document.querySelector(".ms-quality")?.innerText),
    );
    await tab("standings").click();
    await $("[data-table-scope=all]").waitFor();
    const clubs = $(".standings-table [data-match-team]");
    assert.equal(await clubs.count(), 2);
    const count = await $(".standings-table tbody tr").count();
    assert(count <= 11 && count >= 5);
    await capture("standings");
    await $("[data-table-scope=all]").click();
    assert.equal(await $(".standings-table tbody tr").count(), 36);
    assert.equal(await clubs.count(), 2);
    await tab("context").click();
    await $(".ms-kickoff").waitFor();
    assert.match(await $(".ms-kickoff").innerText(), /41\s*%/);
    await $(".context-team").first().waitFor();
    await capture("context");
    log.widths.push(width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await b.close();
}
