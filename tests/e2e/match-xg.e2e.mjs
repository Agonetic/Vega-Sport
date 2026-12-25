// One xG per match, from the calendar to the last view of its page (docs/FAILURE_MODES_MATCH_XG.md), and the age in
// « Recruter » (docs/FAILURE_MODES_TOOLS.md, SG-8), on real data.
//   node tests/e2e/match-xg.e2e.mjs [origin] [chromium-1440|webkit-390]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { standInForSwaps } from "./support/swap-stand-in.mjs";
const engines = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3313", screen = "chromium-1440"] = process.argv.slice(2), [engine, width] = screen.split("-"), phone = +width < 600;
const Q = "season=2026%2F2027&focus=all", API = "https://dngp6kh9jx2bl.cloudfront.net";
const MATCHES = { "Arsenal – Real Madrid": "id=m_2ATpSk&competition=l_0bfbkO", "Lyon – Marseille": "id=m_2idWzA&competition=l_3FJFUl", "Lorient – Lille, a shot missing": "id=m_4aNtHe&competition=l_3FJFUl", "Man City – Chelsea, an own goal": "id=m_0chCVz&competition=l_4WFCIZ" };
const failures = [], notes = [], browser = await engines[engine].launch();
const figure = (v) => (+v).toFixed(2).replace(".", ",");
async function visit(name, path, run) {
  const context = await browser.newContext({ viewport: { width: +width, height: phone ? 844 : 1000 }, locale: "fr", colorScheme: "dark", ...(phone ? { isMobile: true, hasTouch: true } : {}) });
  await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
  await context.addInitScript(() => localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })));
  const page = await context.newPage(), errors = [];
  page.setDefaultTimeout(20000);
  page.on("pageerror", (e) => !/due to access control checks/.test(e.message) && errors.push(e.message.slice(0, 160)));
  await standInForSwaps(page);
  try { await page.goto(root + path, { waitUntil: "domcontentloaded" }); await run(page); assert.deepEqual(errors, []); } catch (error) { failures.push(`${screen} ${name}: ${error.message.split("\n").slice(0, 2).join(" ").slice(0, 260)}`); } finally { await context.close(); }
}
const jobs = [];
for (const [name, query] of Object.entries(MATCHES)) {
  const id = /id=(\w+)/.exec(query)[1];
  const stats = (await (await fetch(`${API}/api/matches/${id}/stats`)).json()).data, all = (stats.periods || []).find((p) => p.period === "All") || stats.periods[0];
  const xg = all.groups.flatMap((g) => g.items).find((i) => i.key === "expected_goals"), team = [figure(xg.home), figure(xg.away)];
  const own = name.includes("own goal");
  const quiet = async (page) => assert.equal(await page.locator("main").getByText("xG Agonetic").count(), 0, "xG Agonetic beside the source's");
  jobs.push(() => visit(`${name}, summary`, `/matchs?${Q}&${query}`, async (page) => {
    await page.locator(".ms-compare .ms-clubs").waitFor();
    if (!own) await page.waitForFunction((v) => document.querySelector(".ms-compare")?.innerText.includes(v), team[0]);
    if (!own) for (const v of team) assert.ok((await page.locator(".ms-compare").innerText()).includes(v), `${v} missing`);
    await quiet(page);
  }));
  jobs.push(() => visit(`${name}, statistics`, `/matchs?${Q}&${query}&view=stats`, async (page) => {
    await page.locator("main", { hasText: "Buts attendus" }).waitFor();
    for (const v of team) assert.ok((await page.locator("main").innerText()).includes(v), `${v} missing`);
    await quiet(page);
  }));
  // Its replay needs every shot, and no own goal.
  if (!name.includes(",")) jobs.push(() => visit(`${name}, XG-8 chances`, `/matchs?${Q}&${query}&view=analyses#chances`, async (page) => {
    await page.locator(".ma-profile").waitFor();
    const text = await page.locator(".ma-profile").innerText();
    for (const v of team) assert.ok(text.includes(v), `${v} missing`);
    await quiet(page);
  }));
}
jobs.push(() => visit("signing, SG-8", `/clubs?season=2026%2F2027&focus=europe&id=t_1cpjqO&clubView=signing`, async (page) => {
  const locked = page.locator("main").getByText("Réservé à l’offre Pro").first();
  await page.locator(".tool-signings button").first().or(locked).first().waitFor();
  // With the plans on, a visitor without an account does not see the tool.
  if (await locked.isVisible()) return void notes.push("« Recruter » is locked here: its age was not read");
  const ages = async () => (await page.locator(".tool-signings small .an-cut").allInnerTexts()).map((t) => +/(\d+) ans/.exec(t)?.[1]);
  const shown = await ages();
  assert.ok(shown.length && shown.every((a) => a <= 30), `ages ${shown}`);
  const slider = page.locator(".tool-range input").nth(1);
  await slider.fill("24");
  await page.waitForFunction(() => [...document.querySelectorAll(".tool-signings small .an-cut")].every((n) => parseInt(n.innerText) <= 24));
  await slider.fill("40");
  await page.waitForFunction((n) => document.querySelectorAll(".tool-signings button").length >= n, shown.length);
  assert.match(await page.locator(".tool-bar").innerText(), /sans limite/);
}));
const total = jobs.length;
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift()); ) await job(); }));
await browser.close();
console.log([failures.length ? failures.sort().join("\n") : `ok ${screen}, ${total - notes.length} views`, ...notes].join("\n"));
process.exitCode = failures.length ? 1 : 0;
