// The analysis tools on their pages (docs/FAILURE_MODES_TOOLS.md), on real data.
//   node tests/e2e/analysis-tools.e2e.mjs [origin] [output] [engine-width-lang] [tools|ways]
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { standInForSwaps } from "./support/swap-stand-in.mjs";
import { mkdir } from "node:fs/promises";
const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3313", out = "dashboard/outputs/analysis-tools", only = "", part = ""] = process.argv.slice(2);
await mkdir(out, { recursive: true });
const Q = "season=2026%2F2027&focus=europe", number = (t) => parseFloat(t.replace(/[^\d,.−+-]/g, "").replace("−", "-").replace(",", "."));

async function run([engine, width, height, lang = "fr"]) {
  const name = `${engine.name()}-${width}-${lang}`, phone = width < 600, errors = [], browser = await engine.launch();
  const context = await browser.newContext({ viewport: { width, height }, locale: lang, colorScheme: width === 390 ? "light" : "dark", ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
  await context.addCookies([{ name: "vega.lang", value: lang, url: root }]);
  await context.addInitScript(() => localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() })));
  const page = await context.newPage(), $ = (s) => page.locator(s), tap = (s) => (phone ? $(s).first().tap() : $(s).first().click());
  page.setDefaultTimeout(25000);
  await standInForSwaps(page);
  page.on("pageerror", (e) => !/due to access control checks/.test(e.message) && errors.push(e.message.slice(0, 200)));
  page.on("console", (m) => m.type() === "error" && /hydrat|unique.*key|TypeError|ReferenceError/i.test(m.text()) && errors.push(m.text().slice(0, 200)));
  // The browser's own address: Playwright's copy is late when a page rewrites it.
  const asked = (key) => page.evaluate((k) => new URLSearchParams(location.search).get(k), key);
  const open = async (path, wait) => { await page.goto(root + path, { waitUntil: "domcontentloaded" }); await $(wait).first().waitFor(); };
  const slide = (s, v) => $(s).first().evaluate((n, value) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(n, value); n.dispatchEvent(new Event("input", { bubbles: true })); }, String(v));
  const whole = async (state) => {
    await page.waitForTimeout(300);
    const seen = await page.evaluate(() => { const m = document.querySelector("main"); return { wide: document.documentElement.scrollWidth - document.documentElement.clientWidth, rails: [...m.querySelectorAll(".tool-range input")].every((n) => { const rail = getComputedStyle(n).getPropertyValue("--rail"); return rail.includes("gradient") && CSS.supports("background", rail.replace(/var\([^)]*\)/g, "red")); }), text: m.innerText, labels: [...m.querySelectorAll("[data-tip],[aria-label]")].map((n) => `${n.dataset.tip || ""} ${n.getAttribute("aria-label") || ""}`).join(" ") }; });
    assert.ok(seen.wide <= 0, `${name} ${state}: scrolls sideways by ${seen.wide}`);
    assert.ok(seen.rails, `${name} ${state}: a slider without its rail`);
    for (const t of [seen.text, seen.labels]) assert.doesNotMatch(t, /\b(truth|duel|ask|link|tool|finds|bench|signing|record|atlas|nav|calendar)\.[a-zA-Z]+|\{[a-z]+\}|\bNaN\b|\bundefined\b|Infinity/, `${name} ${state}`);
    await page.screenshot({ path: `${out}/${name}-${state}.png`, fullPage: true, animations: "disabled" });
  };
  /** Each tool answers its question, and changes its answer with the hand. */
  const tools = async () => {
    // Pépites
    await open(`/joueurs?${Q}&playersView=finds`, ".tool-finds .an-row");
    const chances = (await $(".tool-finds output").allInnerTexts()).map(number);
    assert.deepEqual(chances, [...chances].sort((a, b) => b - a));
    await slide(".tool-bar input[type=range]", 300);
    await page.waitForFunction(() => [...document.querySelectorAll(".tool-finds small")].every((n) => parseInt(n.innerText.split("·").at(-1).replace(/\D/g, ""), 10) <= 300));
    await tap(".tool-bar .segmented-control button >> nth=1");
    await $(".tool-finds .an-row").first().waitFor();
    await page.waitForFunction(() => /poste=M/.test(location.search) && /moins=300/.test(location.search));
    await whole("pepites");
    // Leaving the tool takes its settings out of the address (LK-6).
    await tap(".research-tabs [role=tab] >> nth=0");
    await page.waitForFunction(() => !/poste=|moins=/.test(location.search) && /season=/.test(location.search));
    // Styles de jeu
    await open(`/clubs?${Q}&clubsView=styles`, ".tool-worth .an-row");
    assert.ok((await $("#atlas-map .an-points > button").count()) > 80);
    await tap(".tool-near .an-row");
    await whole("styles");
    // Recruter
    await open(`/clubs?${Q}&id=t_1cpjqO&clubView=signing`, ".tool-signings button");
    const values = async () => (await $(".tool-signings small .an-cut").allInnerTexts()).map((v) => number(v.split("·").at(-1)));
    assert.ok((await values()).every((v) => v <= 60), `${name}: over the budget`);
    await slide(".tool-bar input[type=range]", 10);
    await page.waitForFunction(() => [...document.querySelectorAll(".tool-signings small .an-cut")].every((n) => parseFloat(n.innerText.split("·").at(-1).replace(",", ".")) <= 10));
    await whole("recruter");
    // Précision
    await open(`/matchs?${Q}&tab=record`, ".tool-wild a");
    assert.ok((await $("#record-curve .tool-band").count()) >= 8);
    const before = await $(".an-finds b").first().innerText();
    await $("#record-curve .tool-band").first().evaluate((n) => n.click());
    assert.notEqual(await $(".an-finds b").first().innerText(), before);
    for (let i = 0; i < 5; i++) {
      if (!i) await slide(".tool-quiz input", 70);
      const said = (await $(".tool-quiz .tool-range b").allInnerTexts()).map(number);
      assert.equal(said.reduce((a, b) => a + b, 0), 100, `${name}: ${said}`);
      assert.equal(await $(".tool-quiz em").count(), 0, `${name}: the answer is hidden`);
      await tap(".tool-go");
      assert.equal(await $(".tool-quiz em[data-hit]").count(), 1);
      await tap(".tool-go");
    }
    await $(".tool-quiz .an-big b").waitFor();
    await slide(".tool-bold input", 160);
    await $("[data-bold='-1']").waitFor();
    await slide(".tool-bold input", 109);
    await $("[data-bold='0']").waitFor();
    await whole("precision");
    // Banc de touche, before the match
    await open(`/matchs?${Q}&id=m_38RvUl&competition=l_4WFCIZ&preview=bench&minute=70&ecart=-1`, ".tool-plans .an-row");
    assert.match(await $(".an-finds").innerText(), /70/);
    assert.equal(await $("[data-real-score]").count(), 0);
    const worth = (await $(".tool-plans output").allInnerTexts()).map(number);
    assert.ok(worth[0] >= Math.max(...worth.slice(1)), `${name}: ${worth}`);
    await slide(".tool-form input >> nth=0", 80);
    await page.waitForFunction(() => /minute=80/.test(location.search) && /ecart=-1/.test(location.search) && /preview=bench/.test(location.search));
    await tap(".tool-reds button");
    await $(".tool-reds button[aria-pressed=true]").waitFor();
    await whole("banc");
    // Once it is played: Arsenal 2-4 Real Madrid, 1-2 after 12 minutes, 2-4 at the end (PL-5).
    await open(`/matchs?${Q}&id=m_2ATpSk&competition=l_0bfbkO&view=analyses#bench`, "[data-real-score]");
    const state = () => $(".tool-form .tool-range b").allInnerTexts().then((all) => number(all[1]));
    assert.equal(await state(), -2);
    await slide(".tool-form input >> nth=0", 13);
    assert.equal(await state(), -1, `${name}: the real score at the 13th minute`);
    await tap(".tool-bar .segmented-control button >> nth=1");
    assert.equal(await state(), 1, `${name}: the same moment from the other side`);
    await whole("banc-joue");
  };
  /** From a page to the tool, from a tool to the next page. */
  const ways = async () => {
    // The menus (PL-1, PL-2).
    if (!phone) {
      for (const [menu, view, wait] of [[3, "playersView=finds", ".tool-finds .an-row"], [3, "playersView=compare", ".tool-ideas .an-row"], [2, "clubsView=styles", ".tool-worth .an-row"]]) {
        await open(`/matchs?${Q}`, ".main-nav button");
        // A hover before the page answers opens nothing: leave and come back.
        for (let i = 0; i < 8 && !(await $(`#nav-panel a[href*="${view}"]`).isVisible()); i++) {
          await page.mouse.move(2, 700);
          await $(`.main-nav .nav-button >> nth=${menu}`).hover();
          await page.waitForTimeout(400);
        }
        await $(`#nav-panel a[href*="${view}"]`).click();
        await $(wait).first().waitFor();
        await $(`.main-nav .nav-button >> nth=${menu}`).hover();
        await $(`#nav-panel a[href*="${view}"][aria-current=page]`).waitFor();
        assert.equal(await $("#nav-panel a[aria-current=page]").count(), 1, `${name}: ${view}`);
      }
    }
    // Comparer: a pair offered, one side changed by hand, the other kept (PL-3, PL-4, PL-10).
    await open(`/joueurs?${Q}&playersView=compare`, ".tool-ideas [data-pair]");
    await whole("comparer");
    await tap(".tool-ideas [data-pair]");
    await $("[data-duel-truth] .an-row").first().waitFor();
    const duel = async () => (await asked("duel")).split(",");
    const [first] = await duel();
    await tap(".tool-pickers button[aria-haspopup] >> nth=1");
    await $(".tool-pickers input[type=search]").fill("Haaland");
    await $(".tool-pickers [role=option]", { hasText: "Haaland" }).first().click();
    await page.waitForFunction((id) => location.search.includes(id) && /Haaland/.test(document.querySelector(".tool-pickers").innerText), first);
    await $("[data-duel-truth] .an-row").first().waitFor();
    assert.equal((await duel())[0], first, `${name}: the first player stays`);
    const [a, still, b] = (await $(".tool-score b").allInnerTexts()).map(number);
    assert.equal(a + still + b, await $(".tool-duel .an-row").count());
    await tap(".tool-duel [data-stat=assists]");
    await whole("duel");
    // Another view leaves the players behind.
    await tap(".research-tabs [role=tab] >> nth=1");
    await $(".tool-finds .an-row").first().waitFor();
    assert.equal(await asked("duel"), null);
    // Pépites → Fiabilité → Comparer, with him in place.
    await tap(".an-card a[href*=reliability]");
    await $("#truth-next a[href*=compare]").waitFor();
    const him = await asked("id");
    await tap("#truth-next a[href*=compare]");
    await $(".tool-ideas .an-row").first().waitFor();
    assert.deepEqual(await duel(), [him]);
    // A club's « Points mérités » → « Recruter », for the same player → his duel with the one who leaves.
    await open(`/clubs?${Q}&id=t_1cpjqO&clubView=analysis`, "#club-swap button:has-text('→')");
    await tap("#club-swap button:has-text('→')");
    await $(".tool-signings button").first().waitFor();
    const leaving = await asked("joueur");
    assert.match(leaving, /^p_/, `${name}: the way to « Recruter » names a player (LK-7)`);
    assert.equal(await asked("clubView"), "signing");
    await tap(".an-card a[href*=duel]");
    await $("[data-duel-truth] .an-row, .tool-pickers").first().waitFor();
    assert.equal((await duel())[0], leaving);
    // A player's page → who to sign in his place.
    await open(`/joueurs?${Q}&id=p_217YMB&playerView=analysis`, "#player-swap a[href*=signing]");
    await tap("#player-swap a[href*=signing]");
    await $(".tool-signings button").first().waitFor();
    assert.match(await $(".tool-bar").innerText(), /Mbapp/);
    // A forecast → its record in the same league, and its bench.
    await open(`/matchs?${Q}&id=m_38RvUl&competition=l_4WFCIZ`, "[data-track-record]");
    assert.match(await $("[data-track-record]").innerText(), /\d+\s?%[\s\S]*\d+\s?%/);
    await whole("avant-match");
    await tap("[data-bench-link] button");
    await $(".tool-plans .an-row").first().waitFor();
    assert.equal(await asked("preview"), "bench");
    await open(`/competitions?${Q}&id=l_3FJFUl`, ".sb-note a[href*=record]");
    await tap(".sb-note a[href*=record]");
    await $(".tool-wild a").first().waitFor();
    assert.match(await $(".tool-bar").innerText(), /Ligue 1/);
    // A club's style → the map, on that club.
    await open(`/clubs?${Q}&id=t_1cpjqO&clubView=style`, "a[href*='clubsView=styles']");
    await tap("a[href*='clubsView=styles']");
    await $("#atlas-club").waitFor();
    assert.match(await $("#atlas-club").innerText(), /Bayern/);
    // A broken address gives the tool's own choice (LK-3).
    await open(`/joueurs?${Q}&playersView=finds&poste=Z&moins=abc`, ".tool-finds .an-row");
    assert.match(await $(".tool-bar .tool-range b").innerText(), /900/);
    // Seen while walking the site: one Elo scale (WK-1), and no broken picture on Mbappé's page (WK-5).
    await open(`/nations?${Q}&id=t_2ysHaw`, "main button:has-text('2021')");
    assert.equal(await $("main button:has-text('1930'), main button:has-text('2000')").count(), 0, `${name}: an Elo on two scales`);
    await whole("nation");
    const lost = [];
    page.on("response", (r) => r.status() === 404 && /celebrations/.test(r.url()) && lost.push(r.url()));
    await open(`/joueurs?${Q}&id=p_217YMB`, ".ps-identity h1");
    await whole("joueur");
    assert.deepEqual(lost, []);
    if (!phone) {
      const gap = await page.evaluate(() => document.querySelector(".ps-identity .player-actions").getBoundingClientRect().top - document.querySelector(".ps-identity").getBoundingClientRect().top);
      assert.ok(gap >= 8, `${name}: the actions touch the banner's edge (${gap})`);
    }
    if (!phone) {
      await open("/power-ranking", ".rb-small tbody td");
      const [start, low, peak, current] = (await $(".rb-small").first().locator("tbody td").allInnerTexts()).map((v) => number(v.replace(/\s/g, "").replace(lang === "en" ? "," : "_", "")));
      assert.ok(low <= start && low <= current && peak >= start && peak >= current, `${name}: ${[start, low, peak, current]}`);
    }
  };
  try {
    if (part !== "ways") await tools();
    if (part !== "tools") await ways();
    assert.deepEqual(errors, [], name);
    return `ok ${name} ${part}`;
  } finally {
    await browser.close();
  }
}
const SCREENS = [[chromium, 1440, 900], [webkit, 390, 844], [webkit, 320, 640], [chromium, 1100, 760, "en"], [webkit, 1440, 900], [chromium, 1440, 900, "de"], [webkit, 390, 844, "ru"]];
const wanted = SCREENS.filter(([e, w, , l = "fr"]) => !only || only === `${e.name()}-${w}-${l}`);
for (const screen of wanted) console.log(await run(screen));
