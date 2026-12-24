// Arsenal—Real. Match the visible arrow directions, counts, matrix, links and player sheet to the recorded network.
// PLAYWRIGHT_CORE=... node tests/e2e/match-network-review.e2e.mjs ORIGIN OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, dir] = process.argv;
const matchUrl = new URL(
  "/matchs?season=2026%2F2027&focus=europe&id=m_2ATpSk&competition=l_0bfbkO&sourceSeason=2026%2F2027&from=calendar&day=2026-12-09&view=analyses#passes",
  origin,
);
const log = { screens: [], errors: [], widths: [] };
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
try {
  for (const width of (process.env.WIDTHS || "1440,1067,768,390,320")
    .split(",")
    .map(Number)) {
    const lang = process.env.LANG_CODE || "fr";
    const p = await browser.newPage({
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
    const g = $(".pn-team[data-side=home]");
    const a = "p_2siSV9",
      b = "p_4Rboah";
    const node = (scope, id) => scope.locator('[data-node="' + id + '"]');
    const lane = (scope, i, j) =>
      scope.locator('[data-from="' + i + '"][data-to="' + j + '"]');
    const expand = () => g.locator(".pn-expand").click();
    const modal = $("dialog.pn-dialog[open]");
    await node(g, a).waitFor();
    await $("[data-topic=passes][aria-pressed=true]").waitFor();
    await p.evaluate(() => document.fonts.ready);
    const center = async (sel) => {
      await sel.evaluate((el) => el.scrollIntoView({ block: "center" }));
      await p.mouse.move(1, 1);
    };
    await p.waitForFunction(() => {
      const box = document.querySelector(".pn-pitch")?.getBoundingClientRect();
      return box && box.y > 0 && box.y < window.innerHeight * 0.55;
    });
    const snapPanel = async (label) => {
      await p.evaluate(async () => {
        await document.fonts.ready;
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      await p.mouse.move(1, 1);
      // Keep the fixed navigation at the foot of the mobile gallery image.
      const viewport = p.viewportSize();
      if (width <= 640) {
        const height = await p.evaluate(
          () => document.documentElement.scrollHeight,
        );
        await p.setViewportSize({ width, height });
      }
      try {
        await snap(label, true);
      } finally {
        if (width <= 640) await p.setViewportSize(viewport);
      }
    };
    const teams = (side) => $('.pn-sides [data-team="' + side + '"]');
    const flow = (key) => g.locator('button[data-direction="' + key + '"]');
    assert.equal(await teams("home").getAttribute("aria-pressed"), "true");
    assert.equal(await $(".pn-team").count(), 1);
    // Initial profile is based on valid exchanges, excluding the self-loop.
    assert.match(await g.locator(".pn-reading").innerText(), /Magalh/);
    assert.equal(await g.locator("[data-metric=sent]").innerText(), "33");
    if (width <= 640) {
      const field = await g.locator(".pn-pitch").boundingBox();
      assert(field.height > field.width, "Portrait pitch for single team");
    }
    await snapPanel("overview");
    await center(g.locator(".pn-pitch"));
    assert.equal(await g.locator("[data-edge]").count(), 12);
    assert.equal(await g.locator("[data-node]").count(), 11);
    const noLists = async () =>
      assert.equal(
        await $(".pn-links,.pn-roster,[data-pair],[data-roster]").count(),
        0,
      );
    await noLists();
    const collisions = await $(".pn-pitch").evaluateAll((pitches) =>
      pitches.flatMap((pitch) => {
        const labels = Array.from(pitch.querySelectorAll(".pn-name"), (e) => ({
          text: e.textContent,
          box: e.getBoundingClientRect(),
        }));
        return labels.flatMap(({ text, box }, idx) =>
          labels
            .slice(idx + 1)
            .filter(
              ({ box: b }) =>
                b.left < box.right &&
                b.right > box.left &&
                b.top < box.bottom &&
                b.bottom > box.top,
            )
            .map((next) => [text, next.text]),
        );
      }),
    );
    assert.deepEqual(collisions, [], "overlapping names at " + width);
    const filter = $(".pn-block").getByRole("button", { name: /^6\s/ }).first();
    await filter.click();
    assert.equal(await g.locator("[data-edge]").count(), 6);
    await node(g, a).click();
    assert.equal(await $("dialog[open]").count(), 0);
    assert.equal(await g.locator("[data-from]").count(), 14);
    const check = async (scope, left, right) => {
      assert.equal(await lane(scope, a, b).textContent(), "3");
      assert.equal(await lane(scope, b, a).textContent(), "8");
      assert.equal(await lane(scope, a, b).getAttribute("data-flow"), left);
      assert.equal(await lane(scope, b, a).getAttribute("data-flow"), right);
    };
    await check(g, "out", "in");
    await noLists();
    await center(g.locator(".pn-pitch"));
    await snap("network");
    await node(g, b).focus();
    await p.keyboard.press("Enter");
    await check(g, "in", "out");
    await expand();
    await modal.waitFor();
    await check(modal, "in", "out");
    await node(modal, a).click();
    await check(modal, "out", "in");
    await noLists();
    await snap("expanded");
    await p.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await check(g, "out", "in");
    await g.locator(".pn-clear").click();
    assert.equal(await g.locator("[data-from]").count(), 0);
    await $(".pn-block").getByRole("button", { name: /^12\s/ }).first().click();
    // Two transparent hit areas overlap here. The nearest painted link
    // must win for both real pointer events and taps.
    const crossroads = await g
      .locator('[data-edge*="' + a + '"][data-edge*="' + b + '"]')
      .evaluate((line) => {
        const mid = line
          .getPointAtLength(line.getTotalLength() / 2)
          .matrixTransform(line.getScreenCTM());
        return [mid.x, mid.y];
      });
    if (width <= 640) await p.touchscreen.tap(...crossroads);
    else await p.mouse.click(...crossroads);
    assert.equal(await lane(g, a, b).count(), 1);
    assert.equal(await lane(g, b, a).count(), 1);
    await g.locator(".pn-clear").click();
    // Pick a real SVG edge via the keyboard, then check the corresponding matrix.
    await g.locator('[data-edge*="' + a + '"][data-edge*="' + b + '"]').focus();
    await p.keyboard.press("Space");
    assert.equal(await g.locator("[data-from]").count(), 2);
    await noLists();
    assert.match(await g.locator(".pn-selected").innerText(), /Konsa/);
    assert.match(await g.locator(".pn-selected").innerText(), /Magalh/);
    await center(g.locator(".pn-pitch"));
    await snap("pair");
    await g.locator(".pn-toggle").click();
    const matrix = g.locator(".pn-matrix");
    await matrix.waitFor();
    const cell = (i, j) =>
      matrix.locator('[data-sender="' + i + '"] [data-target="' + j + '"]');
    assert.equal(await cell(a, b).innerText(), "3");
    assert.equal(await cell(b, a).innerText(), "8");
    assert.equal(
      await matrix
        .locator('[data-sender="' + a + '"] [data-total]')
        .innerText(),
      "33",
    );
    // The raw 210 contains one Ødegaard → Ødegaard record. Only real
    // exchanges between two distinct players belong on the pitch and grid.
    assert.equal(await matrix.locator("[data-grand]").innerText(), "209");
    await center(matrix);
    await snap("matrix");
    await cell(a, "p_36Bxcp").click();
    await g.locator(".pn-toggle").click();
    assert.equal(await lane(g, a, "p_36Bxcp").textContent(), "7");
    assert.equal(await lane(g, "p_36Bxcp", a).textContent(), "5");
    await g.locator(".pn-clear").click();
    await node(g, b).focus();
    await p.keyboard.press("Enter");
    await check(g, "in", "out");
    await p.keyboard.press("Escape");
    assert.equal(await g.locator("[data-from]").count(), 0);
    await node(g, b).click();
    await g.locator(".pn-pitch").click({ position: { x: 10, y: 15 } });
    assert.equal(await g.locator("[data-from]").count(), 0);
    await node(g, b).click();
    await g.locator(".pn-player-open").first().click();
    await $(".player-performance").first().waitFor();
    await p.keyboard.press("Escape");
    await $("dialog[open]").first().waitFor({ state: "hidden" });
    assert.equal(await $(".pn-team[data-side=away] [data-from]").count(), 0);
    const rice = "p_36Bxcp";
    await node(g, rice).click();
    assert.equal(await g.locator("[data-metric=sent]").innerText(), "30");
    assert.equal(await g.locator("[data-metric=received]").innerText(), "30");
    assert.equal(await g.locator("[data-metric=partners]").innerText(), "9");
    assert.match(await g.locator(".pn-share").innerText(), /28[.,]7\s*%/);
    await snapPanel("rice");
    for (const [direction, from, to, count] of [
      ["out", rice, a, "5"],
      ["in", a, rice, "7"],
    ]) {
      await flow(direction).click();
      assert.equal(await g.locator("[data-from]").count(), 9);
      assert.equal(await lane(g, from, to).textContent(), count);
      assert.equal(await lane(g, to, from).count(), 0);
      assert.equal(await flow(direction).getAttribute("aria-pressed"), "true");
      if (direction === "in") await snapPanel("received");
    }
    await expand();
    await modal.waitFor();
    assert.equal(await lane(modal, rice, a).count(), 0);
    assert.equal(await lane(modal, a, rice).textContent(), "7");
    await p.keyboard.press("Escape");
    await modal.waitFor({ state: "hidden" });
    await flow("both").click();
    await g.locator(".pn-partner").first().click();
    assert.equal(await lane(g, rice, a).textContent(), "5");
    assert.equal(await lane(g, a, rice).textContent(), "7");
    assert.equal(await g.locator(".pn-pair-share").count(), 2);
    assert.match(
      await g.locator(".pn-pair-share").first().innerText(),
      /16[.,]7\s*%/,
    );
    assert.match(
      await g.locator(".pn-pair-share").last().innerText(),
      /21[.,]2\s*%/,
    );
    await snapPanel("duo");
    await g.locator(".pn-toggle").click();
    await snapPanel("table");
    await g.locator(".pn-toggle").click();
    await teams("away").click();
    assert.equal(await $(".pn-team[data-side=away]").count(), 1);
    assert.match(await $(".pn-tools").first().innerText(), /403/);
    assert.match(await $(".pn-reading").innerText(), /Huijsen/);
    await snapPanel("away");
    await teams("both").click();
    assert.equal(await $(".pn-team").count(), 2);
    assert.equal(await $(".pn-reading").count(), 0);
    await noLists();
    await snapPanel("compare");
    await teams("home").click();
    await g.locator(".pn-isolate").click();
    assert.equal(await node(g, a).getAttribute("aria-pressed"), "true");
    await g.locator(".pn-clear").click();
    assert.equal(await g.locator("[data-from]").count(), 0);
    console.log("OK", width, lang);
    log.widths.push(width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await browser.close();
}
