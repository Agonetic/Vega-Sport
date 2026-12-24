// The tools open on their own page, without a jump and with the site's own lists (docs/FAILURE_MODES_TOOLS.md
// § 11), on real data.
//   node tests/e2e/tool-speed.e2e.mjs [origin]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3313"] = process.argv.slice(2), Q = "season=2026%2F2027&focus=europe";
const J = `/joueurs?${Q}`, C = `/clubs?${Q}`, M = `/matchs?${Q}`;
const TOOLS = {
  finds: [`${J}&playersView=finds`, ".tool-finds .an-row"],
  compare: [`${J}&playersView=compare`, ".tool-ideas .an-row"],
  duel: [`${J}&playersView=compare&duel=p_217YMB,p_0pG7uM`, "[data-duel-truth]"],
  styles: [`${C}&clubsView=styles`, ".tool-worth .an-row"],
  record: [`${M}&tab=record`, ".tool-wild a"],
};
// Google calls 0.1 good. A duel comes in several answers, one under the other.
const limitOf = (name) => (name === "duel" ? 0.1 : 0.05);
const failures = [];
const check = (name, run) => { try { run(); } catch (error) { failures.push(`${name}: ${error.message.split("\n")[0]}`); } };

async function open(browser, width, path, seen, { slow = false, block = false } = {}) {
  const context = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, locale: "fr", colorScheme: "dark", ...(width < 600 ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
  await context.addInitScript(() => {
    localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() }));
    window.jump = 0;
    try { new PerformanceObserver((l) => l.getEntries().forEach((e) => e.hadRecentInput || (window.jump += e.value))).observe({ type: "layout-shift", buffered: true }); } catch {}
  });
  const page = await context.newPage(), errors = [], calls = [];
  page.on("pageerror", (e) => errors.push(e.message.slice(0, 160)));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|'frame-ancestors' is ignored/.test(m.text()) && errors.push(m.text().slice(0, 160)));
  page.on("request", (r) => /\/api\/(finds|styles|read|rankings)/.test(r.url()) && calls.push(r.url().replace(/^https?:..[^/]+/, "")));
  if (block) await page.route(/\/api\/(finds|styles)\//, (r) => r.fulfill({ status: 500, body: "x" }));
  // The answers come after the page, as on a phone.
  if (slow) await page.route(/\/api\/(finds|styles|read|rankings|players|scouting)/, async (r) => { await new Promise((done) => setTimeout(done, 900)); await r.continue().catch(() => {}); });
  await page.goto(root + path, { waitUntil: "domcontentloaded" });
  await page.locator(seen).first().waitFor({ timeout: 40000 });
  await page.waitForTimeout(1200);
  const jump = await page.evaluate(() => window.jump), text = await page.locator("main").innerText();
  await context.close();
  return { jump, text, errors, calls };
}

const chrome = await chromium.launch(), safari = await webkit.launch();
const jobs = [];
for (const [name, [path, seen]] of Object.entries(TOOLS)) {
  jobs.push(async () => {
    const html = await (await fetch(root + path, { headers: { cookie: "vega.lang=fr" } })).text();
    check(`${name}, SP-1`, () => { assert.doesNotMatch(html, /class="pd-table/); assert.match(html, /data-tool="|class="tool-pickers"/); });
  });
  for (const width of [390, 1440]) jobs.push(async () => {
    const page = await open(chrome, width, path, seen, { slow: true });
    check(`${name} ${width}, SP-1/SP-11`, () => assert.ok(page.jump < limitOf(name), `jump ${page.jump.toFixed(2)}`));
    check(`${name} ${width}, errors`, () => assert.deepEqual(page.errors, []));
  });
  jobs.push(async () => check(`${name} WebKit, errors`, ((page) => () => assert.deepEqual(page.errors, []))(await open(safari, 390, path, seen))));
}
for (const [name, kept] of [["finds", "/api/finds/2026-2027/O"], ["styles", "/api/styles/2026-2027"]]) jobs.push(async () => {
  const [path, seen] = TOOLS[name], [ready, alone] = await Promise.all([open(chrome, 1440, path, seen), open(chrome, 1440, path, seen, { block: true })]);
  check(`${name}, SP-6`, () => assert.deepEqual([...new Set(ready.calls)], [kept]));
  check(`${name}, SP-8`, () => assert.ok(alone.calls.some((c) => c.startsWith("/api/read/")) && alone.text === ready.text));
});
// SP-4: another season's address reads that season alone.
jobs.push(async () => {
  const page = await open(chrome, 1440, `/joueurs?season=2024%2F2025&focus=europe&playersView=finds&poste=D`, TOOLS.finds[1]);
  check("another season, SP-4", () => assert.deepEqual([...new Set(page.calls)].filter((c) => c !== "/api/finds/2026-2027/O"), ["/api/finds/2024-2025/D"]));
});
for (const [address, status] of [["/api/finds/2026-2027/G", 404], ["/api/finds/2026-2029/O", 404], ["/api/styles/nothing", 404], ["/api/styles/2098-2099", 404], ["/api/finds/2098-2099/O", 404]])
  jobs.push(async () => { const { status: got } = await fetch(root + address); check(`${address}, SP-9`, () => assert.equal(got, status)); });
await Promise.all(Array.from({ length: 4 }, async () => { for (let job; (job = jobs.shift()); ) await job().catch((e) => failures.push(e.message.slice(0, 160))); }));
await Promise.all([chrome.close(), safari.close()]);
console.log(failures.length ? failures.join("\n") : "ok");
process.exitCode = failures.length ? 1 : 0;
