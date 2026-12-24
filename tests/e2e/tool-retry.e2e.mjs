// A connection that drops while a tool opens (docs/FAILURE_MODES_TOOLS.md § 12), on real data.
//   node tests/e2e/tool-retry.e2e.mjs [origin] [chromium-1440|webkit-390]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { standInForSwaps } from "./support/swap-stand-in.mjs";
const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3313", screen = "chromium-1440"] = process.argv.slice(2), Q = "season=2026%2F2027&focus=europe";
const [engine, width] = screen.split("-"), J = `/joueurs?${Q}`, C = `/clubs?${Q}`;
const TEXTS = /\/i18n\/tools\//;
// The address, what is on screen once open, its question in French, and the reads it cannot do without.
const TOOLS = {
  record: [`/matchs?${Q}&tab=record`, ".tool-wild a", /Peut-on croire/, [TEXTS, /forecast-record/]],
  finds: [`${J}&playersView=finds`, ".tool-finds .an-row", /Qui est vraiment bon/, [TEXTS, /\/api\/(finds|read\/players)/]],
  compare: [`${J}&playersView=compare`, ".tool-ideas .an-row", /Premier joueur/, [TEXTS, /rankings\/level\?/]],
  styles: [`${C}&clubsView=styles`, ".tool-worth .an-row", /styles?/i, [TEXTS, /\/api\/(styles|read\/league)/]],
  signing: [`${C}&id=t_1cpjqO&clubView=signing`, ".tool-signings button", /Budget/, [TEXTS, /include=appearances&detail=full/, /forecasts\/swap/]],
  truth: [`${J}&id=p_217YMB&playerView=reliability`, "[data-player-truth] .an-row", /./, [TEXTS, /\/api\/read\/player\?season=2025/]],
};
const browser = await engines[engine].launch(), failures = [];
async function visit(name, mark, cuts, act) {
  const [path, seen] = TOOLS[name], phone = +width < 600;
  const context = await browser.newContext({ viewport: { width: +width, height: phone ? 844 : 900 }, locale: "fr", colorScheme: "dark", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
  await context.addInitScript(() => localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })));
  const page = await context.newPage(), line = { left: cuts, cut: 0 };
  await standInForSwaps(page);
  await page.route(mark, (r) => (line.left-- > 0 ? (line.cut++, r.abort("connectionreset")) : r.fallback()));
  try {
    await page.goto(root + path, { waitUntil: "commit" });
    await act(page, seen, line);
  } catch (error) { failures.push(`${screen} ${name} ${mark} x${cuts}: ${error.message.split("\n")[0].slice(0, 160)}`); } finally { await context.close(); }
}
const jobs = [];
for (const [name, [, , french, marks]] of Object.entries(TOOLS)) for (const mark of marks) {
  // CN-1, CN-4: one cut is not seen, and the language stays.
  jobs.push(() => visit(name, mark, 1, async (page, seen, line) => {
    await page.locator(seen).first().waitFor({ timeout: 12000 });
    assert.equal(line.cut, 1);
    await page.locator("main", { hasText: french }).waitFor({ timeout: 6000 });
    assert.equal(await page.locator("main [role=alert]").count(), 0);
  }));
  // CN-5, CN-6: nothing comes, the tool says it; the connection back, its button opens it in place.
  jobs.push(() => visit(name, mark, 1e6, async (page, seen, line) => {
    const alert = page.locator("main [role=alert]").first();
    await alert.waitFor({ timeout: 12000 });
    assert.match(await alert.innerText(), /Réessayer/);
    assert.equal(await page.locator("main .skeleton").count(), 0, "still loading beside the message");
    await page.evaluate(() => (window.samePage = true));
    line.left = 0;
    await alert.getByRole("button", { name: "Réessayer" }).click();
    await page.locator(seen).first().waitFor({ timeout: 12000 });
    assert.equal(await page.evaluate(() => window.samePage), true);
    await page.locator("main", { hasText: french }).waitFor({ timeout: 6000 });
  }));
}
// CN-7: the tool's own code does not come.
jobs.push(async () => {
  const context = await browser.newContext({ viewport: { width: +width, height: 900 }, locale: "fr" }), page = await context.newPage();
  await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
  let down = true;
  await page.route(/_next\/static\/chunks\/.*\.js/, async (r) => { const answer = await r.fetch().catch(() => null); if (!answer) return r.abort(); const body = await answer.text(); return down && /tool-wild/.test(body) ? r.abort("connectionreset") : r.fulfill({ response: answer, body }); });
  try {
    await page.goto(root + TOOLS.record[0], { waitUntil: "commit" });
    const button = page.getByRole("button", { name: "Réessayer" });
    await button.waitFor({ timeout: 12000 });
    down = false;
    await button.click();
    await page.locator(TOOLS.record[1]).first().waitFor({ timeout: 12000 });
  } catch (error) { failures.push(`${screen} CN-7: ${error.message.split("\n")[0].slice(0, 160)}`); } finally { await context.close(); }
});
const total = jobs.length;
await Promise.all(Array.from({ length: 5 }, async () => { for (let job; (job = jobs.shift()); ) await job(); }));
await browser.close();
console.log(failures.length ? failures.sort().join("\n") : `ok ${screen}, ${total} cuts`);
process.exitCode = failures.length ? 1 : 0;
