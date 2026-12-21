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
    const search = el(".club-directory-search input");
    const scope = board.locator(".rb-pills button");
    const checkProfile = async () => {
      await board.locator(".club-expected").first().waitFor();
      const recent = board.locator(".club-recent a");
      await recent.first().waitFor();
      assert.equal(await recent.count(), 5);
      const ids = await recent.evaluateAll((links) =>
        links.map((link) => new URL(link.href).searchParams.get("id")),
      );
      assert.equal(new Set(ids).size, 5);
      assert.ok(ids.every((id) => /^m_/.test(id)));
      assert.match(await board.locator(".club-expected").innerText(), /xPts/);
      await wheel.first().waitFor();
    };
    // Read the unfiltered total from the same pager, including French digit grouping.
    const waitForAllClubs = async (firstPage) => {
      await page.waitForFunction((firstPage) => {
        const range = document.querySelector(
          ".club-board .rb-pager span",
        )?.textContent;
        if (!range?.includes("/")) return false;
        const [start, total] = range.split("/");
        return (
          Number(total.replace(/\D/g, "")) > 1000 &&
          (parseInt(start, 10) === 1) === firstPage
        );
      }, firstPage);
      await rows.first().waitFor();
      assert.equal(await el(".club-directory-grid").count(), 0);
    };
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
    await checkProfile();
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
    await checkProfile();
    await save("percentiles");
    if (mobile) await click(board.locator(".rb-return"));
    await click(board.locator(".rb-pager button").last());
    assert.notEqual(await rows.first().innerText(), original);
    const column = board.locator(".rb-table th").filter({ hasText: "xGA" });
    for (const direction of ["ascending", "descending"]) {
      await click(column.locator("button"));
      assert.equal(await column.getAttribute("aria-sort"), direction);
    }
    await search.fill("arsenal");
    await rows.nth(1).waitFor({ state: "detached" });
    await profile.filter({ hasText: /Arsenal/ }).waitFor();
    await click(el(".filter-reset-button"));
    await rows.nth(1).waitFor();
    await click(scope.filter({ hasText: /^Tous$/ }));
    await waitForAllClubs(true);
    const firstClub = await rows.first().innerText();
    await click(board.locator(".rb-pager button").last());
    await waitForAllClubs(false);
    assert.notEqual(await rows.first().innerText(), firstClub);
    const secondName = await rows
      .nth(1)
      .locator(".rb-name")
      .evaluate((n) => n.firstChild.textContent);
    await click(rows.nth(1));
    await profile.filter({ hasText: secondName }).waitFor();
    if (mobile) await click(board.locator(".rb-return"));

    await search.fill("Anderlecht");
    const anderlecht = rows.filter({ hasText: /RSC Anderlecht/i });
    await click(anderlecht);
    await profile.filter({ hasText: /RSC Anderlecht/i }).waitFor();
    await checkProfile();
    assert.equal(await el(".club-directory-grid").count(), 0);
    await save("anderlecht");
    if (mobile) await click(board.locator(".rb-return"));
    // A search outside the European cohort must clear on the first click.
    await click(scope.filter({ hasText: /Top 7/ }));
    await board
      .locator('.rb-pills button[aria-pressed="true"]')
      .filter({ hasText: /Top 7/ })
      .waitFor();
    await wheel.nth(11).waitFor();
    await checkProfile();
    assert.equal(await search.inputValue(), "");
    assert.equal(await el(".club-directory-grid").count(), 0);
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
