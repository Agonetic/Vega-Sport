// Match studio against the public match API. The default game is the
// gallery's Arsenal–Real Madrid fixture (28 shots, 6 goals).
// PLAYWRIGHT_CORE=... node tests/e2e/match-analysis-review.e2e.mjs ORIGIN OUT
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
    if (width === 1440 || width === 390) {
      // A cold replay link must not start with the regular result page's HTML.
      const replay = new URL(matchUrl);
      replay.searchParams.set("view", "analyses");
      replay.searchParams.set("rewind", "1");
      const response = await p.goto(replay.href, {
        waitUntil: "domcontentloaded",
      });
      assert.doesNotMatch(
        await response.text(),
        /<title>[^<]*2[–-]4|class="ms-banner/,
      );
      await $(".vx-replay [data-score-now]").waitFor();
      assert.equal(await $(".vx-replay [data-score-now]").innerText(), "0–0");
      assert.doesNotMatch(await p.title(), /2–4/);
    }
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
    await tab("analyses").click();
    const topic = async (value) => {
      await $('[data-topic="' + value + '"]').click();
      await $('.ma-analyses[data-current-topic="' + value + '"]').waitFor();
    };
    const click = async (selector) => {
      await $(selector).first().click();
      if (/^\[data-(layer|span|outcome|metric)/.test(selector))
        await $(selector + '[aria-pressed="true"]')
          .first()
          .waitFor();
    };
    // Aggregate pressing alone must not qualify as a working event feed.
    await topic("pressing");
    await $(".mx-press section[data-club=home] [data-event]").first().waitFor();
    assert.deepEqual(await $(".mx-press .mx-kind b").allTextContents(), ["52", "34", "9", "9"]);
    await capture("press-home");
    await click(".mx-press [data-team=away]");
    await $(".mx-press section[data-club=away]").waitFor();
    assert.equal(await $(".mx-defence [data-event]").count(), 55);
    await capture("press-away");
    // A chain with three attempts can only produce a single goal.
    await topic("chances");
    await $('[data-layer="possessions"]').waitFor();
    await click('[data-layer="possessions"]');
    assert.deepEqual(await $('[data-stat="possessions"] b').allTextContents(), [
      "14",
      "9",
    ]);
    await capture("possessions");
    await click('[data-layer="shots"]');
    assert.equal(await $(".vx-half").count(), 2);
    assert.deepEqual(await $(".vx-zones [data-total]").allTextContents(), [
      "17",
      "11",
    ]);
    await capture("shots");
    await click('[data-outcome="goals"]');
    assert.deepEqual(await $(".vx-zones [data-total]").allTextContents(), [
      "2",
      "4",
    ]);
    await click('[data-zone="six"]');
    await $(".vx-shot-list button").first().waitFor();
    const download = p.waitForEvent("download");
    await click('[data-export="zones"]');
    await (await download).saveAs(join(dir, "shots-" + width + ".csv"));
    await click(".vx-shot-list button");
    await p.waitForURL(/finish=.+#sequences/);
    const finish = new URL(p.url()).searchParams.get("finish");
    await $('[data-finish="' + finish + '"][aria-pressed="true"]').waitFor();
    await topic("chances");
    await click('[data-layer="shots"]');
    await click('[data-outcome="all"]');
    await $(".vx-clock select").first().selectOption("draw");
    await p.waitForURL(/period=draw/);
    await $(".vx-zones [data-total]")
      .first()
      .getByText("0", { exact: true })
      .or($(".vx-zones [data-total]").first().filter({ hasText: /^0$/ }))
      .first()
      .waitFor();
    assert.deepEqual(await $(".vx-zones [data-total]").allTextContents(), [
      "0",
      "1",
    ]);
    await topic("sequences");
    await $("[data-finish]").first().waitFor();
    assert.equal(await $("[data-finish]").count(), 1);
    await $(".vx-clock select").first().selectOption("second");
    await click('[data-layer="noShot"]');
    await $("[data-attack]").first().waitFor();
    await capture("without");
    await topic("pressing");
    await $("[data-press-xg]").waitFor();
    await capture("recoveries");
    await topic("zones");
    await click('[data-layer="danger"]');
    await capture("threat");
    await topic("passes");
    await click('[data-layer="progress"]');
    await $(".vx-links tr").nth(1).waitFor();
    const period = await $(".vx-clock select option:checked").innerText();
    assert.ok((await $(".pn-window").first().innerText()).includes(period));
    await capture("progress");
    await topic("impact");
    await $(".vx-value").waitFor();
    await capture("value");
    await topic("momentum");
    await click('[data-span="5"]');
    await click('[data-metric="xt"]');
    await capture("momentum");
    await $(".vx-clock select").first().selectOption("custom");
    await $(".vx-clock input[type=range]").last().press("ArrowLeft");
    await $(".vx-clock select").first().selectOption("all");
    await topic("models");
    await $(".vx-models").waitFor();
    await capture("models");
    await click("[data-rewind]");
    await $(".vx-replay").waitFor();
    assert.equal(await $(".ms-banner").count(), 0);
    const score = () => $(".vx-replay [data-score-now]").innerText();
    assert.equal(await score(), "0–0");
    assert.doesNotMatch(
      await $(".vx-replay").innerText(),
      /Bellingham|2–4|47:29/,
    );
    assert.doesNotMatch(await p.title(), /2–4/);
    await click('[data-jump="15"]');
    assert.equal(await score(), "1–2");
    await snap("replay", true);
    await click('[data-jump="-15"]');
    assert.equal(await score(), "0–0");
    for (let i = 0; i < 3; i++) await click('[data-jump="15"]');
    assert.equal(await score(), "2–4");
    assert.match(await $(".vx-replay .vx-log").innerText(), /45\+2:29/);
    await $(".vx-replay .mx-warning").waitFor();
    await click("[data-return]");
    await $(".ma-analyses").waitFor();
    await p.goto(
      new URL(
        "/matchs?season=2026%2F2027&focus=europe&id=m_19J23x&view=context",
        origin,
      ).href,
    );
    if (process.env.PRIVATE_FORECAST_TRIAL === "1") {
      await $(".vx-models [data-models]").nth(2).waitFor();
      assert.equal(await $(".vx-models [data-models]").count(), 3);
    }
    await click("[data-prices]");
    for (const [i, n] of ["2.20", "3.00", "3.50"].entries())
      await $(".vx-inputs input").nth(i).fill(n);
    assert.match(
      await $(".vx-models .vx-table").first().innerText(),
      /42[.,]3/,
    );
    await $(".vx-models").scrollIntoViewIfNeeded();
    await snap("market");
    log.widths.push(width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await b.close();
}
