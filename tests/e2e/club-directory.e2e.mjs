// node tests/e2e/club-directory.e2e.mjs [origin] [screenshots directory]
// Exercise the European cohort, the complete directory and the route into a club.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, webkit, devices } = require(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [
  ,
  ,
  root = "http://127.0.0.1:3294",
  dir = "dashboard/outputs/club13/e2e",
] = process.argv;
const url = new URL(
  "/clubs?season=2026%2F2027&focus=europe&clubsView=explore",
  root,
);
await mkdir(dir, { recursive: true });

for (const width of [1440, 390, 320]) {
  const mobile = width < 600;
  const browser = await (mobile ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : {}),
      viewport: { width, height: mobile ? 844 : 960 },
      locale: "fr",
      colorScheme: mobile ? "light" : "dark",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    await page.addInitScript(() =>
      localStorage.setItem(
        "vega.consent.v1",
        JSON.stringify({ measurement: false, at: new Date().toISOString() }),
      ),
    );
    const el = (s) => page.locator(s);
    const click = (node) => (mobile ? node.tap() : node.click());
    const board = el(".club-board");
    const rows = board.locator(".rb-pick");
    const profile = board.locator(".rb-profile");
    const wheel = board.locator(".club-wheel g[role=button]");
    const save = async (name) => {
      const overflow = await el(
        "html,main,.club-board,.rb-table,.rb-detail,.club-directory-toolbar,.filter-rail",
      ).evaluateAll((nodes) =>
        nodes
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.className || n.tagName),
      );
      assert.deepEqual(overflow, []);
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".png",
        scale: "css",
        animations: "disabled",
      });
    };
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await wheel.nth(11).waitFor();
    await board
      .locator(".rb-score")
      .filter({ hasText: /\d/ })
      .first()
      .waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.deepEqual(
      await el(".filter-rail .home-settings-segment").allInnerTexts(),
      ["Pays", "Compétition", "2026/2027"],
    );
    assert.equal(await wheel.count(), 12);
    await save("clubs");
    const original = await rows.first().innerText();
    const name = await rows
      .nth(1)
      .locator(".rb-name")
      .evaluate((n) => n.firstChild.textContent);
    await click(rows.nth(1));
    await profile.filter({ hasText: name }).waitFor();
    await click(wheel.nth(6).locator("path").last());
    assert.equal(await wheel.nth(6).getAttribute("aria-pressed"), "true");
    assert.match(await board.locator(".rb-tools[aria-live]").innerText(), /%/);
    await save("percentiles");
    if (mobile) await click(board.locator(".rb-return"));
    await click(board.locator(".rb-pager button").last());
    assert.notEqual(await rows.first().innerText(), original);
    const column = board.locator("th").filter({ hasText: "xGA" });
    for (const direction of ["ascending", "descending"]) {
      await click(column.locator("button"));
      assert.equal(await column.getAttribute("aria-sort"), direction);
    }
    await el(".club-directory-search input").fill("arsenal");
    await rows.nth(1).waitFor({ state: "detached" });
    await profile.filter({ hasText: /Arsenal/ }).waitFor();
    await click(el(".filter-reset-button"));
    await rows.nth(1).waitFor();
    await click(board.locator(".rb-pills button").last());
    await el(".club-directory-grid .competition-card").first().waitFor();
    await click(el(".club-scope .rb-pills button").first());
    await wheel.first().waitFor();
    await click(el(".club-directory-select .home-settings-segment"));
    await click(el("dialog button").filter({ hasText: "France" }).last());
    await profile.filter({ hasText: "Ligue 1" }).waitFor();
    const club = new URL(
      await profile.getAttribute("href"),
      root,
    ).searchParams.get("id");
    assert.match(club, /^t_/);
    await click(profile);
    await page.waitForURL((u) => u.searchParams.get("id") === club);
    await el(".team-page").waitFor();
    assert.equal(await el(".club-directory-toolbar").count(), 0);
    assert.deepEqual(errors, []);
    console.log("PASS club directory", width, club);
  } finally {
    await browser.close();
  }
}
