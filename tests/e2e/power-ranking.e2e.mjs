// End-to-end test of the local power ranking with the published 2026/27 season.
// Detect filters leaking between boards, clipped controls, stale selection and wrong links.
// Catch duplicate titles (including the condensed phone header), a large footer gap
// on tall displays, pagination skipping a rank after a resize, or overstretched short results.
// The player board should stay full width until a row opens the closable profile.
// A single pager must cross rank 100 in either direction without omissions or repeats.
// A table may overlap the profile even when the viewport itself does not overflow.
// Check for oversized desktop filters, tiny touch targets or a full-width gap between controls.
// Catch missing Elo signs and the wrong position chart for a multi-role player. For Yamal,
// the first published position can be striker (+2.75 progression) rather than his ranked
// role of attacking midfielder (+2.47). Read current values to allow for new publications.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const pw = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
// Run with PLAYWRIGHT_CORE set to the installed package path, plus origin and screenshot directory.
const [, , root, dir] = process.argv;
await mkdir(dir, { recursive: true });
const season = "2026/2027";
const response = await fetch(
  new URL(
    "/api/rankings/level/player?" +
      new URLSearchParams({ season, player: "p_2e0FPo" }),
    root,
  ),
);
assert.ok(
  response.ok,
  `Yamal level request failed with HTTP ${response.status}`,
);
const { player } = await response.json();
const rankedRole = player.positions.find(
  (p) => p.judged && p.positionKey === player.positionKey,
);
const signed = (value, digits) =>
  value.toLocaleString("fr-FR", {
    signDisplay: "exceptZero",
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const errors = [],
  report = [];
for (const width of (process.env.WIDTHS || "390,1208,1440,320,430")
  .split(",")
  .map(Number)) {
  const mobile = width < 700;
  const engine = mobile ? "webkit" : "chromium";
  const browser = await pw[engine].launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? pw.devices["iPhone 13"] : {}),
      locale: "fr",
      colorScheme: [320, 430, 1784].includes(width) ? "light" : "dark",
      viewport: {
        width,
        height: mobile
          ? 844
          : width === 1208
            ? 1040
            : width >= 2000
              ? 1460
              : 970,
      },
      deviceScaleFactor: 1,
    });
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(16000);
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    const el = (s) => page.locator(s);
    const click = (l) => (mobile ? l.tap() : l.click());
    const tab = async (label) => {
      await click(
        el(".power-tabs").getByRole("button", { name: label, exact: true }),
      );
      await el(".power-tabs button[aria-pressed=true]")
        .filter({ hasText: label })
        .first()
        .waitFor();
    };
    const save = async (name) => {
      await page.evaluate(async () => {
        await document.fonts.ready;
        scrollTo({ top: 0, behavior: "instant" });
      });
      await page.mouse.move(2, 2);
      // A stalled remote portrait must not block layout checks indefinitely.
      await page.locator(".rb-banner img, .rb-table img").evaluateAll((nodes) =>
        Promise.race([
          Promise.all(
            nodes
              .filter((img) => {
                const box = img.getBoundingClientRect();
                return box.width && box.top < innerHeight && box.bottom > 0;
              })
              .map((img) => img.decode().catch(() => null)),
          ),
          new Promise((resolve) => setTimeout(resolve, 3000)),
        ]),
      );
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".jpg",
        type: "jpeg",
        quality: 90,
        fullPage: true,
        animations: "disabled",
      });
      const sizes = await page.evaluate(() => ({
        page: document.documentElement.scrollWidth,
        width: innerWidth,
        overflow: [
          ...document.querySelectorAll(
            ".power-ranking-table,.rb-tools,.power-tabs,.rb-pager,.rb-panel,.rb-detail .rb-small,.rb-columns,.rb-history,.rb-axes,.rb-table.power-ranking-table th,.rb-table.power-ranking-table td",
          ),
        ]
          .filter(
            (e) =>
              e.scrollWidth > e.clientWidth + 1 ||
              e.getBoundingClientRect().right > innerWidth + 1,
          )
          .map((e) => [e.className, e.scrollWidth, e.clientWidth]),
      }));
      report.push({ name, engine, ...sizes });
      console.log(width, name, JSON.stringify(sizes));
      assert.ok(sizes.page <= width + 1);
      assert.deepEqual(sizes.overflow, []);
      assert.equal(await el("main h1.sr-only").count(), 1);
      assert.equal(await el("main h1:not(.sr-only)").count(), 0);
      if (width >= 931 && ["players-wide", "players", "clubs"].includes(name)) {
        const { gaps, end, rows, rowHeight } = await page.evaluate(() => {
          const box = (selector) =>
            document.querySelector(selector).getBoundingClientRect();
          const footer = box(".site-footer");
          return {
            gaps: [...document.querySelectorAll(".rb-pager, .rb-nav")].map(
              (item) => footer.top - item.getBoundingClientRect().bottom,
            ),
            end:
              document.documentElement.scrollHeight -
              footer.bottom -
              window.scrollY,
            rows: document.querySelectorAll(".power-ranking-table tbody tr")
              .length,
            rowHeight: box(".power-ranking-table tbody tr").height,
          };
        });
        assert.ok(
          Math.abs(end) <= 1,
          "footer must end at the bottom of the page",
        );
        assert.ok(
          gaps.length === (name === "players-wide" ? 1 : 2) &&
            gaps.every((gap) => gap >= 0 && gap <= 12),
          "footer gaps " + gaps,
        );
        assert.ok(
          rows > 12 && rowHeight <= 52,
          "use spare height for extra ranks",
        );
      }
    };
    const checkToolbar = async () => {
      const tabs = await el(".power-tabs .segmented-control").boundingBox();
      const season = await el(".power-tabs .power-bar").boundingBox();
      assert.ok(
        tabs && season && Math.abs(tabs.y - season.y) < 3,
        "season and tabs must share a row",
      );
      const tools = el(".rb-tools");
      const field = await tools.locator(".rb-filter").boundingBox();
      const picker = await tools
        .locator(".settings-picker .home-settings-segment")
        .boundingBox();
      assert.ok(field && picker, "search and filter must both be visible");
      const gap = picker.x - field.x - field.width;
      assert.ok(
        gap >= -1 && gap <= 16,
        `search/filter gap is ${gap}px at ${width}px`,
      );
      assert.ok(
        Math.abs(field.y + field.height / 2 - picker.y - picker.height / 2) <=
          2,
        "search and filter should align on the same row",
      );
      for (const { height } of [field, picker]) {
        if (width >= 931)
          assert.ok(height <= 34, `desktop filter is ${height}px tall`);
        if (mobile)
          assert.ok(height >= 34, `touch target is only ${height}px tall`);
      }
    };
    await page.goto(
      root + "/power-ranking?season=2026%2F2027&focus=europe&tab=players",
      { waitUntil: "domcontentloaded" },
    );
    await el(".consent button")
      .last()
      .click({ timeout: 2700 })
      .catch(() => {});
    const active = el(".rb-detail .rb-bio strong").first();
    const playerName = el(
      ".rb-detail .rb-profile[href*='id=p_'] .rb-bio strong",
    ).first();
    const search = el(".rb-filter input");
    const rows = el(".power-ranking-table .rb-pick");
    const pager = el(".rb-pager");
    const checkWide = async () => {
      await el('[data-kind="players"] .power-ranking-table .rb-pick')
        .first()
        .waitFor();
      assert.equal(
        await el(".rb-detail").count(),
        0,
        "unexpected player profile",
      );
      assert.equal(
        await el(".power-ranking-table .rb-pick[aria-pressed=true]").count(),
        0,
      );
      assert.equal(
        await el(".rb-ranges").count(),
        0,
        "duplicate rank selector",
      );
      assert.equal(await pager.count(), 1);
      const table = await el(".power-ranking-table").boundingBox();
      const grid = await el(".rb-columns").boundingBox();
      assert.ok(
        Math.abs(table.width - grid.width) <= 2,
        "profile space reserved",
      );
      for (const column of ["rb-total", "rb-gap"]) {
        assert.equal(
          await el(".power-ranking-table th." + column).isVisible(),
          width >= 931,
        );
      }
    };
    await checkWide();
    await save("players-wide");
    const closePlayer = async (escape = false) => {
      if (escape) await page.keyboard.press("Escape");
      else await click(el(".rb-detail .rb-close"));
      await el(".rb-detail").waitFor({ state: "detached" });
      await checkWide();
    };
    const select = async (name) => {
      const row = rows.nth(1);
      const expected = await row.locator(".rb-name").innerText();
      await click(row);
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      assert.ok((await active.innerText()).length);
      if (name === "players") {
        assert.equal(await playerName.innerText(), expected);
        if (width < 931) await closePlayer();
      } else if (mobile) {
        // Centering a still-loading panel can leave the chart under the floating navigation.
        await page.waitForFunction(() => {
          const y = document
            .querySelector(".rb-detail")
            .getBoundingClientRect().top;
          return y >= 48 && y <= 115;
        });
        assert.equal(
          await el(".rb-phone .rb-bio strong").first().innerText(),
          await active.innerText(),
        );
        assert.equal((await el(".topbar-title").innerText()).trim(), "");
        await click(el(".rb-detail .rb-return").first());
      }
      const count = await rows.count();
      await click(pager.locator("button").last());
      await pager
        .filter({ hasText: new RegExp("^" + (count + 1) + "–") })
        .waitFor();
      if (name === "players") await checkWide();
    };
    const yamal = el(".power-ranking-table tbody tr").filter({
      hasText: "Lamine Yamal",
    });
    await checkToolbar();
    if (width >= 931) {
      const readNumber = async (cell) =>
        Number(
          (await cell.innerText()).trim().replace(",", ".").replace("−", "-"),
        );
      assert.equal(await readNumber(yamal.locator(".rb-total")), player.level);
      const rankedRows = el(".power-ranking-table tbody tr");
      const leaderScore = await readNumber(
        rankedRows.first().locator(".rb-score"),
      );
      const nextScore = await readNumber(
        rankedRows.nth(1).locator(".rb-score"),
      );
      const gap = await readNumber(rankedRows.nth(1).locator(".rb-gap"));
      assert.equal(
        Math.abs(gap),
        Number(Math.abs(nextScore - leaderScore).toFixed(1)),
      );
    }
    await click(yamal.locator(".rb-pick"));
    await playerName.filter({ hasText: "Lamine Yamal" }).waitFor();
    if (width < 931) {
      await el("dialog.rb-detail[open]").waitFor();
      assert.equal(await el(".rb-phone .rb-banner").count(), 0);
    } else {
      assert.equal(
        await el(".power-ranking-table th.rb-gap").isVisible(),
        false,
      );
      for (const [selector, value] of [
        [".rb-own", player.own],
        [".rb-context", player.club],
      ]) {
        const cell = yamal.locator(selector);
        assert.ok(
          await cell.isVisible(),
          `missing desktop ${selector} contribution`,
        );
        assert.equal((await cell.innerText()).trim(), signed(value, 1));
      }
    }
    const axes = el(".rb-detail .rb-axes");
    await axes.waitFor();
    const axis = axes.locator(".rb-axis");
    assert.equal(await axis.count(), 5);
    const progression = axis.filter({ hasText: "Progression" });
    assert.ok(
      (await progression.innerText()).includes(
        signed(rankedRole.talents.progression, 2),
      ),
      `expected progression for ranked role ${player.positionKey}`,
    );
    await el(".rb-detail .rb-history").waitFor();
    await save("players");
    if (width === 1208) {
      const current = page.viewportSize();
      const original = await rows.count();
      await page.setViewportSize({ width, height: 810 });
      await page.waitForFunction(
        () =>
          document.querySelectorAll(".power-ranking-table .rb-pick").length ===
          12,
      );
      await page.setViewportSize(current);
      await page.waitForFunction(
        (count) =>
          document.querySelectorAll(".power-ranking-table .rb-pick").length ===
          count,
        original,
      );
      assert.equal(await active.innerText(), "Lamine Yamal");
    }
    await closePlayer();
    if (width >= 931) {
      await click(yamal.locator(".rb-score"));
      await playerName.filter({ hasText: "Lamine Yamal" }).waitFor();
      await closePlayer(true);
    }
    await search.fill("Bruno");
    await rows.first().filter({ hasText: /Bruno/ }).waitFor();
    assert.ok(
      (await rows.first().boundingBox()).height <= 52,
      "short search stretched a row",
    );
    await tab("Clubs");
    await el(".rb-filter input").waitFor();
    assert.equal(
      await search.inputValue(),
      "",
      "search leaked from players to clubs",
    );
    await el(".rb-detail .rb-banner .rb-big").waitFor();
    await checkToolbar();
    await save("clubs");
    await select("clubs");
    await click(el(".rb-tools button").first());
    await click(el('.select-pill-list button[data-value="ESP"]'));
    await el(".rb-detail .rb-bio small").filter({ hasText: "ESP" }).waitFor();
    await save("spain");
    await tab("Joueurs");
    await checkWide();
    await select("players");
    await click(el(".rb-tools button").first());
    await click(
      page.getByRole("button", { name: "Défenseurs centraux", exact: true }),
    );
    await page.waitForURL((u) => u.searchParams.get("role") === "centre_back");
    await el(".power-ranking-table th.rb-position").waitFor({
      state: "detached",
    });
    await checkWide();
    await checkToolbar();
    // Rank 101 need not be the first row. The visible page size is viewport-dependent.
    const size = await rows.count();
    const targetPage = Math.floor(100 / size) + 1;
    const jump = pager.locator("input");
    const checkPage = async (number) => {
      const first = (number - 1) * size + 1;
      const expected = Array.from({ length: size }, (_, i) => first + i);
      const ranks = rows.locator(".rb-number");
      await ranks
        .last()
        .filter({ hasText: new RegExp("^" + number * size + "$") })
        .waitFor();
      assert.deepEqual((await ranks.allInnerTexts()).map(Number), expected);
      assert.equal(await jump.inputValue(), String(number));
      assert.ok(
        (await pager.innerText()).startsWith(
          first + "–" + number * size + " /",
        ),
      );
      await checkWide();
    };
    await checkPage(1);
    await jump.fill(String(targetPage));
    await jump.press("Enter");
    await checkPage(targetPage);
    await click(pager.locator("button").first());
    await checkPage(targetPage - 1);
    await click(pager.locator("button").last());
    await checkPage(targetPage);
    await click(rows.nth(100 % size));
    await el(".rb-detail .rb-bio small")
      .filter({ hasText: "Défenseur central" })
      .waitFor();
    await save("role");
    const target = await el(".rb-detail .rb-profile").getAttribute("href");
    assert.match(target, /id=p_/);
    await closePlayer();
    await tab("Nations");
    await el(".power-ranking-table tbody a").first().waitFor();
    await save("nations");
    if (mobile) {
      await click(el(".power-nations .segmented-control button").last());
      await el(".power-nations .power-record").first().waitFor();
      await save("record");
    }
    await tab("Joueurs");
    await checkWide();
    await click(rows.first());
    await playerName.waitFor();
    const profile = el(".rb-detail .rb-profile").first();
    const id = new URL(
      await profile.getAttribute("href"),
      root,
    ).searchParams.get("id");
    await click(profile);
    await page.waitForURL(
      (u) =>
        u.pathname.startsWith("/joueurs") && u.searchParams.get("id") === id,
    );
    await el(".player-profile-name").first().waitFor();
    assert.deepEqual(errors, []);
    console.log("PASS", width);
  } finally {
    await writeFile(
      dir + "/checks.json",
      JSON.stringify({ errors, report }, null, 2),
    );
    await browser.close();
  }
}
