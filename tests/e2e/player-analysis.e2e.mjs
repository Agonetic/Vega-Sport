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
      colorScheme: process.env.THEME || "light",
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
      await page.mouse.move(1, 1);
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
      const tabs = el('[role="tab"][aria-controls="player-profile-panel"]');
      assert.match(await tabs.nth(1).getAttribute("id"), /-games$/);
      const key = await el(".ps-selected").getAttribute("data-match");
      await click(el(".ps-open"));
      await el('.ps-reading[data-match="' + key + '"]').waitFor();
      await click(el(".ps-reading .ps-chain summary"));
      await el(".ps-events time").first().waitFor();
      await click(el(".ps-step").first());
      await el(".ps-chain p[aria-live]").waitFor();
      // One selected fixture drives both the action sequence and origin map.
      await click(el(".ps-pass-map summary"));
      await click(el(".ps-zones button:enabled").first());
      await el(".ps-zones [aria-pressed=true]").waitFor();
      assert.equal(await el(".ps-pass-map").getAttribute("data-match"), key);
      assert.equal(await el(".ps-pass-map select").count(), 0);
      await save("games");
      // Tapping a fixture navigates. The independent selector still drives both charts.
      await el(".ps-reading select").selectOption({ index: 1 });
      assert.notEqual(await el(".ps-reading").getAttribute("data-match"), key);
      await el(".ps-reading select").selectOption(key);
      await click(el(".ps-reading .segmented-control button").nth(1));
      for (const [selector, kind] of [
        [".ps-match-log tbody tr", "results"],
        [".ps-upcoming", "upcoming"],
      ]) {
        const row = el(selector).first();
        const link = row.locator("a").first();
        const target = new URL(await link.getAttribute("href"), url);
        const id = target.searchParams.get("id");
        assert.match(id, /^m_/);
        assert.equal(target.searchParams.get("tab"), kind);
        if (kind === "results") assert.equal(id, key);
        if (kind === "results") {
          // Hit the date, outside the link text, to exercise the full row.
          const cell = row.locator("td").first();
          await cell.evaluate((n) =>
            n.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" }),
          );
          const box = await cell.boundingBox();
          const pointer = mobile ? page.touchscreen : page.mouse;
          await pointer[mobile ? "tap" : "click"](box.x + 10, box.y + box.height / 2);
        } else await click(link);
        await page.waitForURL((u) =>
          /^\/matchs\/?$/.test(u.pathname) && u.searchParams.get("id") === id,
        );
        await el(".match-head").first().waitFor();
        await el(".match-view-tabs [role=tab]").first().waitFor();
        await page.screenshot({
          path: dir + "/" + width + "-" + kind + ".jpg",
          animations: "disabled",
        });
        await page.goBack();
        await el(".ps-reading").waitFor();
      }
      await tab("stats", ".ps-pass-yield");
      await save("stats");
      await click(el("#player-profile-panel .settings-picker button").first());
      await click(el('[data-pane="stat-unit"] button[data-value="total"]'));
      await el('#player-profile-panel button[data-value="total"]').waitFor();
      const clipped = () =>
        el(".ps-metrics-table,.ps-percentiles").evaluateAll((tables) =>
          tables.some(
            (table) => table.scrollWidth > table.parentElement.clientWidth + 1,
          ),
        );
      assert.equal(await clipped(), false);
      await save("totals");
      await click(el(".ps-stat-views button").nth(1));
      await el(".ps-shots-split").scrollIntoViewIfNeeded();
      await el(".ps-shot-compare").waitFor();
      await save("maps");
      const penalty = el('.ps-shot-breakdown [data-situation="penalty"]');
      await click(penalty);
      assert.equal(await penalty.getAttribute("aria-pressed"), "true");
      const modes = el(".ps-shot-breakdown .segmented-control button");
      await click(modes.nth(1));
      await click(el(".ps-shot-plot button").first());
      await click(modes.nth(2));
      await click(el("button.ps-shot-line").first());
      await save("trend");
      await click(el(".ps-stat-views button").last());
      await el(".ps-context .psc-table").waitFor();
      await el(".ps-splits .data-table").waitFor();
      await save("contexts");
      const dimension = async (value) => {
        await click(el(".psc-controls button").first());
        await click(el('.select-pill-list button[data-value="' + value + '"]'));
        await el(".psc-table").waitFor();
      };
      await dimension("period");
      await save("period");
      await dimension("score");
      await save("score");
      await tab("advanced", '[data-role-index="creation"]');
      await click(el('[data-axis="creation"]'));
      await el('[data-role-parts="creation"]').waitFor();
      await el(".ps-action-models").waitFor();
      assert.equal(await el(".ps-pass-map").count(), 0);
      assert.doesNotMatch(
        await el("#player-profile-panel").innerText(),
        /Poste évalué/,
      );
      assert.doesNotMatch(
        await el("body").innerText(),
        /Rechargez la première page|90 min\/match/,
      );
      await save("advanced");
      await click(el('.player-bar button[data-value="450"]'));
      await el('input[name="minimum"]').fill("530");
      await click(el('[data-pane="minutes"] button[type=submit]'));
      await el('.player-bar button[data-value="530"]').waitFor();
      await el("[data-role-index]").first().waitFor();
      await click(el(".ps-adv-tabs button").nth(2));
      await el(".ps-dist-tools").waitFor();
      await save("distribution");
      await click(el('.player-bar button[data-value="530"]'));
      await click(
        el('[data-pane="minutes"] button').filter({ hasText: /^450/ }),
      );
      await el('.player-bar button[data-value="450"]').waitFor();
      await tab("physical", ".ps-context .psc-table");
      await save("physical");
      if (width >= 1100) {
        const bottom = async (s) =>
          el(s).evaluate((node) => node.getBoundingClientRect().bottom);
        const gap =
          (await bottom(".ps-context")) -
          (await bottom('svg[data-chart="minutes"]'));
        assert.ok(
          Math.abs(gap) <= 24,
          "Calendar and table misaligned by " + gap,
        );
      }
      await click(el(".ps-context .psc-controls button").first());
      await click(
        el(".select-pill-list button").filter({ hasText: "LaLiga" }).first(),
      );
      await save("rest-liga");
      // The period stays visible and can be reset on every scoped tab.
      const period = el(".player-bar > button");
      await click(period);
      await el("input[type=date]").first().fill("2026-10-01");
      await page.keyboard.press("Escape");
      await el(".player-bar > button[data-active]").waitFor();
      await tab("stats", ".ps-pass-yield");
      await el(".player-bar > button[data-active]").waitFor();
      await click(period);
      await click(
        el('.player-top [role="dialog"] button').filter({
          hasText: "Toute la saison",
        }),
      );
      await page.keyboard.press("Escape");
      await el(".player-bar > button[data-active]").waitFor({
        state: "detached",
      });
      await el(".ps-pass-yield").first().waitFor();
      await tab("compare", "a.ps-duel");
      assert.equal(await el(".ps-context").count(), 0);
      await save("compare");
      await click(
        el("#player-profile-panel button").filter({ hasText: /^Côte à côte$/ }),
      );
      await save("side");
      assert.equal(await clipped(), false);
      const addMedian = page
        .getByText("Joueur médian", { exact: true })
        .first();
      await click(addMedian);
      await el(".ps-percentiles thead")
        .getByText(/médian/)
        .first()
        .waitFor();
      assert.equal(await clipped(), false);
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
