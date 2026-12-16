// PLAYWRIGHT_CORE=... node tests/e2e/platform-controls.e2e.mjs ORIGIN OUT
// Check real, populated screens, including the bottom of short pages on tall displays.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const engines = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, out] = process.argv;
const pages = [
  ["home", "/", ".home-page .home-settings-segment"],
  ["calendar", "/matchs", ".calendar-bar"],
  [
    "match",
    "/matchs?tab=results&id=m_4P6LBN&competition=l_0ALvwF&sourceSeason=2026%2F2027",
    ".match-view-tabs",
  ],
  [
    "club",
    "/clubs?id=t_3CPHHF&clubLeague=l_0ALvwF&clubSeason=2026%2F2027",
    "#club-profile-panel",
  ],
  ["player", "/joueurs?id=p_1DYxFg", ".research-tabs"],
  ["ranking", "/power-ranking?tab=clubs", ".power-tabs"],
  ["clubs", "/clubs", ".matches-view-switch"],
  ["players", "/joueurs", ".research-tabs"],
  ["league", "/competitions?id=l_3FJFUl", ".ls-main"],
  ["cup", "/competitions?id=l_0bfbkO", ".edition-tools .segmented-control"],
  ["nations", "/nations", ".power-tabs"],
  ["awards", "/classement-joueurs", ".ranking-page"],
  ["archives", "/archives", ".archive-line-score, .archive-line-score-pill"],
];
const report = [],
  errors = [];
