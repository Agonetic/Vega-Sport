// Run against an Agonetic season with a featured match, shot data and season leaders.
// PLAYWRIGHT_CORE=... node tests/e2e/overview-review.e2e.mjs URL OUTPUT
// Set EXPECT_LOGIN=1 on an account-enabled build to check the signed-out
// header, login page and return URL. No credentials are entered.
// EXPECT_AWARD=1 additionally exercises the open standings and personal list
// against a season with a published award or fallback ranking.
// Regressions covered here: a pin lost after hovering the chart, wrong goal
// counts in the shot list, cross-team filtering, unreachable controls on a
// phone, and overview content hidden behind a section picker.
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
        /invalid hook|hydration|Minified React error|cannot update|each child|unique.*key|not recognized|TypeError:|ReferenceError:|RangeError:/i.test(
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
      // Let the browser paint every deferred panel in the long capture.
      // Keep all interactions and overflow checks at the original height.
      const viewport = p.viewportSize();
      // Fit the content, leaving the footer outside the expanded viewport.
      // Including it would add blank space via the workspace's minimum height.
      const content = full && (await p.locator(".home-bento").boundingBox());
      // Leave space for the fixed bottom navigation on touch screens.
      const paintHeight = content
        ? Math.ceil(content.y + content.height + (mobile ? 100 : 0))
        : dims[2];
      const stretch = full && paintHeight > viewport.height;
      if (stretch) {
        await p.setViewportSize({ width, height: paintHeight });
        await p.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve)),
            ),
        );
      }
      await p.screenshot({
        path: dir + "/" + name + "-" + width + ".png",
        fullPage: full,
        animations: "disabled",
      });
      if (stretch) await p.setViewportSize(viewport);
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
        .click({ timeout: 4500 })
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
      // All of the independent panels must be visible before any selection.
      assert.equal(
        await p.locator(".home-sections, [data-home-view]").count(),
        0,
      );
      const panels = [
        ".home-race",
        ".home-next",
        ".home-finishing",
        ".home-season-scorers",
        ".home-week-list",
        ".home-bdo, .home-award",
      ];
      const assertPanels = async () => {
        for (const selector of panels) {
          const panel = p.locator(selector).first();
          await panel.scrollIntoViewIfNeeded();
          assert(await panel.isVisible(), selector + " is hidden");
        }
      };
      await assertPanels();
      // Only panel wrappers belong in the grid. A visible style node can
      // occupy an entire column, stretching the page by thousands of pixels.
      assert.equal(
        await p.locator(".home-bento style:visible").count(),
        0,
        "an Overview stylesheet is taking up layout space",
      );
      if (
        width >= 760 &&
        (await p.locator(".home-span-5 > .home-finishing").count())
      ) {
        const [finishing, scorers] = await Promise.all(
          [".home-finishing", ".home-season-scorers"].map((s) =>
            p.locator(s).boundingBox(),
          ),
        );
        assert(
          Math.abs(finishing.y - scorers.y) < 2,
          "season leaderboards stacked",
        );
      }
      await snap("overview");
      // Guard the layout of the approved #01, including the initially visible phone plots.
      for (const selector of [
        ".home-trace",
        ".home-map",
        ".home-potw-stats",
        ".home-leaders-head",
        ".home-race-table-head",
        ".home-award img",
      ]) {
        const part = p.locator(selector).first();
        await part.scrollIntoViewIfNeeded({ timeout: 2000 });
        assert(await part.isVisible(), selector + " missing on first load");
      }
      const award = p.locator(".home-award");
      assert(
        await award
          .locator("img")
          .evaluate((img) => img.complete && img.naturalWidth > 0),
      );
      assert(
        (await award.boundingBox()).y <
          (await p.locator("#home-also").boundingBox()).y,
      );
      const cards = p.locator(".home-standouts > li");
      if (width >= 1130 && (await cards.count()) >= 3) {
        const y = await cards.evaluateAll((items) =>
          items.slice(0, 3).map((item) => item.getBoundingClientRect().top),
        );
        assert(
          Math.max(...y) - Math.min(...y) < 2,
          "standouts should be in three columns",
        );
      }
      // Overview uses the same search and optional account controls as the site.
      const actions = p.locator(".topbar-actions");
      assert.equal(
        await actions.locator(".topbar-page-actions > *").count(),
        0,
      );
      assert.equal(await actions.locator(".home-following").count(), 0);
      if (mobile) {
        const title = p.locator(".topbar-title");
        if (
          (await title.isVisible()) &&
          (await title.evaluate((el) => Number(getComputedStyle(el).opacity))) >
            0
        ) {
          const box = await title.boundingBox();
          const bounds = await actions.boundingBox();
          assert(
            box.x + box.width <= bounds.x,
            "header controls overlap the condensed page title",
          );
        }
      }
      const search = actions.locator(
        mobile ? ".topbar-search" : ".global-search input",
      );
      await search.click();
      const input = mobile ? p.locator(".search-sheet input") : search;
      await input.waitFor();
      assert(await input.evaluate((el) => document.activeElement === el));
      await p.keyboard.press("Escape");
      if (mobile)
        await p.locator(".search-sheet").waitFor({ state: "detached" });
      else await input.blur();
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
      if (mobile) {
        const pitch = await p.locator(".home-map").boundingBox();
        const trace = await p.locator(".home-trace").boundingBox();
        assert(
          pitch.width > width * 0.84 && pitch.y >= trace.y + trace.height - 1,
          "match plots must use the phone width",
        );
        assert(
          (await p.locator(".home-race-plot").boundingBox()).width >
            width * 0.84,
        );
        assert(
          (await p.locator(".home-standouts li").first().boundingBox()).width >
            width * 0.84,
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
      // Per-card controls stay independent and preserve the pinned shot.
      const leagues = p.locator(".home-race .home-tabs-scroll button");
      if ((await leagues.count()) > 1) {
        const original = await leagues.evaluateAll((nodes) =>
          nodes.findIndex((n) => n.getAttribute("aria-pressed") === "true"),
        );
        const other = leagues.nth(original === 0 ? 1 : 0);
        await other.click();
        assert.equal(await other.getAttribute("aria-pressed"), "true");
        await leagues.nth(original).click();
      }
      const leaders = p.locator(".home-season-scorers");
      const goals = await leaders.getAttribute("aria-label");
      const metrics = leaders.locator(".segmented-control button");
      await metrics.last().click();
      assert.notEqual(await leaders.getAttribute("aria-label"), goals);
      await metrics.first().click();
      await assertPanels();
      assert.equal(await current(), pin);
      await snap("detail");
      // The carousel arrows sit beside the season filters, including on phones.
      {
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
      if (process.env.EXPECT_LOGIN === "1") {
        const login = actions.locator("a.account-entry-out");
        await login.waitFor({ state: "visible" });
        assert(await login.getAttribute("aria-label"));
        const overview = new URL(p.url());
        await login.click();
        await p.locator('input[name="email"]').waitFor({ state: "visible" });
        const target = new URL(p.url());
        assert.equal(target.origin, overview.origin);
        assert.equal(target.pathname.replace(/\/$/, ""), "/connexion");
        assert.equal(
          target.searchParams.get("next") || "/",
          overview.pathname + overview.search,
        );
        await snap("login", false);
      }
      if (process.env.EXPECT_AWARD === "1") {
        const open = new URL(url);
        open.searchParams.set("ballondor", "ouvert");
        await p.goto(open.href, { waitUntil: "domcontentloaded" });
        await p.locator(".home-bdo .home-podium").waitFor();
        assert.equal(await p.locator(".home-pod").count(), 3);
        const follow = p.locator('.home-star[aria-pressed="false"]');
        await follow.click();
        await p.locator(".home-list-row").first().waitFor();
        await snap("award");
        await p.locator('.home-star[aria-pressed="true"]').click();
        await p.locator(".home-list").waitFor({ state: "detached" });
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
