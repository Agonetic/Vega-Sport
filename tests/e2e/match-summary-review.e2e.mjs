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
    const videoTitle = p.getByText(/^(Résumé vidéo|Video highlights)$/);
    const play = p.getByRole("button", {
      name: /Lire le résumé vidéo sur YouTube|Play match highlights on YouTube/,
    });
    await $(".ms-story [data-shot]").nth(27).waitFor({ state: "attached" });
    // A single, always-visible video poster replaces both disclosures.
    assert.equal(
      await $(".ms-video, .ms-details, .ms-log, .ms-grades").count(),
      0,
    );
    await play.waitFor();
    assert.equal(await videoTitle.count(), 1);
    assert.equal(await play.locator("xpath=ancestor::details").count(), 0);
    assert.equal(await $("iframe[src*='youtube']").count(), 0);
    await $(".ms-story [data-plot=probability]").waitFor();
    await $(".ms-baseline [data-scenario=replay]").waitFor();
    await $(".ms-compare [data-metric=xt]").first().waitFor();
    await p.evaluate(() => document.fonts.ready);
    assert.equal(
      await $(
        ".ms-replay,.ma-profile,.ms-deck,.ms-jumps,.ms-standouts,.ms-trends",
      ).count(),
      0,
    );
    assert.equal(await $(".match-view-tabs [role=tab]").count(), 6);
    assert.match(
      (await $(".scoreboard-main").innerText()).replace(/\s/g, ""),
      /2–4/,
    );
    assert.match((await $(".ms-banner").innerText()).replace(/\s/g, ""), /2–3/);
    assert.equal(await $(".ms-story [data-goal=true]").count(), 6);
    assert.equal(await $(".ms-story [data-shot]").count(), 28);
    assert.equal(await $(".ms-story [data-plot]").count(), 1);
    assert.equal(await $(".ms-focus .ms-pitch").count(), 1);
    assert.match(await $(".ms-focus").innerText(), /Bellingham/);
    assert.match(await $(".ms-burst").innerText(), /1[.,]30/);
    assert.match(await $(".ms-burst").innerText(), /55\s*%/);
    assert.match(await $(".ms-swing").innerText(), /65\s*%?\s*→\s*89\s*%/);
    assert.match(await $(".ms-compare").innerText(), /0[.,]98/);
    assert.match(
      await $(".ms-compare [data-side=home] [data-metric=xt]").innerText(),
      /1[.,]29/,
    );
    assert.match(
      await $(".ms-compare [data-side=away] [data-metric=perShot]").innerText(),
      /0[.,]214|0[.,]21/,
    );
    assert.match(
      await $(".ms-baseline [data-scenario=start]").innerText(),
      /34\s*%/,
    );
    assert.match(
      await $(".ms-baseline [data-scenario=replay]").innerText(),
      /62\s*%/,
    );
    assert.match(
      await $(".ms-baseline [data-scenario=without]").innerText(),
      /47′/,
    );
    assert.match(
      await $(".ms-baseline [data-scenario=without] b").last().innerText(),
      /28\s*%/,
    );
    await $(".ms-open-areas").click();
    await $(".ms-control [data-cell]").first().waitFor();
    assert.equal(await $("dialog[open] h2").count(), 1);
    assert.equal(await $(".ms-control [data-cell]").count(), 48);
    await $(".ms-control [data-cell]").nth(9).click();
    assert.equal(
      await $(".ms-control [data-cell]").nth(9).getAttribute("aria-pressed"),
      "true",
    );
    await p.keyboard.press("Escape");
    // Two different shots at 47' must remain independently navigable.
    await $(".ms-focus [data-step=prev]").click();
    assert.match(await $(".ms-focus").innerText(), /Huijsen/);
    assert.equal(await $(".ms-swing").count(), 0);
    await $(".ms-focus [data-step=next]").click();
    await $(".ms-focus .ms-shooter").click();
    await $(".player-performance").first().waitFor();
    if (width === 1440 || width === 390) await snap("player");
    await p.keyboard.press("Escape");
    await $("dialog[open]").first().waitFor({ state: "hidden" });
    const pick = async (from, idx) => {
      const node = $(from + " [data-shot]").nth(idx);
      const id = await node.getAttribute("data-shot");
      await node.click();
      for (const query of [
        ".ms-story [data-shot][aria-pressed=true]",
        ".ms-focus[data-shot]",
      ]) {
        assert.equal(
          await $(query).getAttribute("data-shot"),
          id,
          query + " at " + width,
        );
      }
    };
    // Load the lazy poster before capturing the entire page.
    await play.scrollIntoViewIfNeeded();
    await play.locator("img").evaluate((image) => image.decode());
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.mouse.move(1, 1);
    await p.evaluate(() => document.activeElement?.blur());
    await $("[data-analysis-link]").nth(3).waitFor();
    await snap("summary", true);
    await snap("top");
    await pick(".ms-story", 6);
    assert.match(
      await $(".ms-baseline [data-scenario=without]").innerText(),
      /18′/,
    );
    assert.match(
      await $(".ms-baseline [data-scenario=without] b").last().innerText(),
      /59\s*%/,
    );
    assert.match(await $(".ms-swing").innerText(), /60\s*%?\s*→\s*83\s*%/);
    assert.match(await $(".ms-focus").innerText(), /Mbapp/);
    await $(".ms-chart-select").selectOption("vega");
    await $(".ms-story [data-plot=vega]").waitFor();
    assert.match(await $(".ms-plot-key").innerText(), /2[.,]36/);
    await $(".ms-chart-select").selectOption("xg");
    assert.match(await $(".ms-plot-key").innerText(), /2[.,]75/);
    await $(".ms-chart-select").selectOption("momentum");
    await $(".ms-story [data-plot=momentum]").waitFor();
    await $(".ms-chart-select").selectOption("vega");
    await $(".ms-period [data-period=FirstHalf]").click();
    assert.equal(await $(".ms-story [data-shot]").count(), 12);
    assert.match(await $(".ms-plot-key").innerText(), /0[.,]55/);
    await $(".ms-period [data-period=SecondHalf]").click();
    assert.equal(await $(".ms-story [data-shot]").count(), 16);
    assert.match(await $(".ms-plot-key").innerText(), /1[.,]71/);
    assert.match(await $(".ms-focus").innerText(), /Bellingham/);
    await p.evaluate(() => window.scrollTo(0, 0));
    assert.match(await $(".ms-burst").innerText(), /76\s*%/);
    if (lang === "fr")
      assert.match(await $(".ms-burst").innerText(), /période/);
    if (lang === "en") assert.match(await $(".ms-burst").innerText(), /period/);
    await snap("second", true);
    if (width === 1440) {
      await $(".ms-chart-select").selectOption("momentum");
      await $(".ms-scrub").hover({ position: { x: 1, y: 13 } });
      assert.match(await $(".ms-plot-key strong").innerText(), /^46′/);
      await $(".ms-chart-select").selectOption("vega");
    }
    await $(".ms-period [data-period=all]").click();
    await pick(".ms-story", 0);
    await play.scrollIntoViewIfNeeded();
    await snap("video");
    // Verify click-to-play without streaming the broadcaster's content.
    await p.route("https://www.youtube-nocookie.com/embed/**", (r) =>
      r.fulfill({ contentType: "text/html", body: "" }),
    );
    await play.click();
    await $("iframe[src*='youtube-nocookie.com/embed/']").waitFor();
    assert.equal(await videoTitle.count(), 1);
    await $(".ms-network").click();
    await p.waitForURL((u) => u.searchParams.get("view") === "analyses");
    // « Tournants » opens first; the chances are one tap away.
    await $("[data-turns]").waitFor();
    await $('.ma-topics [data-topic="chances"]').click();
    await $(".ma-likely [data-score]").first().waitFor();
    await $(".ma-profile [data-stat='field_tilt']").waitFor();
    assert.equal(await $(".ms-summary").count(), 0);
    const analysis = await $(".ma-profile").innerText();
    assert.match(analysis, /72\s*%/);
    assert.match(analysis, /28\s*%/);
    await $("[data-topic=impact]").click();
    await $(".ma-analyses[data-current-topic=impact]").waitFor();
    await $(".mx-switch button").last().click();
    const pressing = await $(".ma-analyses").innerText();
    assert.match(pressing, /11[.,]2/);
    assert.match(pressing, /38[.,]3/);
    assert.match(analysis, /0[.,]081/);
    assert.match(analysis, /0[.,]214/);
    await $("[data-topic=chances]").click();
    await $('[data-layer="raw"]').click();
    await $('[data-layer="raw"][aria-pressed=true]').waitFor();
    const replay = await $(".ms-replay").innerText();
    assert.match(replay, /1–2/);
    assert.match(replay, /11[.,]8\s*%/);
    assert.match(replay, /3[.,]1\s*%/);
    assert.match(replay, /62\s*%/);
    assert.equal(await $(".ma-review input[type=checkbox]").count(), 0);
    assert.equal(
      await $(".ma-likely [data-score]").first().getAttribute("data-score"),
      "1–2",
    );
    assert.match(await $(".ma-highlight").innerText(), /55\s*%/);
    if (lang === "fr") {
      assert.match(await $(".ma-profile").innerText(), /Dans le jeu/);
      assert.doesNotMatch(await $(".ma-profile").innerText(), /Jeu placé/);
    }
    await p.evaluate(() => window.scrollTo(0, 0));
    await p.mouse.move(1, 1);
    await snap("replay", true);
    // Match-wide totals must survive removing a situation and resetting. A
    // partial replay must not label its remaining goals as the final score.
    const corners = $('[data-situation="FromCorner"]');
    assert.match(await corners.innerText(), /1[.,]30/);
    const total = corners.getByRole("button").last();
    await total.focus();
    await $(".ma-attempt-list").waitFor();
    assert.equal(await $(".ma-attempt-list [data-minute='47']").count(), 3);
    assert.match(await $(".ma-attempt-list").innerText(), /Bellingham/);
    await p.keyboard.press("Escape");
    await $(".ma-attempt-list").waitFor({ state: "hidden" });
    if (width <= 640) {
      await total.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await total.tap();
      await $(".ma-attempt-list").waitFor();
      await p.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.match(await $(".ma-attempt-list").innerText(), /Bellingham/);
      await total.tap();
      await $(".ma-attempt-list").waitFor({ state: "hidden" });
    }
    const filter = $(".ma-filter [aria-haspopup=dialog]");
    await filter.click();
    await $(".ma-filter dialog[open]").waitFor();
    await snap("filter");
    await $('[data-remove="FromCorner"]').click();
    assert.equal(await $(".ma-filter dialog[open]").count(), 0);
    assert.equal(await $(".ma-profile [data-stat=field_tilt]").count(), 0);
    const filtered = await $(".ma-profile [data-stat=vega]").innerText();
    assert.match(filtered, /1[.,]28/);
    assert.match(filtered, /1[.,]06/);
    const chances = await $(".ma-outcomes").innerText();
    assert.match(chances, /41\s*%/);
    assert.match(chances, /30\s*%/);
    assert.match(await $(".ms-replay output").innerText(), /1–3/);
    await filter.click();
    await $('[data-remove="SetPiece"]').click();
    await filter.click();
    assert.equal(await $('[data-remove="RegularPlay"]').isDisabled(), true);
    await $('[data-only="FromCorner"]').click();
    assert.match(
      await $(".ma-profile [data-stat=vega]").innerText(),
      /1[.,]30/,
    );
    assert.match(await $(".ms-replay output").innerText(), /1–1/);
    await filter.click();
    await $('[data-only="SetPiece"]').click();
    assert.match(await $(".ms-replay output").innerText(), /0–0/);
    assert.doesNotMatch(await $(".ma-review").innerText(), /NaN|Infinity/);
    await $(".ma-reset").click();
    assert.match(await $(".ma-outcomes").innerText(), /62\s*%/);
    assert.match(await $(".ms-replay output").innerText(), /2–4/);
    await $(".ma-matrix-toggle").click();
    assert.equal(await $(".ms-matrix td").count(), 36);
    assert.match(await $(".ms-matrix td[data-actual]").innerText(), /3[.,]1/);
    await $(".ms-matrix td button").first().click();
    assert.match(await $(".ms-replay output").innerText(), /0–0/);
    await $(".ms-matrix td[data-actual] button").click();
    assert.match(await $(".ms-replay output").innerText(), /2–4/);
    await $(".match-view-tabs button[id$='-overview']").click();
    await $(".ms-story [data-shot]").nth(27).waitFor({ state: "attached" });
    if (width === 1440 || width === 390) {
      await $(".ms-story [data-plot=probability]").waitFor();
      await $(".ms-odds").click();
      await $(".match-flow-card [data-chart=win-probability]").waitFor();
      await snap("probability");
      await p.keyboard.press("Escape");
      await $(".ms-chart-select").selectOption("momentum");
      await $(".ms-odds").click();
      await $(".match-flow-card svg").first().waitFor();
      await p.keyboard.press("Escape");
      if (width === 1440) {
        await $(".ms-fixture-toggle").click();
        await $("[data-match-strip]").waitFor();
        await $(".ms-fixture-toggle").click();
      }
      await $(".ms-banner [data-match-picker]").click();
      await $("dialog[open]").first().waitFor();
      await p.keyboard.press("Escape");
      await $("dialog[open]").first().waitFor({ state: "hidden" });
      await play.waitFor();
      assert.equal(await videoTitle.count(), 1);
    }
    // A missing highlight should leave no empty video section or journal.
    if (width === 1440 && lang === "fr") {
      const unavailable = [
        "momentum",
        "players/display",
        "advanced",
        "heatmaps",
        "highlights",
      ];
      const endpoint = (url) =>
        new URL(url).pathname.split("/api/matches/m_2ATpSk/")[1];
      await p.route(
        (url) => unavailable.includes(endpoint(url)),
        (r) => r.fulfill({ status: 404, json: { error: "unavailable" } }),
      );
      // The replay can be ready before the independently loaded highlights.
      // Observe all simulated failures before asserting the fallback UI.
      await Promise.all([
        ...unavailable.map((name) =>
          p.waitForResponse(
            (response) =>
              endpoint(response.url()) === name && response.status() === 404,
          ),
        ),
        p.goto(matchUrl.href, { waitUntil: "domcontentloaded" }),
      ]);
      await $(".ms-baseline [data-scenario=without]").waitFor();
      await $(".ms-story [data-shot]").nth(27).waitFor({ state: "attached" });
      assert.equal(await videoTitle.count(), 0);
      assert.equal(await $(".ms-details, .ms-video").count(), 0);
      assert.equal(
        await $(
          ".ms-open-areas,.ms-clubs [data-metric=xt],.ms-story option[value=momentum]",
        ).count(),
        0,
      );
      assert.equal(await $(".ms-story [data-shot]").count(), 28);
      await pick(".ms-story", 6);
      await snap("archived", true);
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
