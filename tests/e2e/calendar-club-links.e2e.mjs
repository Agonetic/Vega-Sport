// Pass a calendar URL for a day with club fixtures and a directory for evidence.
// PLAYWRIGHT_CORE=... node tests/e2e/calendar-club-links.e2e.mjs URL OUT
// A crest must navigate directly, including inside the mobile match sheet.
// The rest of the fixture must still open and close the centre without routing.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , url, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const log = { visits: [], errors: [] };
try {
  for (const width of (process.env.WIDTHS || "1440,390,320")
    .split(",")
    .map(Number)) {
    const phone = width < 640;
    const page = await browser.newPage({
      viewport: { width, height: phone ? 844 : 960 },
      locale: "fr-FR",
      timezoneId: "Europe/Paris",
      colorScheme: "dark",
      isMobile: phone,
      hasTouch: phone,
    });
    page.on("pageerror", (err) => log.errors.push([width, err.message]));
    page.setDefaultTimeout(12000);
    await page.goto(url, { waitUntil: "domcontentloaded" });
    await page.locator(".consent button").last().click();
    const row = page.locator(".calendar-row").first(),
      centre = page.locator(".calendar-centre");
    await row.waitFor();
    const day = page.url();
    const team = (container, i) =>
      container.locator(".calendar-team,.calendar-side").nth(i);
    const links = async (container) => {
      const clubs = [];
      for (let i = 0; i < 2; i++) {
        const slot = team(container, i);
        const anchor = slot.locator("a:has(.calendar-crest)");
        assert.equal(await anchor.count(), 1, "Each crest has its own link");
        assert.equal(
          await anchor
            .locator(
              "xpath=ancestor::a|ancestor::button|ancestor::*[@role='button']",
            )
            .count(),
          0,
        );
        const name = await slot.getAttribute("title");
        assert.equal(await anchor.getAttribute("aria-label"), name);
        const target = new URL(await anchor.getAttribute("href"), url);
        assert.equal(target.pathname.replace(/\/$/, ""), "/clubs");
        assert(target.searchParams.get("id"));
        assert.equal(
          target.searchParams.get("season"),
          new URL(day).searchParams.get("season"),
        );
        clubs.push({ name, id: target.searchParams.get("id") });
      }
      assert.notEqual(clubs[0].id, clubs[1].id);
      return clubs;
    };
    const expected = await links(row);
    // The match link covers the row behind the two raised crests. Exercise
    // the coordinates of the visible labels with real pointer or touch input.
    const pressLabel = async (selector) => {
      const target = row.locator(selector).first();
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      assert(box);
      const x = box.x + box.width / 2,
        y = box.y + box.height / 2;
      if (phone) await page.touchscreen.tap(x, y);
      else await page.mouse.click(x, y);
    };
    const open = async () => {
      await pressLabel(".calendar-team-name");
      await centre.locator(".calendar-side").first().waitFor();
      assert.equal(page.url(), day);
      assert.deepEqual(await links(centre), expected);
    };
    await open();
    await page.keyboard.press("Escape");
    await centre.waitFor({ state: "detached" });
    await pressLabel(".calendar-outcome");
    await centre.locator(".calendar-side").first().waitFor();
    await centre.locator(".calendar-close,.modal-close").click();
    for (const [where, i] of [
      ["row", 0],
      ["centre", 1],
    ]) {
      await row.waitFor();
      if (where === "centre") await open();
      const slot = team(where === "row" ? row : centre, i);
      const { name, id } = expected[i];
      if (!phone && where === "centre") await slot.locator("a").press("Enter");
      else if (phone) await slot.locator(".calendar-crest").tap();
      else await slot.locator(".calendar-crest").click();
      await page.waitForURL(
        (u) =>
          u.pathname.replace(/\/$/, "") === "/clubs" &&
          u.searchParams.get("id") === id,
      );
      const hero = page.locator(".team-hero-name").first();
      await hero.waitFor({ state: "attached" });
      assert.equal((await hero.textContent()).trim(), name);
      assert.equal(await centre.count(), 0);
      assert(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth + 1,
        ),
      );
      await page.locator(".club-skeleton").waitFor({ state: "detached" });
      await hero.waitFor({ state: "visible" });
      assert.equal((await hero.textContent()).trim(), name);
      log.visits.push({ width, where, id, name, url: page.url() });
      await page.screenshot({
        path: join(dir, `${where}-${width}.png`),
        animations: "disabled",
      });
      await page.goBack({ waitUntil: "domcontentloaded" });
      await row.waitFor();
      assert.equal(page.url(), day);
    }
    console.log("OK", width, expected);
    await page.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "visits.json"), JSON.stringify(log, null, 2));
  await browser.close();
}
