// An own goal must not hide either team's defensive map, count as an
// attempt, or award the replay goal to the defender's team.
// PLAYWRIGHT_CORE=... node tests/e2e/match-own-goals.e2e.mjs ORIGIN OUT
import { createRequire } from "node:module";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const log = { checks: [], errors: [] };
try {
  for (const [id, home, away, shots, own, score] of [
    ["m_0chCVz", 59, 61, 22, "3008655283", "3–3"],
    ["m_3cM3xk", 70, 62, 18, "3009667935", "1–2"],
    ["m_1AVQBI", 52, 52, 32, "3009636537", "2–0"],
  ]) {
    const page = await browser.newPage({
      locale: "fr-FR",
      viewport: { width: id === "m_3cM3xk" ? 390 : 1440, height: 900 },
    });
    page.on("pageerror", (e) => log.errors.push([id, e.message]));
    page.setDefaultTimeout(12000);
    const $ = (s) => page.locator(s);
    const url = new URL(
      "/matchs?season=2026%2F2027&focus=europe&view=analyses#pressing",
      origin,
    );
    url.searchParams.set("id", id);
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await $(".consent button").last().click();
    await $(".mx-defence [data-event]").first().waitFor();
    assert.equal(await $(".mx-defence [data-event]").count(), home);
    await $(".mx-press [data-team=away]").click();
    assert.equal(await $(".mx-defence [data-event]").count(), away);
    await page.screenshot({
      path: join(dir, id + "-press.png"),
      fullPage: true,
    });
    await $("[data-topic=chances]").click();
    await $(".vx-zones [data-total]").first().waitFor();
    const attempts = await $(".vx-zones [data-total]").allTextContents();
    assert.equal(
      attempts.map(Number).reduce((a, b) => a + b, 0),
      shots,
    );
    await $("[data-topic=sequences]").click();
    await $("[data-finish]").first().waitFor();
    assert.equal(await $(`[data-finish="${own}"]`).count(), 0);
    await $("[data-topic=models]").click();
    await $("[data-rewind]").click();
    const current = $(".vx-replay [data-score-now]");
    assert.equal(await current.innerText(), "0–0");
    for (let i = 0; i < 6; i++) await $('[data-jump="15"]').click();
    assert.equal(await current.innerText(), score);
    await page.screenshot({
      path: join(dir, id + "-score.png"),
      fullPage: true,
    });
    log.checks.push({ id, home, away, attempts, score });
    await page.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await browser.close();
}
