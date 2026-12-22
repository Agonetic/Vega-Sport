// Public-data smoke test. Use a season with complete histories and an upcoming
// fixture. The paths can be changed when the calendar rolls over. The offline
// live-v2 test separately replays the match feed, including a mid-game update.
// PLAYWRIGHT_CORE=/path/to/playwright-core node tests/e2e/opposition.e2e.mjs <base-url> <evidence-dir>
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright");
const [base = "http://127.0.0.1:3000", out = "dashboard/outputs/opposition/flow"] = process.argv.slice(2);
const fixture =
  process.env.OPPOSITION_FIXTURE ||
  "/matchs?season=2026%2F2027&focus=europe&id=m_1zb4HL&competition=l_3FJFUl&sourceSeason=2026%2F2027&from=calendar&day=2027-01-03";
const season = new URL(fixture, base).searchParams.get("season");
await mkdir(out, { recursive: true });
const browser = await chromium.launch();
const report = [];
try {
  for (const [lang, width, theme] of [
    ["en", 1360, "light"],
    ["fr", 320, "dark"],
  ]) {
    const viewport = { width, height: width < 600 ? 844 : 960 };
    const context = await browser.newContext({ viewport, locale: lang, colorScheme: theme });
    await context.addCookies([{ name: "vega.lang", value: lang, url: base }]);
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    await page.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem(
          "vega.consent.v1",
          JSON.stringify({ measurement: false, at: new Date().toISOString() }),
        );
        localStorage.setItem("statarena.language", lang);
        localStorage.setItem("statarena.theme", theme);
      },
      { lang, theme },
    );
    const run = { lang, width, errors: [], checks: [] };
    report.push(run);
    page.on("pageerror", (e) => run.errors.push(e.message));
    const card = page.locator("[data-opposition]");
    const plan = card.locator("[data-opposition-plan]");
    const title = card.locator("h3").first();
    const swap = card.locator("[data-opposition-swap]");
    const shots = card.locator('[data-opposition-metric="shots_inside_box"]');
    const capture = async (label, node = card) => {
      await node.waitFor();
      assert.equal(
        await node.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        true,
        label + " overflow",
      );
      assert.doesNotMatch(await node.innerText(), /opposition\.|undefined|NaN/);
      const h = Math.ceil((await node.boundingBox()).height) + 230;
      if (h > viewport.height) await page.setViewportSize({ width, height: h });
      await node.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "instant" }));
      await node
        .locator("img")
        .evaluateAll((images) => Promise.all(images.map((img) => img.decode().catch(() => null))));
      await node.screenshot({ path: join(out, lang + "-" + label + ".png"), animations: "disabled" });
      await page.setViewportSize(viewport);
      run.checks.push(label);
      console.log(lang, label);
    };
    const choose = async (picker, name) => {
      await picker.click();
      const dialog = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
      await dialog.getByRole("combobox").fill(name);
      await dialog.getByRole("option").filter({ hasText: name }).first().click();
    };
    try {
      await page.goto(base + fixture);
      await page.locator('[data-preview-target="style"]').click();
      await plan.locator('[data-phase="attack"] article').first().waitFor();
      await plan.locator('[data-phase="defence"] article').first().waitFor();
      await plan.locator("[data-opposition-threat] a").waitFor();
      assert.equal(
        await card.locator("h2").innerText(),
        lang === "en" ? "Opposition Analysis" : "Analyse de l’adversaire",
      );
      const original = await title.innerText();
      await capture("pregame");
      await plan.locator("summary").first().click();
      const links = plan.locator('details[open] a[href*="/matchs"]');
      await links.first().waitFor();
      assert.ok((await links.count()) >= 6);
      for (const path of await links.evaluateAll((els) => els.map((el) => el.href))) {
        assert.notEqual(new URL(path).searchParams.get("id"), new URL(fixture, base).searchParams.get("id"));
      }
      await capture("evidence");
      await card.getByRole("button", { name: /\b5\b/ }).first().click();
      assert.equal(await card.getAttribute("data-window"), "5");
      await swap.click();
      assert.notEqual(await title.innerText(), original);
      await card.locator("[data-opposition-view] button").last().click();
      await shots.click();
      const focus = card.locator('[data-opposition-focus="shots_inside_box"]');
      await focus.waitFor();
      assert.equal(await focus.locator("a").count(), 10);
      await capture("stats");
      const compare = card.locator('a[href*="clubsView=opposition"]');
      const target = new URL(await compare.getAttribute("href"), base);
      await compare.click();
      await page.locator("[data-club-opposition] [data-opposition-plan]").waitFor();
      for (const key of ["teamA", "teamB"])
        assert.equal(new URL(page.url()).searchParams.get(key), target.searchParams.get(key));
      await choose(page.locator('[data-picker="teamB"] button[aria-haspopup]'), "Benfica");
      await title.filter({ hasText: "Benfica" }).waitFor();
      const selected = page.url();
      assert.notEqual(new URL(selected).searchParams.get("teamB"), target.searchParams.get("teamB"));
      await page.reload();
      await title.filter({ hasText: "Benfica" }).waitFor();
      await plan.waitFor();
      await capture("clubs", page.locator("[data-club-opposition]"));
      run.selected = selected;
      const directory = base + "/clubs?season=" + encodeURIComponent(season) + "&clubsView=explore";
      await page.goto(directory);
      await page.locator('a[href*="clubsView=opposition"]').first().click();
      const suggestions = page.locator("[data-club-opposition] [role=group] > button");
      await suggestions.first().click();
      await page.locator('[data-picker="teamA"] strong').first().waitFor();
      await suggestions.first().click();
      await card.waitFor();
      const ids = new URL(page.url()).searchParams;
      assert.notEqual(ids.get("teamA"), ids.get("teamB"));
      run.checks.push("directory");
      if (lang === "en") {
        await page.goto(directory + "&id=" + target.searchParams.get("teamA") + "&clubView=compare");
        await choose(page.locator('main button[aria-haspopup="dialog"]').last(), "Benfica");
        await title.filter({ hasText: "Benfica" }).waitFor();
        await capture("profile");
      }
      assert.deepEqual(run.errors, []);
    } catch (error) {
      await page.screenshot({ path: join(out, lang + "-failure.png") });
      await writeFile(join(out, lang + "-failure.txt"), await page.locator("body").ariaSnapshot());
      throw error;
    } finally {
      await context.close();
    }
  }
} finally {
  await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
