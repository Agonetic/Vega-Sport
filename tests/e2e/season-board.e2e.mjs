// The league's single table, its club panel and its scatter plot, on live Ligue 1 data.
// PLAYWRIGHT_CORE=… node tests/e2e/season-board.e2e.mjs [origin] [output]
//
// Failure modes checked: a column that leaves a phone's screen, a filter that also changes the
// season's odds, a sort that is not monotonic, a comparison lost on reload, a keystroke in the
// search that closes the panel, a former address that opens the wrong view, and a finished
// season that keeps empty forecast columns.
import { createRequire } from "node:module";
import { mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [
  ,
  ,
  root = "http://127.0.0.1:3301",
  out = "dashboard/outputs/season-board/e2e",
] = process.argv;
await mkdir(out, { recursive: true });
const address = (hash = "", over = {}) => {
  const url = new URL("/competitions", root);
  for (const [key, value] of Object.entries({
    season: "2026/2027",
    focus: "europe",
    id: "l_3FJFUl",
    view: "classement",
    ...over,
  }))
    url.searchParams.set(key, value);
  return url.href + hash;
};
const number = (text) => Number(text.replace("−", "-").replace(",", "."));

for (const [engine, width] of [
  [chromium, 1440],
  [webkit, 1440],
  [chromium, 1024],
  [webkit, 390],
  [webkit, 320],
]) {
  const phone = width < 600;
  const name = `${engine.name()}-${width}`;
  const browser = await engine.launch();
  try {
    const context = await browser.newContext({
      viewport: { width, height: phone ? 844 : 950 },
      locale: "fr",
      colorScheme: phone ? "light" : "dark",
      ...(phone
        ? { isMobile: true, hasTouch: true, deviceScaleFactor: 2 }
        : {}),
    });
    await context.addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    await context.addInitScript(
      (theme) => {
        if (location.protocol === "about:") return;
        localStorage.setItem(
          "vega.consent.v1",
          JSON.stringify({ measurement: false, at: new Date().toISOString() }),
        );
        localStorage.setItem("statarena.theme", theme);
      },
      phone ? "light" : "dark",
    );
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    page.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydrat|unique.*key|TypeError/i.test(m.text())
      )
        errors.push(m.text().slice(0, 200));
    });
    const $ = (s) => page.locator(s);
    const act = (locator) => (phone ? locator.tap() : locator.click());
    const rows = $(".sb-table tbody tr");
    const ids = () => rows.evaluateAll((list) => list.map((r) => r.dataset.id));
    const column = (className) =>
      rows
        .locator("." + className)
        .allTextContents()
        .then((t) => t.map(number));
    const ready = async () => {
      await rows.nth(17).waitFor();
      await $(".sb-strip").first().waitFor({ state: "attached" });
    };
    const fits = async (state) =>
      assert.ok(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth <=
            document.documentElement.clientWidth,
        ),
        `${name} ${state}: the page scrolls sideways`,
      );
    const snap = async (state) => {
      await fits(state);
      await page.screenshot({
        path: `${out}/${name}-${state}.png`,
        fullPage: !(await $("dialog[open]").count()),
        animations: "disabled",
      });
    };
    const choose = async (pill, value) => {
      await act($(`${pill} .home-settings-segment`));
      await act($(`${pill} dialog[open] [data-value="${value}"]`));
      await $(`${pill} dialog`).waitFor({ state: "hidden" });
    };

    await page.goto(address(), { waitUntil: "domcontentloaded" });
    await ready();
    assert.deepEqual(await $(".edition-tools button").allTextContents(), [
      "Classement",
      "Matchs",
      "Joueurs",
    ]);
    const official = await ids();
    const odds = await $(".sb-strip").evaluateAll((list) =>
      Object.fromEntries(
        list.map((s) => [
          s.closest("tr").dataset.id,
          s.nextElementSibling.textContent,
        ]),
      ),
    );

    // On a phone each lens fits, and shows its figures without scrolling.
    if (phone)
      for (const [index, shown] of [
        ["points", ["sb-pts", "sb-duel", "sb-gap"]],
        ["next", width > 340 ? ["sb-next", "sb-nextx"] : ["sb-next"]],
        ["final", ["sb-finish", "sb-proj"]],
      ].entries()) {
        await act($(".sb-lens button").nth(index));
        await $(`.sb-table[data-lens="${shown[0]}"]`).waitFor();
        const visible = await rows
          .first()
          .evaluate((row) =>
            [...row.cells]
              .filter((c) => c.offsetWidth)
              .map((c) => [
                [...c.classList].find((k) => !/^sb-(num|soft)$/.test(k)),
                c.getBoundingClientRect().right <= innerWidth,
              ]),
          );
        assert.deepEqual(
          visible,
          [["sb-club-col", true], ...shown[1].map((c) => [c, true])],
          `${name} ${shown[0]}`,
        );
        // One heading for each column group, and none of it cut.
        assert.deepEqual(
          await $(".sb-table thead .sb-key b:visible").evaluateAll((list) =>
            list.map((b) => b.scrollWidth <= b.clientWidth),
          ),
          shown[0] === "points" ? [] : [true],
          `${name} ${shown[0]} heading`,
        );
        await snap(shown[0]);
      }
    else await snap("table");
    if (phone) await act($(".sb-lens button").first());

    for (const [key, className] of phone
      ? [["gap", "sb-gap"]]
      : [
          ["xpts", "sb-xp"],
          ["gap", "sb-gap"],
          ["final", "sb-proj"],
        ]) {
      const button = $(`[data-order="${key}"]`);
      await act(button);
      const down = await column(className);
      assert.ok(down.every(Number.isFinite) && down[0] > down.at(-1), key);
      assert.deepEqual(
        down,
        down.slice().sort((a, b) => b - a),
        key,
      );
      assert.equal(new URL(page.url()).hash, "#" + key);
      await act(button);
      assert.deepEqual(await column(className), down.slice().reverse(), key);
    }
    await act($('[data-order="rank"]'));
    assert.deepEqual(await ids(), official);

    // Filters recount the results. The odds describe the whole season.
    if (phone) await choose(".sb-venue", "away");
    else await act($('[data-split="away"]').first());
    await $('.sb-table[data-split="away"]').waitFor();
    assert.ok(
      await $(".sb-table .sb-chip").evaluateAll(
        (chips) =>
          chips.length === 90 && chips.every((c) => c.dataset.home === "false"),
      ),
    );
    await choose(".sb-period", "5");
    await $('.sb-table[data-last="5"]').waitFor();
    assert.ok((await column("sb-pts")).every((n) => n <= 15));
    assert.equal(
      await $(`tr[data-id="${official[3]}"] .sb-finish .sr-only`).textContent(),
      odds[official[3]],
    );
    assert.equal(new URL(page.url()).hash, "#away/5");
    if (phone) await choose(".sb-venue", "all");
    else await act($('[data-split="all"]').first());
    await choose(".sb-period", "0");
    assert.deepEqual(await ids(), official);

    // Club panel, by keyboard on desktop.
    const second = rows.nth(1).locator(".sb-pick");
    if (phone) await second.tap();
    else {
      await second.focus();
      await page.keyboard.press("Enter");
    }
    const panel = $("#season-club");
    await panel.waitFor();
    assert.equal(new URL(page.url()).hash, "#" + official[1]);
    await panel.locator(".sb-profile > div").nth(8).waitFor();
    assert.equal(await panel.locator(".sb-hist > div").count(), 18);
    assert.equal(
      await panel.locator('.sb-list[data-kind="swings"] li').count(),
      4,
    );
    assert.equal(
      await panel.locator('.sb-list[data-kind="ahead"] li').count(),
      6,
    );
    assert.ok(
      await panel
        .locator(".sb-card")
        .evaluate((c) => c.scrollWidth <= c.clientWidth),
      `${name}: the panel scrolls sideways`,
    );
    await snap("panel");
    if (!phone && width > 1100) {
      // The panel never stretches the page past the table.
      const [table, side] = await page.evaluate(() =>
        [".sb-table", ".sb-panel"].map(
          (s) => document.querySelector(s).getBoundingClientRect().bottom,
        ),
      );
      assert.ok(Math.abs(table - side) <= 2, `table ${table}, panel ${side}`);
      const box = await $(".sb-path").boundingBox();
      await page.mouse.move(box.x + box.width * 0.75, box.y + 60);
      assert.match(
        await panel.locator(".sb-tip").textContent(),
        /Victoire \d+%/,
      );
    }

    // Compare by typing without accents, then with the keyboard only.
    const search = panel.locator("input[role=combobox]");
    await search.fill("paris");
    const found = panel.locator("[role=option]");
    assert.equal(await found.count(), 2);
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    await $(".sb-versus").waitFor();
    const compared = new URL(page.url()).hash.split("/")[1];
    assert.match(compared, /^t_/);
    assert.equal(await panel.count(), 1, "Enter must not close the panel");
    await page.reload({ waitUntil: "domcontentloaded" });
    await $(".sb-versus").waitFor();
    assert.equal(new URL(page.url()).hash, `#${official[1]}/${compared}`);
    await panel.locator('.sb-profile[data-two="true"] > div').nth(8).waitFor();
    await snap("versus");
    await act(panel.locator(".sb-clear"));
    await panel.locator(".sb-kpi").first().waitFor();
    if (phone) await act(panel.locator(".sb-close"));
    else await page.keyboard.press("Escape");
    await panel.waitFor({ state: "detached" });
    assert.equal(new URL(page.url()).hash, "");

    // Scatter: pick an axis, open a club from its crest.
    await act($(".sb-bar button").nth(1));
    await $(".sb-dot").nth(17).waitFor();
    await choose(".sb-axis-y", "possession");
    await $('.sb-cloud[data-y="possession"]').waitFor();
    await page.waitForTimeout(700);
    await snap("scatter");
    await act($(`.sb-dot[data-id="${official[0]}"]`));
    await panel.waitFor();
    assert.equal(new URL(page.url()).hash, `#scatter/${official[0]}`);
    if (phone) {
      // A tap on the page behind closes the sheet.
      await page.touchscreen.tap(width / 2, 40);
    } else await act(panel.locator(".sb-close"));
    await panel.waitFor({ state: "detached" });

    // Former addresses: the projection tab and a shared filter.
    await page.goto(address("#places/" + official[2], { view: "projection" }), {
      waitUntil: "domcontentloaded",
    });
    await ready();
    await panel.waitFor();
    assert.equal(new URL(page.url()).searchParams.get("view"), "classement");
    assert.equal(await $("th.sb-proj").getAttribute("aria-sort"), "descending");
    await page.goto("about:blank");
    await page.goto(address("#xpts/5"), { waitUntil: "domcontentloaded" });
    await ready();
    await $('.sb-table[data-last="5"]').waitFor();
    assert.equal(await $("th.sb-xp").getAttribute("aria-sort"), "descending");

    // The other two tabs, then a fixture and a club profile.
    const tab = (label) =>
      act(
        $(".edition-tools").getByRole("button", { name: label, exact: true }),
      );
    await tab("Matchs");
    await act($(".ls-fixture-options .segmented-control button").nth(1));
    await $('.matchday-schedule[data-list="finished"] .match-row')
      .nth(11)
      .waitFor();
    assert.equal(new URL(page.url()).hash, "#results");
    await fits("matches");
    await tab("Joueurs");
    await $(".league-race-table tbody tr").first().waitFor();
    await fits("players");
    await tab("Classement");
    await ready();
    assert.match(
      await $(".sb-chip").first().getAttribute("href"),
      /\/matchs\/?\?.*id=m_/,
    );

    // A finished season: no fixture and no forecast, so the classic columns return.
    await page.goto("about:blank");
    await page.goto(
      address("", { season: "2025/2026", edition: "2025/2026" }),
      {
        waitUntil: "domcontentloaded",
      },
    );
    await rows.nth(17).waitFor();
    assert.equal(await $(".sb-chip,.sb-strip,.sb-proj").count(), 0);
    assert.equal(await $("th.sb-wdl").count(), 1);
    assert.equal(await $(".sb-lens").count(), 0);
    await snap("finished");
    await act(rows.first().locator(".sb-pick"));
    await panel.waitFor();
    assert.equal(await panel.locator(".sb-hist").count(), 0);
    await panel.locator(".sb-path").waitFor();
    await act(panel.getByRole("link").first());
    await page.waitForURL(/\/clubs\/?\?.*id=t_/);

    assert.deepEqual(errors, []);
    console.log("PASS season board", name);
  } finally {
    await browser.close();
  }
}
