// Run against a Vega season with a featured match, shot data and season leaders.
// PLAYWRIGHT_CORE=... node tests/e2e/overview-review.e2e.mjs URL OUTPUT
// Regressions covered here: a pin lost after hovering the chart, wrong goal
// counts in the shot list, cross-team filtering, unreachable controls on a
// phone, and secondary panels stacking up on one long page.
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , url, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const log = { screens: [], issues: [], failed: [] };
try {
  for (const width of (process.env.WIDTHS || "1440,1024,390,320")
    .split(",")
    .map(Number)) {
    const mobile = width <= 640;
    const locale = process.env.LOCALE || "fr-FR";
    const p = await browser.newPage({
      locale,
      colorScheme: process.env.THEME || "dark",
      viewport: { width, height: mobile ? 844 : 960 },
      hasTouch: mobile,
      isMobile: mobile,
      timezoneId: "Europe/Paris",
    });
    p.setDefaultTimeout(11000);
    if (process.env.LOCALE)
      await p
        .context()
        .addCookies([{ name: "vega.lang", url, value: locale.split("-")[0] }]);
    p.on("pageerror", (err) =>
      log.issues.push({ width, message: err.message }),
    );
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /invalid hook|hydration|cannot update|each child|unique.*key|not recognized|TypeError:|ReferenceError:|RangeError:/i.test(
          m.text(),
        )
      )
        log.issues.push({ width, message: m.text().slice(0, 200) });
    });
    const shot = p.locator(".home-shot-hit");
    const reader = p.locator(".match-shot-reader");
    const current = () => reader.getAttribute("data-shot");
    const next = reader.locator('button[data-step="1"]');
    const drawer = p.locator("dialog.home-shot-log[open]");
    const segments = p.locator(".home-sections button");
    const moveAway = () => p.mouse.move(2, 2);
    const snap = async (name, full = true) => {
      if (full)
        await p.evaluate(async () => {
          // Bring offscreen, lazy-loaded crests into view for full-page evidence.
          const bottom = document.documentElement.scrollHeight;
          for (
            let top = 0;
            top < bottom;
            top += Math.max(1, window.innerHeight - 64)
          ) {
            window.scrollTo({ top, behavior: "instant" });
            await new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            );
          }
        });
      await moveAway();
      if (full)
        await p.evaluate(() =>
          window.scrollTo({ top: 0, behavior: "instant" }),
        );
      await p.waitForTimeout(190);
      const dims = await p.evaluate(() => [
        innerWidth,
        document.documentElement.scrollWidth,
        document.documentElement.scrollHeight,
      ]);
      // Use a tall mobile viewport for the long capture so the fixed navigation
      // sits at the bottom of the image. Interactions still run at phone height.
      const stretch = mobile && full && dims[2] > 844;
      if (stretch) await p.setViewportSize({ width, height: dims[2] });
      await p.screenshot({
        path: dir + "/" + name + "-" + width + ".png",
        fullPage: full,
        animations: "disabled",
      });
      if (stretch) await p.setViewportSize({ width, height: 844 });
      log.screens.push({ name, width, dims });
      assert(dims[1] <= width + 1, name + " overflows " + dims);
    };
    try {
      await p.goto(url, { waitUntil: "domcontentloaded", timeout: 50000 });
      await p
        .locator(".home-motw .home-score-value")
        .first()
        .waitFor({ timeout: 30000 });
      await p
        .getByRole("button", {
          name: /^Refuser$|^Reject$|^Reject all$|^Decline$/,
        })
        .first()
        .click({ timeout: 1000 })
        .catch(() => {});
      await p.evaluate(() => document.fonts.ready);
      await p
        .waitForLoadState("networkidle", { timeout: 5000 })
        .catch(() => {});
      await p.waitForTimeout(450);
      assert.equal(await p.locator(".home-motw .home-score-value").count(), 1);
      if (process.env.LOCALE)
        assert.equal(
          (await p.locator("html").getAttribute("lang")).split("-")[0],
          locale.split("-")[0],
        );
      await snap("overview");
      const recent = p.locator(".home-potw .home-potw-form li");
      if (await recent.count()) {
        assert.equal(
          await recent.locator("time[datetime]").count(),
          await recent.count(),
        );
        assert.equal(
          await p.locator(".home-potw .research-bookmark").count(),
          1,
        );
      }
      if (width >= 1024) {
        const summary = await p.locator(".home-potw").boundingBox();
        const charts = await Promise.all(
          [".home-trace", ".home-map"].map((s) => p.locator(s).boundingBox()),
        );
        if (!(await p.locator(".home-motw .phone-fold-toggle").isVisible()))
          assert(
            Math.abs(charts[0].y - charts[1].y) < 4,
            "match charts stacked",
          );
        if (summary)
          assert(
            Math.abs(
              summary.y - (await p.locator(".home-motw").boundingBox()).y,
            ) < 2,
            "weekly highlights stacked",
          );
      }
      const fold = p.locator(".home-motw .phone-fold-toggle");
      if (
        (await fold.isVisible()) &&
        (await fold.getAttribute("aria-expanded")) !== "true"
      )
        await fold.click();
      await shot.first().waitFor();
      const all = await shot.count();
      assert(all > 1);
      const before = await current();
      assert(before);
      if (mobile) await snap("detail");
      await next.click();
      await moveAway();
      const picked = await current();
      assert.notEqual(picked, before);
      const chart = p.locator(".home-xg-race");
      const active = p.locator(".home-shot-hit[aria-pressed=true]");
      assert.equal(await active.getAttribute("data-shot"), picked);
      await chart.focus();
      await p.keyboard.press("ArrowLeft");
      assert.equal(await current(), before);
      await chart.press("ArrowRight");
      assert.equal(await current(), picked);
      if (!mobile) {
        await chart.hover({ position: { x: 40, y: 30 } });
        await moveAway();
        assert.equal(await current(), picked);
      }
      await chart.click({ position: { x: 3, y: 9 } });
      await moveAway();
      assert.equal(await chart.getAttribute("aria-valuenow"), "1");
      await chart.press("End");
      assert.equal(
        await chart.getAttribute("aria-valuenow"),
        await chart.getAttribute("aria-valuemax"),
      );
      await shot.nth(1).focus();
      await p.keyboard.press("Enter");
      await next.focus();
      assert.equal(
        await current(),
        await shot.nth(1).getAttribute("data-shot"),
      );
      const filters = p.locator(
        ".home-motw-content figcaption .segmented-control button",
      );
      const goalCount = await p.locator(".home-shot-hit .is-goal").count();
      if (goalCount) {
        await filters.last().click();
        assert.equal(await shot.count(), goalCount);
        await filters.first().click();
      }
      await reader.locator("[aria-haspopup=dialog]").click();
      await drawer.waitFor();
      if (locale.startsWith("en"))
        assert.equal(await drawer.locator("h2").innerText(), "Shot log");
      const rows = drawer.locator("button[data-shot]");
      const entries = await rows.count();
      assert(entries >= all);
      const tabs = drawer.locator(".segmented-control button");
      await snap("shots", false);
      await tabs.nth(2).click();
      const home = await rows.count();
      await tabs.nth(3).click();
      const away = await rows.count();
      assert.equal(home + away, entries);
      if (goalCount) {
        await tabs.nth(1).click();
        assert((await rows.count()) >= goalCount);
      }
      await tabs.first().click();
      const pin = await rows.last().getAttribute("data-shot");
      await rows.last().click();
      assert.equal(await current(), pin);
      await reader.locator("[aria-haspopup=dialog]").click();
      await drawer.waitFor();
      await p.keyboard.press("Escape");
      await drawer.waitFor({ state: "detached" });
      assert.equal(await current(), pin);
      assert.equal(
        await reader
          .locator("[aria-haspopup=dialog]")
          .evaluate((el) => document.activeElement === el),
        true,
      );
      if (
        mobile &&
        (await fold.isVisible()) &&
        (await fold.getAttribute("aria-expanded")) === "true"
      )
        await fold.click();
      assert((await segments.count()) >= 3);
      for (const name of ["season", "players", "ballon", "race"]) {
        const btn = p.locator('.home-sections [data-home-view="' + name + '"]');
        if (!(await btn.count())) {
          assert.equal(name, "players");
          continue;
        }
        await btn.click();
        assert.equal(await btn.getAttribute("aria-pressed"), "true");
        assert.equal(
          await p.locator(".home-sections [aria-pressed=true]").count(),
          1,
        );
        assert.equal(
          (await p.locator(".home-season-scorers").count()) > 0,
          name === "season",
        );
        assert.equal(await current(), pin);
        if (name !== "race") await snap(name === "ballon" ? "award" : name);
      }
      await snap("race");
      if (!mobile) {
        const ticker = p.locator(".home-ticker");
        const left = await ticker.evaluate((x) => x.scrollLeft);
        const controls = p.locator(".ticker-controls button");
        if (
          (await controls.count()) &&
          (await ticker.evaluate((x) => x.scrollWidth > x.clientWidth + 10))
        ) {
          await (left > 5 ? controls.first() : controls.last()).click();
          await p.waitForFunction(
            (old) =>
              Math.abs(
                document.querySelector(".home-ticker").scrollLeft - old,
              ) > 3,
            left,
          );
        }
      }
      // The weekly player's bookmark belongs to the existing local list.
      const star = p.locator(".home-potw .research-bookmark");
      if (await star.count()) {
        const previous = await star.getAttribute("aria-pressed");
        for (const state of [previous === "false", previous === "true"]) {
          await star.click();
          await p
            .locator(
              '.home-potw .research-bookmark[aria-pressed="' + state + '"]',
            )
            .waitFor();
        }
      }
      const form = p.locator(".home-potw .phone-fold-toggle");
      if (mobile && (await form.isVisible())) {
        await form.click();
        await p.locator(".home-potw-stats").waitFor();
        await snap("player-week");
        await form.click();
        assert(!(await p.locator(".home-potw-stats").isVisible()));
      }
      console.log(
        width,
        all,
        "shots,",
        entries,
        "log rows,",
        goalCount,
        "mapped goals",
      );
    } catch (err) {
      console.log(width, String(err).slice(0, 290));
      log.failed.push({ width, message: String(err).slice(0, 400) });
      await p
        .screenshot({ path: dir + "/failed-" + width + ".png" })
        .catch(() => {});
    } finally {
      await p.close();
    }
  }
} finally {
  await browser.close();
  await writeFile(dir + "/workflow.json", JSON.stringify(log, null, 2));
}
console.log(
  log.screens.length,
  "screens,",
  log.issues.length,
  "console issues,",
  log.failed.length,
  "failures",
);
assert.deepEqual(log.failed, []);
assert.deepEqual(log.issues, []);
