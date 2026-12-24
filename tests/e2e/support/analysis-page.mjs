// Runs a scenario on a desktop and on two phones, in the languages it is given.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
export const SCREENS = [
  [chromium, 1440],
  [webkit, 1440],
  [webkit, 390],
  [webkit, 320],
];

export async function onScreens(root, out, scenario, screens = SCREENS) {
  await mkdir(out, { recursive: true });
  for (const [engine, width, lang = "fr"] of screens) {
    const phone = width < 600,
      theme = phone ? "light" : "dark";
    const name = `${engine.name()}-${width}${lang === "fr" ? "" : `-${lang}`}`;
    const browser = await engine.launch();
    try {
      const context = await browser.newContext({
        viewport: { width, height: phone ? 844 : 950 },
        locale: lang,
        colorScheme: theme,
        ...(phone
          ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
          : {}),
      });
      await context.addCookies([{ name: "vega.lang", value: lang, url: root }]);
      await context.addInitScript((value) => {
        if (location.protocol === "about:") return;
        localStorage.setItem(
          "vega.consent.v1",
          JSON.stringify({ measurement: false, at: new Date().toISOString() }),
        );
        localStorage.setItem("statarena.theme", value);
      }, theme);
      const page = await context.newPage();
      page.setDefaultTimeout(60000);
      const errors = [];
      page.on("pageerror", (error) => {
        // How WebKit reports a read cancelled by leaving the page.
        if (!/due to access control checks/.test(error.message))
          errors.push(error.message);
      });
      page.on("console", (m) => {
        if (
          m.type() === "error" &&
          /hydrat|unique.*key|TypeError/i.test(m.text())
        )
          errors.push(m.text().slice(0, 200));
      });
      const $ = (selector) => page.locator(selector);
      const act = (locator) => (phone ? locator.tap() : locator.click());
      const snap = async (state) => {
        const wide = await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        );
        assert.ok(wide <= 0, `${name} ${state}: the page scrolls sideways`);
        // A key shown as is: a text missing from this language's pack.
        assert.doesNotMatch(
          await $("[data-analysis]").first().innerText(),
          /analysis\.[a-z]+|\{[a-z]+\}|\bNaN\b|\bundefined\b/,
          `${name} ${state}`,
        );
        await page.screenshot({
          path: `${out}/${name}-${state}.png`,
          fullPage: true,
          animations: "disabled",
        });
      };
      const open = (path, query) => {
        const url = new URL(path, root);
        for (const [key, value] of Object.entries(query))
          url.searchParams.set(key, value);
        return page.goto(url.href, { waitUntil: "domcontentloaded" });
      };
      await scenario({ page, $, act, snap, open, phone, width, lang, name });
      assert.deepEqual(errors, [], name);
      console.log("ok", name);
    } finally {
      await browser.close();
    }
  }
}
