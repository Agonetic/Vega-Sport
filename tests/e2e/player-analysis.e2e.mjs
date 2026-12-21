// Run with the same arguments as player-profile.e2e.mjs. Uses the real public
// Barcelona 2026/27 fixture. Fail on stale selections, JS errors or page overflow.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
const [, , url, dir] = process.argv;
const engine = process.env.ENGINE || "webkit";
const pw = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const browser = await pw[engine].launch();
await mkdir(dir, { recursive: true });
try {
  for (const width of (process.env.WIDTHS || "390,1440")
    .split(",")
    .map(Number)) {
    const mobile = width < 700;
    const page = await browser.newPage({
      viewport: { width, height: mobile ? 844 : 960 },
      isMobile: mobile,
      hasTouch: mobile,
      locale: "fr",
      colorScheme: "dark",
    });
    const errors = [],
      states = {};
    page.setDefaultTimeout(15500);
    page.on("pageerror", (err) => {
      errors.push(err.message);
      console.error(err.message);
    });
    const el = (s) => page.locator(s);
    const click = (loc) => (mobile ? loc.tap() : loc.click());
    const tab = async (k, sel) => {
      await click(
        el('[aria-controls="player-profile-panel"][id$="-' + k + '"]'),
      );
      await el('[aria-selected="true"][id$="-' + k + '"]').waitFor();
      await el(sel).first().waitFor();
    };
    const save = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      await page.evaluate(() =>
        window.scrollTo({ top: 0, behavior: "instant" }),
      );
      const panel = el("#player-profile-panel");
      states[name] = await panel.innerText();
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".jpg",
        fullPage: true,
        animations: "disabled",
        quality: 78,
      });
      const diff = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      console.log(
        width,
        name,
        states[name].slice(0, 89).replaceAll("\n", " "),
        "overflow",
        diff,
      );
      assert.ok(diff <= 1, name + " overflows by " + diff);
    };
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await el(".consent button")
        .last()
        .click({ timeout: 2200 })
        .catch(() => {});
      await el(".ps-pizza svg g[aria-label]").first().waitFor();
      await page
        .getByRole("button", { name: "Refuser", exact: true })
        .click({ timeout: 800 })
        .catch(() => {});
      await save("overview");
      const key = await el(".ps-selected").getAttribute("data-match");
      await click(el(".ps-open"));
      await el('.ps-reading[data-match="' + key + '"]').waitFor();
      await click(el(".ps-chain summary"));
      await el(".ps-events time").first().waitFor();
      await click(el(".ps-step").first());
      await el(".ps-chain p[aria-live]").waitFor();
      await save("games");
      await click(el(".ps-match-log tbody tr button").nth(1));
      assert.notEqual(await el(".ps-reading").getAttribute("data-match"), key);
      await el(".ps-reading select").selectOption(key);
      await click(el(".ps-reading .segmented-control button").nth(1));
      await tab("stats", ".ps-pass-yield");
      await el(".ps-shots-split").scrollIntoViewIfNeeded();
      await el(".ps-shot-compare").waitFor();
      await save("stats");
      await click(
        el("#player-profile-panel .segmented-control")
          .first()
          .locator("button")
          .first(),
      );
      await el(".data-table thead")
        .first()
        .getByText(/Médiane ·/)
        .first()
        .waitFor();
      await save("totals");
      const penalty = el('.ps-shot-breakdown [data-situation="penalty"]');
      await click(penalty);
      assert.equal(await penalty.getAttribute("aria-pressed"), "true");
      const modes = el(".ps-shot-breakdown .segmented-control button");
      await click(modes.nth(1));
      await click(el(".ps-shot-plot button").first());
      await click(modes.nth(2));
      await click(el("button.ps-shot-line").first());
      await save("trend");
      await tab("advanced", '[data-role-index="creation"]');
      await click(el('[data-axis="creation"]'));
      await el('[data-role-parts="creation"]').waitFor();
      await el(".ps-action-models").waitFor();
      await click(el(".ps-pass-map summary"));
      await el(".ps-zones button:enabled").first().waitFor();
      await click(el(".ps-zones button:enabled").first());
      await el(".ps-zones [aria-pressed=true]").waitFor();
      await save("advanced");
      await tab("physical", ".ps-context .psc-table");
      await save("physical");
      await click(el(".ps-context .psc-controls button").first());
      await click(
        el(".select-pill-list button").filter({ hasText: "LaLiga" }).first(),
      );
      await save("rest-liga");
      await tab("compare", ".ps-context .psc-table");
      await el(".psc-controls button")
        .filter({ hasText: "Périodes" })
        .waitFor();
      await save("compare");
      await click(el(".psc-controls button").filter({ hasText: "Périodes" }));
      await el(".psc-table").waitFor();
      await click(el(".psc-controls button").filter({ hasText: /^Score$/ }));
      await el(".psc-table").waitFor();
      await save("score");
      await click(
        el("#player-profile-panel .segmented-control button")
          .filter({ hasText: /^Radar$/ })
          .first(),
      );
      await el("a.ps-duel").waitFor();
      assert.ok((await el("a.ps-duel").getAttribute("href")).includes("duel="));
      await tab("similar", ".ps-peers .ps-table");
      await el(".ps-peers [data-both]").first().waitFor();
      await click(el(".ps-peers .segmented-control button").last());
      await click(el(".ps-peers tbody button").nth(1));
      await save("similar");
      await tab("evolution", ".ps-career-compare");
      await el(".ps-career-compare tbody tr").first().waitFor();
      await save("evolution");
      await tab("projection", ".ps-depth");
      await save("projection");
      const oldRole = await el(".ps-role-fit table th").first().innerText();
      await click(el(".ps-proj-controls button").first());
      await click(el(".select-pill-list button[data-value]").nth(1));
      await el(".ps-depth").waitFor();
      await page.waitForFunction(
        (old) =>
          document.querySelector(".ps-role-fit table th")?.innerText !== old,
        oldRole,
      );
      await save("role");
      await tab("overview", ".ps-pizza svg g[aria-label]");
      await page.goto(url.replace("p_2e0FPo", "p_0t8Zy3"), {
        waitUntil: "domcontentloaded",
      });
      await el(".ps-pizza svg g[aria-label]").first().waitFor();
      await click(el(".ps-chart .segmented-control button").last());
      await save("keeper");
      assert.match(states.keeper, /xGOT/);
      await tab("games", ".ps-reading");
      await save("keeper-games");
      assert.match(states["keeper-games"], /Arrêts/);
      assert.deepEqual(errors, []);
    } catch (e) {
      await save("failed").catch(() => {});
      throw e;
    } finally {
      await writeFile(
        dir + "/" + width + ".json",
        JSON.stringify({ states, errors }, null, 2),
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
}
