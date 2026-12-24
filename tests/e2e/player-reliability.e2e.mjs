// « Fiabilité », in a player's « Analyse » tab (docs/FAILURE_MODES_RELIABILITY.md), on real data.
//   node tests/e2e/player-reliability.e2e.mjs [origin] [output] [engine-width-lang]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3314", out = "dashboard/outputs/player-reliability", only = ""] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const Q = "season=2026%2F2027&focus=europe";

async function run([engine, width, height, lang = "fr"]) {
  const name = `${engine.name()}-${width}-${lang}`, phone = width < 600, errors = [], browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width, height }, locale: lang, colorScheme: width === 390 ? "light" : "dark", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await context.addCookies([{ name: "vega.lang", value: lang, url: root }]);
  await context.addInitScript(() => localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })));
  const page = await context.newPage(), $ = (s) => page.locator(s), tap = (s) => (phone ? $(s).first().tap() : $(s).first().click());
  page.setDefaultTimeout(25000);
  page.on("pageerror", (e) => !/due to access control checks/.test(e.message) && errors.push(e.message.slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && /hydrat|unique.*key|TypeError|ReferenceError/i.test(m.text()) && errors.push(m.text().slice(0, 200)));
  const open = async (path, wait) => { await page.goto(root + path, { waitUntil: "domcontentloaded" }); await $(wait).first().waitFor(); };
  const whole = async (state) => {
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => { const m = document.querySelector("main"); return { wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, text: m.innerText, labels: [...m.querySelectorAll("[data-tip],[aria-label]")].map((n) => `${n.dataset.tip || ""} ${n.getAttribute("aria-label") || ""}`).join(" ") }; });
    assert.ok(seen.wide <= 0, `${name} ${state}: scrolls sideways by ${seen.wide}`);
    for (const t of [seen.text, seen.labels]) assert.doesNotMatch(t, /\b(truth|analysis|player)\.[a-zA-Z]+|\{[a-z]+\}|\bNaN\b|\bundefined\b|Infinity/, `${name} ${state}`);
    await page.screenshot({ path: `${out}/${name}-${state}.png`, fullPage: true, animations: "disabled" });
  };
  try {
    // An outfield player: every measure, the road of one of them, the matches to come.
    await open(`/joueurs?${Q}&id=p_217YMB&playerView=analysis`, "[data-player-analysis] .an-finds");
    await tap("[data-view=reliability]");
    await $(".tool-truths .an-row").first().waitFor();
    assert.match(page.url(), /playerView=reliability/);
    assert.equal(await $(".tool-truths .an-row").count(), 19);
    await tap(".tool-truths [data-stat=shots]");
    assert.equal(await $(".tool-truths [data-stat=shots]").getAttribute("aria-pressed"), "true");
    const said = await $("#truth-next .an-big b").innerText();
    await tap(".tool-steps button >> nth=1");
    assert.notEqual(await $("#truth-next .an-big b").innerText(), said, `${name}: another number of shots, another chance`);
    await whole("player");
    await tap("[data-view=analysis]");
    await $("[data-player-analysis] .an-finds").waitFor();
    assert.match(page.url(), /playerView=analysis/);
    // A goalkeeper has no measure yet: the page says so, and the other view stays one tap away.
    await open(`/joueurs?${Q}&id=p_3w44Lo&playerView=reliability`, "[data-player-truth]");
    await $("[data-player-truth] .an-views").waitFor();
    await page.waitForFunction(() => !document.querySelector("[data-player-truth] .skeleton"));
    assert.equal(await $(".tool-truths .an-row").count(), 0);
    await whole("keeper");
    assert.deepEqual(errors, [], name);
    return `ok ${name}`;
  } finally {
    await browser.close();
  }
}
const SCREENS = [[chromium, 1440, 900], [webkit, 390, 844], [webkit, 320, 640], [chromium, 1100, 760, "en"], [webkit, 1440, 900], [chromium, 1440, 900, "de"], [webkit, 390, 844, "ru"]];
const wanted = SCREENS.filter(([e, w, , l = "fr"]) => !only || only === `${e.name()}-${w}-${l}`);
for (const screen of wanted) console.log(await run(screen));
