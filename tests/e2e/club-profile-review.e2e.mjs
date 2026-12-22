// Exercise a real club page with multiple competitions, multiple benchmarks and recent fixtures.
// PLAYWRIGHT_CORE=... node tests/e2e/club-profile-review.e2e.mjs ORIGIN OUT
import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, out] = process.argv;
const match = new URL(
  "/clubs?season=2026%2F2027&focus=europe&id=t_1gkhxH",
  origin,
);
const lang = process.env.LANG_CODE || "fr",
  theme = process.env.THEME || "dark";
const labels = JSON.parse(
  await readFile(
    new URL(
      "../../dashboard/frontend/public/i18n/details/" + lang + ".json",
      import.meta.url,
    ),
    "utf8",
  ),
);
const report = { lang, theme, errors: [], screens: [] };
await mkdir(out, { recursive: true });
const b = await chromium.launch();
try {
  for (const width of (process.env.WIDTHS || "1440,1067,768,390,320")
    .split(",")
    .map(Number)) {
    const p = await b.newPage({
      locale: lang,
      timezoneId: "Europe/Paris",
      colorScheme: theme,
      viewport: { width, height: width > 640 ? 940 : 844 },
      isMobile: width <= 640,
      hasTouch: width <= 640,
    });
    await p
      .context()
      .addCookies([{ name: "vega.lang", value: lang, url: origin }]);
    await p.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem("statarena.language", lang);
        localStorage.setItem("statarena.theme", theme);
      },
      { lang, theme },
    );
    p.on("pageerror", (error) =>
      report.errors.push([width, error.message.slice(0, 200)]),
    );
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydration|React error|unique.*key|TypeError|ReferenceError/i.test(
          m.text(),
        )
      )
        report.errors.push([width, m.text().slice(0, 190)]);
    });
    p.setDefaultTimeout(15500);
    const $ = (s) => p.locator(s),
      panel = $("#club-profile-panel");
    const tab = (k) =>
      p.getByRole("tab", { name: labels["club.tab." + k], exact: true });
    const group = (k) =>
      panel.getByRole("group", { name: labels["club." + k], exact: true });
    const snap = async (name) => {
      await p.mouse.move(1, 1);
      await p.evaluate(async () => {
        await document.fonts.ready;
        document.activeElement?.blur();
        window.scrollTo(0, 0);
      });
      const size = await p.evaluate(() => [
        document.documentElement.scrollWidth,
        document.documentElement.clientWidth,
        document.documentElement.scrollHeight,
      ]);
      assert(
        size[0] <= size[1] + 1,
        "overflow " + width + " " + name + " " + size.join(" "),
      );
      const file = name + "-" + width + ".png";
      const viewport = p.viewportSize();
      // Keep mobile's fixed toolbar at the foot of the gallery capture.
      if (width <= 640) await p.setViewportSize({ width, height: size[2] });
      try {
        await p.screenshot({
          path: join(out, file),
          fullPage: true,
          animations: "disabled",
        });
      } finally {
        if (width <= 640) await p.setViewportSize(viewport);
      }
      report.screens.push({ file, size });
    };
    await p.goto(match.href, { waitUntil: "domcontentloaded" });
    await $(".consent button").last().click();
    await panel.locator("svg[role=img]").first().waitFor();
    assert.equal(
      await $('[role=tab][aria-controls="club-profile-panel"]').count(),
      10,
    );
    const links = panel.locator('a[href*="/matchs?"]');
    await links.nth(5).waitFor();
    assert.equal(await links.count(), 6);
    assert.equal(await panel.locator(".club-overview-info").count(), 0);
    assert.equal(await group("expected.competitionAria").count(), 0);
    // A visible match link can still hide published xG or clip the last probability.
    const expectedGoals = links.locator('[title^="xG "]');
    assert((await expectedGoals.count()) > 0, "missing xG in recent fixtures");
    for (const cell of await expectedGoals.all()) {
      const values = cell.locator("small");
      assert(await values.isVisible(), `hidden xG at ${width}px`);
      assert.equal(await values.innerText(), await cell.getAttribute("title"));
      assert(
        await cell.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
        `clipped xG at ${width}px`,
      );
    }
    const forecasts = links.locator('[role="img"]:visible:has(b[data-result])');
    await forecasts.first().waitFor();
    for (const forecast of await forecasts.all()) {
      assert(
        await forecast.evaluate((el) => {
          const last = el.querySelector("b:last-child").getBoundingClientRect();
          return (
            last.right <= el.parentElement.getBoundingClientRect().right + 1
          );
        }),
        `clipped forecast at ${width}px`,
      );
    }
    await snap("overview");
    await group("perf.title").getByRole("button").last().click();
    await panel.locator("table tbody tr").nth(11).waitFor();
    await p.waitForURL(/#values$/);
    await snap("values");
    await p.reload({ waitUntil: "domcontentloaded" });
    await panel.locator("table tbody tr").nth(11).waitFor();
    await group("perf.title").getByRole("button").first().click();
    await tab("stats").click();
    await group("stats.familyAria")
      .getByRole("button", { name: labels["club.expected.title"], exact: true })
      .click();
    await p.waitForURL(/clubView=stats.*#expected/);
    const comps = group("expected.competitionAria").getByRole("button");
    await comps.nth(1).waitFor();
    await panel
      .locator("table tbody tr")
      .filter({ hasText: /Arsenal/i })
      .first()
      .waitFor();
    await snap("expected");
    await comps.nth(1).click();
    assert.equal(await comps.nth(1).getAttribute("aria-pressed"), "true");
    await p.reload({ waitUntil: "domcontentloaded" });
    await comps.nth(1).waitFor();
    await tab("info").click();
    await panel.locator(".club-overview-info").waitFor();
    await panel
      .getByText(/Emirates Stadium/i)
      .first()
      .waitFor();
    await p.waitForURL(/clubView=info$/);
    await panel
      .locator(".club-overview-info img")
      .evaluateAll((images) =>
        Promise.all(
          images
            .filter((i) => i.complete && i.naturalWidth)
            .map((i) => i.decode().catch(() => null)),
        ),
      );
    await snap("information");
    await tab("overview").click();
    await links.nth(5).waitFor();
    await links.first().click();
    await p.waitForURL(/\/matchs\?.*id=m_/);
    await $(".ms-banner").first().waitFor();
    console.log("OK", width, lang);
    await p.close();
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(join(out, "review.json"), JSON.stringify(report, null, 2));
  await b.close();
}
