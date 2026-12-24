// « Évolution », the second view of a club's « Analyse » tab (docs/FAILURE_MODES_CLUB_EVOLUTION.md), on real data.
//
//   node tests/e2e/club-evolution.e2e.mjs [origin] [output] [engine-width-lang]
//
// The club is the league's most changed one today, not a name: seasons move on.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
const { chromium, webkit } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const [root = "http://127.0.0.1:3310", out = "dashboard/outputs/club-evolution", only = ""] = process.argv.slice(2);
await mkdir(out, { recursive: true });

const NOW = "2026/2027", PAST = "2024/2025";
const BAYERN = "t_1cpjqO", UNITED = "t_2I313i";
const number = (text) => parseFloat(text.replace(/[^\d,.−+-]/g, "").replace("−", "-").replace(",", "."));

async function run([engine, width, height, lang = "fr"]) {
  const name = `${engine.name()}-${width}-${lang}`, phone = width < 600, theme = width === 390 || width === 1100 ? "light" : "dark";
  const browser = await engine.launch(), errors = [];
  const visit = async () => {
    const context = await browser.newContext({ viewport: { width, height }, locale: lang, colorScheme: theme, ...(phone ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 } : {}) });
    await context.addCookies([{ name: "vega.lang", value: lang, url: root }]);
    await context.addInitScript((t) => {
      localStorage.setItem("vega.consent.v1", JSON.stringify({ measurement: false, at: new Date().toISOString() }));
      localStorage.setItem("statarena.theme", t);
    }, theme);
    const page = await context.newPage();
    page.setDefaultTimeout(25000);
    page.on("pageerror", (e) => !/due to access control checks/.test(e.message) && errors.push(e.message.slice(0, 200)));
    page.on("console", (m) => m.type() === "error" && /hydrat|unique.*key|TypeError|ReferenceError/i.test(m.text()) && errors.push(m.text().slice(0, 200)));
    const asked = [], published = [];
    page.on("request", (r) => /\/api\/read\/league/.test(r.url()) && asked.push(new URL(r.url()).searchParams.get("league")));
    page.on("response", async (r) => {
      if (/\/api\/forecasts\/season/.test(r.url()) && r.ok()) published.push(await r.json().catch(() => null));
    });
    const $ = (selector) => page.locator(selector);
    const tap = (selector) => (phone ? $(selector).first().tap() : $(selector).first().click());
    const open = async (club, { season = NOW, view = "evolution" } = {}) => {
      await page.goto(`${root}/clubs?season=${encodeURIComponent(season)}&focus=europe&id=${club}&clubView=${view}`, { waitUntil: "domcontentloaded" });
      await $("[data-analysis] .an-views").waitFor();
    };
    const whole = async (state) => {
      await page.waitForTimeout(250); // a drawing is measured one frame after it appears
      const seen = await page.evaluate(() => {
        const view = document.querySelector("[data-analysis]");
        return {
          wide: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          text: view.innerText,
          labels: [...view.querySelectorAll("[aria-label],[data-tip]")].map((n) => `${n.getAttribute("aria-label")} ${n.dataset.tip || ""}`).join(" "),
          out: [...view.querySelectorAll("*")].filter((n) => { const r = n.getBoundingClientRect(); return r.width && r.right > innerWidth + 1; }).slice(0, 3).map((n) => n.outerHTML.slice(0, 80)),
        };
      });
      assert.ok(seen.wide <= 0, `${name} ${state}: scrolls sideways by ${seen.wide}`);
      assert.deepEqual(seen.out, [], `${name} ${state}: past the edge`);
      assert.doesNotMatch(seen.text, /analysis\.|club\.|\{[a-z]+\}|\bNaN\b|\bundefined\b|\bnull\b|Infinity/i, `${name} ${state}`);
      assert.doesNotMatch(seen.labels.replace(/\bnull /g, ""), /analysis\.|\{[a-z]+\}|\bNaN\b|\bundefined\b|Infinity/, `${name} ${state} labels`);
      await page.screenshot({ path: `${out}/${name}-${state}.png`, fullPage: true, animations: "disabled" });
    };
    return { context, page, $, tap, open, whole, asked, published };
  };
  const finds = ($) => $("[data-club-evolution] .an-finds b").allInnerTexts();
  const split = ($) => $(".ev-split").getAttribute("aria-valuenow").then(Number);
  /** EV-1, on the page: before + the parts = after. */
  const closes = async ($) => {
    const [before, ...rest] = (await $(".ev-why .an-row > b").allInnerTexts()).map(number), after = rest.pop();
    const sum = before + rest.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - after) < 0.045, `${name}: ${before} + ${rest} is not ${after}`);
    assert.ok(Math.abs(number((await finds($))[0]) - (after - before)) < 0.015, `${name}: the gap`);
  };

  try {
    {
      const { context, page, $, tap, open, whole, asked, published } = await visit();
      await open(BAYERN);
      await $("[data-club-evolution] .an-finds b").nth(3).waitFor();
      await $(".ev-who a.an-row").first().waitFor();
      await $(".ev-top a.an-row").nth(5).waitFor();
      assert.equal(new Set(asked).size, 1, `${name}: EV-18 one league is read, not ${[...new Set(asked)]}`);
      const n = await $(".ev-level [data-cut]").count(), best = await split($), first = await finds($);
      assert.ok(n >= 10 && best >= 4 && best <= n - 4, `${name}: ${best} of ${n}`);
      await closes($);
      await whole("bayern");
      await $(".ev-who .face img").first().scrollIntoViewIfNeeded();
      await page.waitForFunction(() => [...document.querySelectorAll(".ev-who .face img")].some((i) => i.naturalWidth > 0));

      // Another split: by hand, by touch, by the keyboard, kept inside (EV-5), then the sharpest again.
      const line = $(".ev-split");
      await line.focus();
      await page.keyboard.press(best > 4 ? "ArrowLeft" : "ArrowRight");
      assert.equal(await split($), best > 4 ? best - 1 : best + 1);
      assert.notEqual((await finds($))[0], first[0]);
      await closes($);
      await tap("[data-cut='0']");
      assert.equal(await split($), 4);
      await tap(`[data-cut='${n - 1}']`);
      assert.equal(await split($), n - 4);
      await closes($);
      if (!phone) {
        await line.scrollIntoViewIfNeeded();
        const box = await $(".ev-level").boundingBox(), handle = await line.boundingBox();
        await page.mouse.move(handle.x + handle.width / 2, handle.y + 90);
        await page.mouse.down();
        await page.mouse.move(box.x + (box.width * 5) / n, handle.y + 90, { steps: 6 });
        await page.mouse.up();
        assert.equal(await split($), 5, `${name}: dragged`);
      }
      await tap("#evo-level .segmented-control button >> nth=0");
      assert.equal(await split($), best);
      assert.deepEqual((await finds($)).slice(0, 3), first.slice(0, 3));

      // EV-13: nothing kept is the published season, exactly.
      const team = published.map((p) => (p?.data ?? p)?.teams?.find((t) => t.id === BAYERN)).find(Boolean);
      const outs = async () => (await $(".ev-outs dd").allInnerTexts()).map(number);
      const today = await outs();
      assert.equal(today[0], Math.round(team.projectedPoints), `${name}: points`);
      assert.ok(Math.abs(today[1] - 100 * team.places[0]) <= 0.51, `${name}: title ${today[1]} for ${team.places[0]}`);
      await $(".ev-slide input").evaluate((node) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(node, "100");
        node.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const falls = number(first[0]) < 0;
      await page.waitForFunction(([before, down]) => { const v = parseFloat(document.querySelector(".ev-outs dd").innerText); return down ? v < before : v > before; }, [today[0], falls]);
      await whole("bayern-dure");

      await tap(".ev-chip");
      assert.ok((await $(".ev-play .an-row").count()) > 8);

      // The five leagues, on request; then another club, which starts from its own split (EV-16).
      await tap("#evo-map .segmented-control button >> nth=1");
      await page.waitForFunction(() => document.querySelectorAll("#evo-map .an-points > a").length > 80);
      assert.equal(new Set(asked).size, 5, `${name}: five leagues`);
      await whole("cinq-championnats");
      const other = $(".ev-top a.an-row:not([data-on=true])").first(), named = await other.locator("strong").innerText();
      await (phone ? other.tap() : other.click());
      await page.waitForFunction(() => !document.querySelector(".team-hero-name")?.textContent.includes("Bayern"));
      assert.ok((await page.locator(".team-hero-name").innerText()).includes(named.split(" ")[0]), `${name}: opened ${named}`);
      await $("[data-club-evolution] .an-finds b").nth(2).waitFor();
      assert.match(page.url(), /clubView=evolution/);
      await closes($);
      await context.close();
    }
    {
      // The two views of « Analyse », and the address.
      const { context, page, $, tap, open, whole } = await visit();
      await open(UNITED, { view: "analysis" });
      await $("[data-club-analysis]").waitFor();
      assert.equal(await $("[data-club-evolution]").count(), 0);
      await tap("[data-view=evolution]");
      await $("[data-club-evolution] .ev-split").waitFor();
      assert.match(page.url(), /clubView=evolution/);
      await page.reload({ waitUntil: "domcontentloaded" });
      await $("[data-club-evolution] .ev-split").waitFor();
      // A coach who came during the season has his own split.
      const coach = $("#evo-level .segmented-control button").nth(1);
      if (await coach.count()) {
        await (phone ? coach.tap() : coach.click());
        assert.equal(await coach.getAttribute("aria-pressed"), "true");
        const from = await split($), widths = await $(".ev-coaches span").evaluateAll((list) => list.map((n) => parseFloat(n.style.width)));
        assert.equal(Math.round((widths.slice(0, -1).reduce((a, b) => a + b, 0) / 100) * (await $("[data-cut]").count())), from);
        await closes($);
        await whole("entraineur");
      }
      await tap("[data-view=analysis]");
      await $("[data-club-analysis]").waitFor();
      assert.match(page.url(), /clubView=analysis/);
      await context.close();
    }
    {
      // EV-15: a finished season has a test, and nothing to project.
      const { context, page, $, open, whole } = await visit();
      await open(BAYERN, { season: PAST });
      await $(".ev-split").waitFor();
      await $(".ev-top a.an-row").nth(5).waitFor();
      assert.equal(await $("[data-cut]").count(), 34);
      assert.equal(await $("#evo-next").count(), 0);
      assert.equal((await finds($)).length, 3);
      await closes($);
      await whole("saison-finie");
      // EV-9: a league without xG says so.
      const club = await page.evaluate(async ([api, season]) => {
        const read = await (await fetch(`${api}/api/read/league?${new URLSearchParams({ season, league: "l_47077Y", detail: "summary", played: "1", limit: "20" })}`)).json(); // 3. Liga
        const matches = read.data?.matches ?? [];
        return matches.length && matches.every((m) => !m.stats?.some((s) => s.key === "expected_goals" && s.home != null)) ? matches[0].home.id : null;
      }, ["https://dngp6kh9jx2bl.cloudfront.net", NOW]);
      if (club) {
        await open(club);
        await $("[data-club-evolution] .chart-empty").waitFor();
        assert.equal(await $(".ev-split").count(), 0, `${name}: nothing to split without xG`);
        assert.equal(await $("[data-club-evolution] .an-views").count(), 1);
        await whole("sans-xg");
      }
      console.log(`${name}: league without xG ${club ? "checked with " + club : "not checked"}`);
      await context.close();
    }
    assert.deepEqual(errors, [], name);
    return `ok ${name}`;
  } finally {
    await browser.close();
  }
}

const SCREENS = [
  [chromium, 1440, 900],
  [webkit, 1440, 900],
  [chromium, 1100, 760, "en"],
  [webkit, 390, 844],
  [webkit, 320, 640],
  [webkit, 390, 844, "de"],
  [chromium, 1440, 900, "ru"],
];
const wanted = SCREENS.filter(([engine, width, , lang = "fr"]) => !only || only === `${engine.name()}-${width}-${lang}`);
assert.ok(wanted.length, `unknown screen ${only}`);
for (const screen of wanted) console.log(await run(screen));
