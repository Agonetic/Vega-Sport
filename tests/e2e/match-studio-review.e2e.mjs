// Match studio with locally prepared Opta event windows. The default game is the
// gallery's Arsenal–Real Madrid fixture (28 shots, 6 goals).
// PLAYWRIGHT_CORE=... node tests/e2e/match-studio-review.e2e.mjs ORIGIN OUT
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
    await tab("analyses").click();
    const topic = async (value) => {
      await $('[data-topic="' + value + '"]').click();
      await $('.ma-analyses[data-current-topic="' + value + '"]').waitFor();
    };
    // Shared view rotates the away coordinates once and reconciles the 48 cells.
    await topic("zones");
    assert.equal(await $("[data-cell]").count(), 48);
    assert.deepEqual(await $(".mx-cell-totals b").allTextContents(), [
      "11",
      "38",
    ]);
    await capture("zones");
    await $('[data-cell="0"]').click();
    assert.deepEqual(await $(".mx-cell-totals b").allTextContents(), [
      "3",
      "2",
    ]);
    await $(".mx-switch button").last().click();
    await $(".ma-zone").first().waitFor();
    await topic("impact");
    await $(".mx-impact [data-point]").nth(28).waitFor();
    assert.match(await $(".mx-impact aside").innerText(), /Tzolis/);
    await capture("impact");
    const mbappe = $('[data-point="p_217YMB"]');
    await mbappe.focus();
    await p.keyboard.press("Enter");
    assert.match(await $(".mx-impact aside").innerText(), /Mbappé/);
    assert.match(await $(".mx-impact aside").innerText(), /2[.,]03/);
    await $(".mx-impact .select-pill button").first().click();
    await $('.select-pill-option[data-value="p_2siSV9"]').click();
    assert.match(await $(".mx-impact aside").innerText(), /[−-]0[.,]23/);
    await topic("pressing");
    await $(".mx-press [data-event]").first().waitFor();
    assert.match(await $(".mx-press").innerText(), /11[.,]17/);
    assert.match(await $(".mx-press").innerText(), /38[.,]29/);
    await capture("pressing");
    await $(".mx-press [data-team=away]").click();
    // Two interventions by the same player are almost on top of each other.
    await $(".mx-press .mx-picked .select-pill button").first().click();
    await $('.select-pill-option[data-value="0"]').click();
    assert.equal(
      await $('.mx-press [data-event="0"]').getAttribute("aria-pressed"),
      "true",
    );
    await $('.mx-kind [data-kind="recovery"]').click();
    await $(".mx-press [data-event]").first().click();
    assert.match(await $(".mx-press").innerText(), /0:33/);
    await topic("sequences");
    await $(".mx-sequences [data-finish]").first().waitFor();
    assert.equal(await $(".mx-sequences [data-finish]").count(), 28);
    await $('.mx-sequences [data-finish="3007496913"]').click();
    assert.match(await $(".mx-sequences").innerText(), /Bellingham/);
    assert.match(await $(".mx-sequences").innerText(), /Güler/);
    assert.match(await $(".mx-sequences").innerText(), /47:29/);
    await capture("corner");
    await $('.mx-sequences [data-finish="3007464983"]').click();
    assert.match(await $(".mx-sequences").innerText(), /Mbappé/);
    assert.match(await $(".mx-sequences").innerText(), /Diomande/);
    assert((await $(".mx-sequences [data-pass]").count()) >= 7);
    await capture("sequences");
    await $(".mx-play").click();
    await $('.mx-steps button:nth-child(2)[aria-pressed="true"]').waitFor();
    await $(".mx-play").click();
    await $(".mx-steps button").nth(2).click();
    assert.match(await $(".mx-stepper").innerText(), /Diomande/);
    await $(".mx-stepper button").last().click();
    assert.match(await $(".mx-stepper").innerText(), /Bellingham/);
    assert.equal(await $(".mx-play").getAttribute("aria-pressed"), "false");
    await $(".mx-sequences [data-team=home]").click();
    assert.equal(await $(".mx-sequences [data-finish]").count(), 17);
    await p.reload();
    await $(".mx-sequences [data-finish]").first().waitFor();
    await p.route("**/local-sequences/*.json", (route) =>
      route.fulfill({ json: { shots: [] } }),
    );
    await p.reload();
    await $(".mx-sequence-fallback").waitFor();
    assert.equal(await $("[data-pass]").count(), 0);
    await capture("fallback");
    log.widths.push(width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await b.close();
}
