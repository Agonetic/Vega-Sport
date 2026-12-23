// node tests/e2e/nation-profile.e2e.mjs [origin] [screenshots directory]
// Exercise France's profile with its real match history and tournament squad.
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
  root = "http://127.0.0.1:3297",
  dir = "dashboard/outputs/nation15/e2e",
] = process.argv;
const url = new URL(
  "/nations?season=2026%2F2027&focus=europe&id=t_2ysHaw",
  root,
);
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
    page.on("pageerror", (error) => errors.push(error.message));
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    await page.addInitScript(() =>
      localStorage.setItem(
        "vega.consent.v1",
        JSON.stringify({ measurement: false, at: new Date().toISOString() }),
      ),
    );

    const click = (node) => (mobile ? node.tap() : node.click());
    const panel = page.locator("#nation-panel");
    const tab = (key) =>
      page.locator(
        '[role="tab"][aria-controls="nation-panel"][id$="-' + key + '"]',
      );
    const verifyTab = async (key) => {
      await page.waitForURL(
        (u) =>
          u.searchParams.get("id") === url.searchParams.get("id") &&
          u.searchParams.get("nationView") ===
            (key === "overview" ? null : key),
      );
      const selected = tab(key).and(page.getByRole("tab", { selected: true }));
      await selected.waitFor();
      assert.equal(
        await panel.getAttribute("aria-label"),
        (await selected.innerText()).trim(),
      );
    };
    const save = async (name) => {
      await page.evaluate(() => document.fonts.ready);
      // The mobile hero intentionally reaches into both page gutters.
      const bounds = await page.locator(".team-hero").boundingBox();
      assert.ok(
        bounds && bounds.x >= -1 && bounds.x + bounds.width <= width + 1,
      );
      const overflow = await page
        .locator(
          "html,main,.team-layout > div,.team-hero,.team-hero-figs,#nation-panel,#nation-panel .table-scroll,#nation-panel .segmented-control",
        )
        .evaluateAll((nodes) =>
          nodes
            .filter((node) => node.scrollWidth > node.clientWidth + 1)
            .map((node) => [
              node.id || node.tagName,
              node.scrollWidth,
              node.clientWidth,
            ]),
        );
      assert.deepEqual(overflow, [], name + " at " + width + "px");
      // Five views scroll in their row on a phone: the open one is in sight.
      const open = await page
        .locator('.research-tabs [aria-selected="true"]')
        .boundingBox();
      assert.ok(
        open && open.x >= 0 && open.x + open.width <= width + 1,
        name + ": the open tab is out of sight",
      );
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".png",
        fullPage: true,
        scale: "css",
        animations: "disabled",
      });
    };

    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await page
      .locator(".team-hero-name")
      .filter({ hasText: "France" })
      .waitFor();
    await verifyTab("overview");
    const points = panel.getByRole("img", { name: /Elo/ }).locator("circle");
    const ranges = panel
      .getByRole("group", { name: "Période de l’Elo" })
      .getByRole("button");
    await points.first().waitFor();
    const recent = await points.count();
    assert.equal(await ranges.first().getAttribute("aria-pressed"), "true");
    await click(ranges.last());
    assert.equal(await ranges.last().getAttribute("aria-pressed"), "true");
    assert.ok((await points.count()) > recent);
    await click(ranges.first());
    assert.equal(await points.count(), recent);

    const players = panel.locator("table tbody tr:visible");
    const runs = panel.locator('[title$=" match"],[title$=" matchs"]');
    await panel.locator("[data-result]").first().waitFor();
    assert.equal(await players.count(), 5);
    const previews = await runs.count();
    assert.ok(previews > 0 && previews <= 6);
    await save("overview");

    await click(panel.getByRole("button", { name: /^Les .* joueurs$/ }));
    await verifyTab("players");
    assert.ok((await players.count()) > 5);
    const header = panel.locator("thead th").filter({ hasText: /^Buts\b/ });
    await click(header.getByRole("button"));
    assert.equal(await header.getAttribute("aria-sort"), "descending");
    const index = await header.evaluate((th) => th.cellIndex);
    const scores = await players.evaluateAll(
      (rows, i) => rows.map((row) => row.cells[i].innerText.trim()),
      index,
    );
    for (const score of scores) assert.match(score, /^\d+$/);
    const values = scores.map(Number);
    assert.ok(new Set(values).size > 1);
    assert.deepEqual(
      values,
      [...values].sort((a, b) => b - a),
    );
    await save("players");

    await click(tab("matches"));
    await verifyTab("matches");
    const matches = panel.locator("[data-match]:visible");
    const pager = panel.locator(".pagination");
    const first = await matches.first().innerText();
    await click(pager.locator("button").last());
    assert.match(await pager.locator("span").innerText(), /^2\s*\//);
    assert.notEqual(await matches.first().innerText(), first);

    await click(panel.getByRole("button", { name: /Toutes les compétitions/ }));
    const dialog = panel.locator('dialog[data-pane="competitions"][open]');
    await click(dialog.locator('[data-league="Coupe du monde"]'));
    await click(dialog.locator(".home-settings-action.is-filled"));
    await dialog.waitFor({ state: "hidden" });
    assert.match(await pager.locator("span").innerText(), /^1\s*\//);
    const games = await matches.allInnerTexts();
    assert.ok(games.length > 1);
    for (const game of games) assert.match(game, /Coupe du monde/);
    await save("matches");

    await click(tab("overview"));
    await verifyTab("overview");
    await click(panel.getByRole("button", { name: /^Tout\b/ }));
    await verifyTab("tournaments");
    // Open the URL again to verify that a shared link restores the actual panel.
    await page.reload({ waitUntil: "domcontentloaded" });
    await verifyTab("tournaments");
    const filters = panel.getByRole("group", { name: "Grands tournois" });
    const euro = filters.getByRole("button", { name: "Euro", exact: true });
    const all = filters.getByRole("button", { name: "Tout", exact: true });
    const titles = () => runs.evaluateAll((tiles) => tiles.map((t) => t.title));
    await runs.first().waitFor();
    const archive = await titles();
    assert.ok(archive.length > previews);
    const euros = archive.filter((title) => title.startsWith("Euro "));
    assert.ok(euros.length && euros.length < archive.length);
    await click(euro);
    assert.equal(await euro.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await titles(), euros);
    await save("euro");
    await click(all);
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    assert.deepEqual(await titles(), archive);
    await save("tournaments");
    assert.deepEqual(errors, []);
    console.log("PASS nation profile", width, url.searchParams.get("id"));
  } finally {
    await browser.close();
  }
}
