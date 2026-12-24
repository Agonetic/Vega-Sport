// node tests/e2e/match-preview.e2e.mjs [origin] [screenshots directory]
// After Crystal Palace–Arsenal (27 Dec 2026), set MATCH_PREVIEW_URL to the path or URL
// of an upcoming league game with forecasts, players and previous meetings.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium, webkit, devices } = require(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [
  ,
  ,
  root = "http://127.0.0.1:3299",
  dir = "dashboard/outputs/preview16/e2e",
] = process.argv;
const match = new URL(
  process.env.MATCH_PREVIEW_URL ||
    "/matchs?season=2026%2F2027&focus=europe&id=m_0QC6gL&competition=l_4WFCIZ&view=context",
  root,
);
match.searchParams.set("view", "context");
match.searchParams.delete("preview");
const id = match.searchParams.get("id");
assert.ok(id, "MATCH_PREVIEW_URL must identify an upcoming match");
await mkdir(dir, { recursive: true });

for (const width of [1440, 390, 320]) {
  const mobile = width < 600;
  const browser = await (mobile ? webkit : chromium).launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? devices["iPhone 13"] : {}),
      viewport: { width, height: mobile ? 844 : 960 },
      locale: "fr",
      colorScheme: mobile ? "light" : "dark",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: match.origin }]);
    await page.addInitScript(() =>
      localStorage.setItem(
        "vega.consent.v1",
        JSON.stringify({ measurement: false, at: new Date().toISOString() }),
      ),
    );
    const click = (node) => (mobile ? node.tap() : node.click());
    const card = (name) => page.locator('[data-preview="' + name + '"]');
    const nav = page.getByRole("navigation", { name: "Contexte", exact: true });
    const button = (parent, name) =>
      parent.getByRole("button", { name, exact: true });
    const check = async (section, label, content) => {
      await page.waitForURL(
        (u) =>
          u.searchParams.get("id") === id &&
          u.searchParams.get("preview") === section,
      );
      await content.waitFor();
      await nav
        .getByRole("button", { name: label, exact: true, pressed: true })
        .waitFor();
      assert.equal(await nav.locator('[aria-pressed="true"]').count(), 1);
      const open = await page
        .locator("[data-preview-section]:not([hidden])")
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.previewSection));
      assert.deepEqual(open, section ? [section] : []);
      assert.equal(await card("form").isVisible(), !section);
    };
    const capture = async (section) => {
      await page.evaluate(() => document.fonts.ready);
      // The player table and navigation may scroll independently on phones.
      const overflow = await page
        .locator("html,body,main,[data-preview]:visible")
        .evaluateAll((nodes) =>
          nodes.flatMap((node) => {
            const { left, right } = node.getBoundingClientRect();
            if (
              left < -1 ||
              right > window.innerWidth + 1 ||
              (!node.hasAttribute("data-preview") &&
                node.scrollWidth > node.clientWidth + 1)
            )
              return [
                [
                  node.dataset.preview || node.tagName,
                  left,
                  right,
                  node.scrollWidth,
                ],
              ];
            return [];
          }),
        );
      assert.deepEqual(overflow, [], section + " at " + width + "px");
      const clipped = await page
        .locator(
          '[data-upcoming], .match-view-tabs, [data-preview] footer:visible, [data-preview] .segmented-control:visible, [data-preview="stakes"] table:visible, [data-preview="similar"] table:visible',
        )
        .evaluateAll((nodes) =>
          nodes
            .filter(
              (el) =>
                el.scrollWidth > el.clientWidth + 1 ||
                el.getBoundingClientRect().right > window.innerWidth + 1,
            )
            .map((el) => [el.tagName, el.clientWidth, el.scrollWidth]),
        );
      assert.deepEqual(clipped, [], section + " controls at " + width + "px");
      await page.screenshot({
        path: dir + "/" + width + "-" + section + ".png",
        fullPage: true,
        scale: "css",
        animations: "disabled",
      });
    };
    await page.goto(match.href, { waitUntil: "domcontentloaded" });
    const scores = card("scores");
    const likely = scores.locator("[data-score-cell][data-likely]");
    await check(null, "Pronostic", likely);
    await card("model").waitFor();
    await capture("main");
    await click(button(scores, "Buts"));
    await scores.locator("[data-goals-view]").waitFor();
    assert.equal(
      await scores.locator("[data-goals-view] [data-side]").count(),
      2,
    );
    assert.equal(await likely.isVisible(), false);
    await click(button(scores, "Score exact"));
    await likely.waitFor();

    const form = card("form");
    await click(button(form, "5"));
    await click(button(nav, "Forme"));
    await page.waitForURL((u) => u.searchParams.get("preview") === "form");
    assert.equal(await scores.isVisible(), false);
    await form.waitFor();
    const charts = form.locator("[data-form-row]");
    assert.deepEqual(
      await charts.evaluateAll((rows) =>
        rows.map((row) => row.querySelectorAll("[data-form-match]").length),
      ),
      [5, 5],
    );
    const first = charts.first().locator("[data-form-match]").first();
    await click(first);
    assert.equal(await first.getAttribute("aria-pressed"), "true");
    assert.equal(
      await charts
        .first()
        .locator('[data-form-match][aria-pressed="true"]')
        .count(),
      1,
    );

    for (const [section, label, content] of [
      ["players", "Joueurs", card("players").locator("tbody tr").first()],
      ["style", "Style collectif", card("face")],
      [
        "history",
        "Confrontations précédentes",
        card("h2h").locator("a").first(),
      ],
      [
        "stakes",
        "L’enjeu au classement",
        card("stakes").locator("tr[data-side]").first(),
      ],
    ]) {
      await click(button(nav, label));
      await check(section, label, content);
      if (mobile && section === "players") {
        const pinned = await content
          .locator("td")
          .first()
          .evaluate((cell) => {
            const scroller = cell.closest("table").parentElement;
            const before = cell.getBoundingClientRect().left;
            scroller.scrollLeft = scroller.scrollWidth;
            const delta = cell.getBoundingClientRect().left - before;
            scroller.scrollLeft = 0;
            return delta;
          });
        assert.ok(
          Math.abs(pinned) < 2,
          "player name stays visible during horizontal scrolling",
        );
      }
      if (section === "history") {
        const previous = new URL(
          await content.getAttribute("href"),
          match.origin,
        );
        assert.match(previous.pathname, /^\/matchs\/?$/);
        assert.ok(previous.searchParams.get("id"));
        assert.notEqual(previous.searchParams.get("id"), id);
      }
      if (section === "stakes") {
        // A shared link must restore the standings once async league data arrives.
        await page.reload({ waitUntil: "domcontentloaded" });
        await check(section, label, content);
        assert.equal(await card("stakes").locator("tr[data-side]").count(), 2);
      }
      await capture(section);
    }
    await click(button(nav, "Pronostic"));
    await check(null, "Pronostic", likely);
    assert.deepEqual(errors, []);
    console.log("PASS match preview", width, id);
  } finally {
    await browser.close();
  }
}
