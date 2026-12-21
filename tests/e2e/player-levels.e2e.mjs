// The immediate retry must preserve the season and the effective level.
// Keep the browser talking to the real user preview except for the refused
// club-level read. A persistent failure should label the actual fallback pool.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const [, , url, dir] = process.argv;
const pw = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const browser = await pw[process.env.ENGINE || "webkit"].launch();
await mkdir(dir, { recursive: true });
try {
  for (const fail of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
      locale: "fr",
      colorScheme: "light",
    });
    const requests = [];
    let offline = fail;
    page.setDefaultTimeout(20000);
    await page.route(/\/api\/clubs\/europe\?/, async (route) => {
      const params = new URL(route.request().url()).searchParams;
      requests.push(Object.fromEntries(params));
      if (offline || requests.length === 1)
        return route.fulfill({
          status: 409,
          headers: { "access-control-allow-origin": "*" },
          json: {
            error: {
              message:
                "Les données ont été actualisées. Rechargez la première page.",
            },
          },
        });
      return route.continue();
    });
    try {
      await page.goto(url, { waitUntil: "domcontentloaded" });
      await page
        .locator(".consent button")
        .last()
        .click({ timeout: 2000 })
        .catch(() => {});
      const parts = page.locator("[data-role-index]").first();
      const bar = page.locator(".player-top");
      await parts.waitFor();
      console.log("attempts", requests);
      assert.ok(requests[0].generation);
      assert.deepEqual(requests[1], { season: requests[0].season });
      assert.equal(requests.length, 2);
      assert.doesNotMatch(await bar.innerText(), /première page/);
      if (fail) {
        assert.match(await bar.innerText(), /Tous les clubs/);
        offline = false;
        await bar.locator('[role="status"] button').click();
        await bar
          .getByText(/Niveau comparable/)
          .first()
          .waitFor();
        await parts.waitFor();
      }
      assert.match(await bar.innerText(), /Niveau comparable/);
      assert.doesNotMatch(await bar.innerText(), /première page|indisponible/);
      console.log(
        fail ? "manual" : "auto",
        (await bar.innerText()).replaceAll("\n", " "),
      );
      await page.screenshot({
        path: dir + "/" + (fail ? "manual" : "auto") + ".png",
      });
    } catch (e) {
      console.log(
        requests,
        (await page.locator("body").innerText()).slice(0, 840),
      );
      await page.screenshot({ path: dir + "/failed.png" });
      throw e;
    } finally {
      await page.close();
    }
  }
} finally {
  await browser.close();
}
