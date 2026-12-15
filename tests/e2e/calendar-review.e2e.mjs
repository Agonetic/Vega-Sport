// Pass a Schedule URL with multiple forecast fixtures, a results day in the
// same season and an output path. Use EXPECT_LOGIN=1 on account-enabled builds.
// Guards against mismatched row and centre data, historical forecast leakage,
// clipped controls and losing the match day when opening the login page.
// PLAYWRIGHT_CORE=... node tests/e2e/calendar-review.e2e.mjs URL YYYY-MM-DD OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , url, resultDay, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const log = { screens: [], errors: [] };
try {
  for (const width of (process.env.WIDTHS || "1440,1024,390,320")
    .split(",")
    .map(Number)) {
    const phone = width <= 640;
    const locale = process.env.LOCALE || "fr-FR";
    const p = await browser.newPage({
      locale,
      timezoneId: "Europe/Paris",
      colorScheme: process.env.THEME || "dark",
      viewport: { width, height: phone ? 844 : 960 },
      isMobile: phone,
      hasTouch: phone,
    });
    const lang = locale.split("-")[0],
      theme = process.env.THEME || "dark";
    await p
      .context()
      .addCookies([
        { name: "vega.lang", value: lang, url: new URL(url).origin },
      ]);
    await p.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem("statarena.language", lang);
        localStorage.setItem("statarena.theme", theme);
      },
      { lang, theme },
    );
    p.setDefaultTimeout(14000);
    p.on("pageerror", (err) => log.errors.push({ width, error: err.message }));
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydration|Minified React error|unique.*key|not recognized|TypeError|ReferenceError|RangeError/i.test(
          m.text(),
        )
      )
        log.errors.push({ width, error: m.text().slice(0, 200) });
    });
    const centre = p.locator(".calendar-centre");
    const rows = p.locator(".calendar-row");
    const selected = p.locator('.calendar-row[aria-current="true"]');
    const deny = p.locator(".consent button").last();
    const snap = async (name, fullPage = false) => {
      await p.mouse.move(1, 1);
      await p.evaluate(() => document.fonts.ready);
      const overflow = await p.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert(overflow <= 0, `${name} @ ${width}px overflows by ${overflow}px`);
      const file = `${name}-${width}.png`;
      await p.screenshot({
        path: join(dir, file),
        fullPage,
        animations: "disabled",
      });
      log.screens.push(file);
    };
    const ensureCentre = async () => {
      await centre.locator(".calendar-metrics").waitFor();
      const id = await selected.getAttribute("data-fixture-id");
      assert(id);
      assert.equal(await centre.getAttribute("data-match"), id);
      const detail = new URL(
        await centre.locator(".calendar-analysis").getAttribute("href"),
        url,
      );
      assert.equal(detail.searchParams.get("id"), id);
      assert.equal(
        detail.searchParams.get("day"),
        new URL(p.url()).searchParams.get("day"),
      );
      return id;
    };
    await p.goto(url, { waitUntil: "domcontentloaded" });
    await rows.nth(1).waitFor();
    await deny.click();
    await deny.waitFor({ state: "hidden" });
    const initial = await ensureCentre();
    const pct = await selected.locator("[data-share]").allTextContents();
    assert.equal(pct.length, 3);
    assert.deepEqual(
      await centre.locator("[data-share]").allTextContents(),
      pct,
    );
    assert.equal(await p.locator(".calendar-day").count(), 7);
    await p.waitForTimeout(380);
    assert.equal(await p.locator("html").getAttribute("lang"), lang);
    assert.equal(await p.locator("html").getAttribute("data-theme"), theme);
    await snap("schedule", true);
    await snap("top");
    await rows.nth(1).click();
    assert.notEqual(await ensureCentre(), initial);
    await snap("centre");
    if (width === 1440 || width === 390) {
      const match = await selected.getAttribute("data-fixture-id");
      await centre.locator(".calendar-analysis").click();
      await p.waitForURL((target) => target.searchParams.get("id") === match);
      await p.goBack();
      await ensureCentre();
      assert.equal(
        new URL(p.url()).searchParams.get("day"),
        new URL(url).searchParams.get("day"),
      );
      if (phone) await rows.nth(1).click();
    }
    if (width <= 900) {
      await centre.locator(".calendar-return").waitFor();
      await centre.locator(".calendar-return").click();
    }
    if (phone) {
      const fold = p.locator(".calendar-group-fold").first();
      await fold.click();
      assert.equal(await fold.getAttribute("aria-expanded"), "false");
      await fold.click();
    }
    const league = p.locator(".calendar-group").nth(1);
    const id = await league.getAttribute("data-league");
    await league.locator(".calendar-row").first().click();
    await ensureCentre();
    const filtered = new URL(url);
    filtered.searchParams.set("league", id);
    await p.goto(filtered.href, { waitUntil: "domcontentloaded" });
    await p.locator(`.calendar-group[data-league="${id}"]`).waitFor();
    await ensureCentre();
    assert.equal(await p.locator(".calendar-group").count(), 1);
    const result = new URL(url);
    result.searchParams.set("day", resultDay);
    await p.goto(result.href, { waitUntil: "domcontentloaded" });
    await ensureCentre();
    assert.equal(await selected.getAttribute("data-state"), "over");
    assert.equal(await centre.locator("[data-share]").count(), 0);
    assert.equal(await selected.locator("[data-share]").count(), 0);
    await snap("results", true);
    await p.locator(".calendar-saved").click();
    await p.locator(".calendar-saved-list").waitFor();
    await p.locator(".calendar-saved").click();
    await ensureCentre();
    await p.goto(url, { waitUntil: "domcontentloaded" });
    await ensureCentre();
    const settings = p.locator(".consent-settings-link:visible").first();
    await settings.scrollIntoViewIfNeeded();
    await snap("settings");
    await settings.click();
    await deny.waitFor();
    assert.equal(await deny.getAttribute("aria-pressed"), "true");
    await p.evaluate(() => window.scrollTo(0, 0));
    await snap("cookies");
    await deny.click();
    if (process.env.EXPECT_LOGIN === "1") {
      const from = new URL(p.url());
      await p.locator(".topbar a.account-entry-out:visible").first().click();
      await p.locator('input[name="email"]').waitFor();
      const target = new URL(p.url());
      assert.equal(target.pathname.replace(/\/$/, ""), "/connexion");
      assert.equal(
        target.searchParams.get("next"),
        from.pathname + from.search,
      );
      await snap("login");
      await p.locator(".signin-close").click();
      await ensureCentre();
      assert.equal(p.url(), from.href);
    }
    // Cup totals can include qualifying ties. Those are not league points.
    if (process.env.CUP_DAY && process.env.CUP_LEAGUE) {
      const cup = new URL(url);
      cup.searchParams.set("day", process.env.CUP_DAY);
      cup.searchParams.set("league", process.env.CUP_LEAGUE);
      await p.goto(cup.href, { waitUntil: "domcontentloaded" });
      await ensureCentre();
      assert.equal(await centre.locator(".calendar-form thead th").count(), 3);
    }
    // On a fixture-free day check the landing page and the explicit empty day separately.
    if (process.env.EMPTY_DAY && process.env.NEXT_DAY) {
      const landing = new URL(url);
      landing.searchParams.delete("day");
      await p.goto(landing.href, { waitUntil: "domcontentloaded" });
      await rows.first().waitFor();
      const current = p.locator('.calendar-day[aria-current="date"]');
      assert(
        (await current.getAttribute("href")).includes(process.env.NEXT_DAY),
      );
      await p
        .locator(`.calendar-day[href*="day=${process.env.EMPTY_DAY}"]`)
        .click();
      await p.locator(".calendar-empty").waitFor();
      assert(
        (await current.getAttribute("href")).includes(process.env.EMPTY_DAY),
      );
    }
    console.log("OK", width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await browser.close();
}