await mkdir(out, { recursive: true });
const browser = await engines[process.env.BROWSER || "chromium"].launch();
try {
  for (const width of (process.env.WIDTHS || "1440,390")
    .split(",")
    .map(Number)) {
    const context = await browser.newContext({
      locale: "fr",
      timezoneId: "Europe/Paris",
      colorScheme: process.env.THEME || "dark",
      viewport: {
        width,
        height: width >= 2000 ? 1570 : width > 640 ? 940 : 844,
      },
      isMobile: width <= 640,
      hasTouch: width <= 640,
    });
    await context.addCookies([{ name: "vega.lang", value: "fr", url: origin }]);
    const page = await context.newPage();
    page.on("pageerror", (e) =>
      errors.push([page.url(), e.message.slice(0, 170)]),
    );
    for (const [name, path, ready] of pages) {
      const url = new URL(path, origin);
      url.searchParams.set("season", "2026/2027");
      url.searchParams.set("focus", "europe");
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
      if (name === "home") await page.locator(".consent button").last().click();
      try {
        await page.locator(ready).first().waitFor({ timeout: 8000 });
      } catch {
        errors.push([name, width, "missing " + ready]);
      }
      // Let background reads finish before navigating. WebKit can report
      // cancelled requests as access-control errors when a page is unloaded.
      if (process.env.BROWSER === "webkit")
        await page.waitForLoadState("networkidle", { timeout: 12000 });
      await page.evaluate(async () => {
        await document.fonts.ready;
        const visible = [...document.querySelectorAll("main img")].filter(
          (img) =>
            img.getBoundingClientRect().top < innerHeight && img.clientHeight,
        );
        await Promise.race([
          Promise.all(visible.map((img) => img.decode().catch(() => {}))),
          new Promise((resolve) => setTimeout(resolve, 1800)),
        ]);
        await new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      });
      const stats = await page.locator("main").evaluate((main) => {
        const rect = (e) => e.getBoundingClientRect();
        const controls = {};
        const selectors = {
          tab: ".research-tabs>button,.match-view-tabs>button,.matches-view-switch>a,.power-tabs .segmented-control button,.edition-tools .segmented-control button",
          action: ".button-primary,.button-secondary,.pagination .button",
          picker: ".home-settings-segment",
          filter: ".segmented-control button",
          section: ".section-segments a",
        };
        for (const [role, selector] of Object.entries(selectors)) {
          controls[role] = [];
          const seen = new Set();
          for (const e of main.querySelectorAll(selector)) {
            if (!e.clientHeight) continue;
            const style = getComputedStyle(e),
              track = e.parentElement;
            const key = [
              track.className,
              e.className,
              rect(e).height,
              style.fontSize,
              style.borderRadius,
            ].join("/");
            if (seen.has(key)) continue;
            seen.add(key);
            const active = track.querySelector(
              ":scope > :is([aria-selected=true],[aria-current=page],[aria-pressed=true])",
            );
            const selected = active && getComputedStyle(active);
            controls[role].push({
              parent: track.className,
              label: e.textContent.trim().slice(0, 40),
              h: rect(e).height,
              track: rect(track).height,
              font: parseFloat(style.fontSize),
              radius: parseFloat(style.borderRadius),
              pad: parseFloat(style.paddingLeft),
              active: selected && [
                selected.color,
                selected.backgroundColor,
                selected.boxShadow,
                selected.fontWeight,
              ],
            });
          }
        }
        const foot = document.querySelector(".site-footer");
        const inset = parseFloat(
          getComputedStyle(foot.closest(".app-shell")).paddingBottom,
        );
        return {
          footerEnd: Math.round(rect(foot).bottom + scrollY + inset),
          pageHeight: document.documentElement.scrollHeight,
          viewport: innerHeight,
          main: main.className,
          overflow: document.documentElement.scrollWidth - innerWidth,
          gap: Math.round(rect(foot).top - rect(main).bottom),
          controls,
        };
      });
      console.log(
        width,
        name,
        stats.main,
        stats.gap,
        stats.overflow,
        ...Object.entries(stats.controls).map(
          ([k, v]) =>
            k +
            "=" +
            [...new Set(v.map((o) => [o.h, o.font, o.pad].join("/")))].join(
              ",",
            ),
        ),
      );
      report.push({ name, width, ...stats });
      await page.screenshot({
        path: join(out, name + "-" + width + ".png"),
        animations: "disabled",
      });
    }
    await context.close();
  }
} finally {
  await writeFile(
    join(out, "controls.json"),
    JSON.stringify({ errors, report }, null, 2),
  );
  await browser.close();
}
assert.deepEqual(errors, []);
for (const {
  name,
  width,
  overflow,
  gap,
  controls,
  footerEnd,
  pageHeight,
  viewport,
} of report) {
  const label = name + " " + width;
  assert.equal(overflow, 0, label + " horizontal overflow");
  assert.ok(
    Math.abs(footerEnd - pageHeight) <= 1,
    `${label}: footer ends at ${footerEnd}, page ends at ${pageHeight}`,
  );
  assert.ok(
    gap >= 0 && (gap <= 32 || pageHeight === viewport),
    label + " footer gap " + gap,
  );
  for (const tab of controls.tab) {
    assert.equal(tab.h, width <= 640 ? 36 : 34, label + " tab height");
    assert.equal(tab.font, width <= 640 ? 14 : 13, label + " tab size");
    assert.ok(tab.active, label + " active tab");
    assert.equal(tab.active[3], "600", label + " selected weight");
    if (width <= 640) {
      assert.equal(tab.radius, 0, label + " mobile tab");
      assert.match(tab.active[2], /inset/, label + " active underline");
    } else {
      assert.equal(tab.track, 40, label + " desktop track");
      assert.equal(tab.pad, 14, label + " tab padding");
      assert.equal(
        tab.active[1],
        process.env.THEME === "light"
          ? "rgb(11, 13, 15)"
          : "rgb(244, 241, 234)",
        label + " selected background",
      );
    }
  }
  for (const section of controls.section) {
    assert.equal(section.h, 30, label + " section height");
    assert.equal(section.font, 13, label + " section font");
    assert.ok(section.radius >= 15, label + " rounded section");
    assert.ok(section.active, label + " selected section");
  }
  for (const action of controls.action) {
    assert.equal(
      action.h,
      width <= 640 ? 30 : 32,
      label + " " + action.label + " action height",
    );
    assert.equal(action.font, 13, label + " " + action.label + " action font");
    assert.ok(action.radius >= action.h / 2, label + " rounded action");
  }
  for (const picker of controls.picker) {
    assert.equal(
      picker.h,
      width <= 640 ? 30 : 34,
      label + " " + picker.label + " selector height",
    );
    assert.equal(
      picker.font,
      13,
      label + " " + picker.label + " selector font",
    );
  }
}
