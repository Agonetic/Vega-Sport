// Exercise published seasons, including new data after hydration, on desktop and iPhone.
// Catch stale head-to-head picks, no-op sorts, broken tab URLs and false winners.
// node tests/e2e/award-ranking.e2e.mjs [origin] [screenshots directory]
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const pw = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const archive = require("../../dashboard/frontend/src/services/award-2026-12-14.json");
const archiveDay = archive.method.computedAt.slice(0, 10);
const previous = new Map(archive.rows.map((row) => [row.playerId, row.score]));
const [, , root = "http://127.0.0.1:3293", dir = "dashboard/outputs/award12"] =
  process.argv;
await mkdir(dir, { recursive: true });

// Keep rank and score assertions independent of the day's top 30. Doué was
// #30 in the archive and has since dropped out of the default suggestions.
const award = async (path, params) => {
  const url = new URL("/api/rankings/award" + path, root);
  url.search = new URLSearchParams({ season: archive.season, ...params });
  const response = await fetch(url);
  assert.ok(response.ok, `HTTP ${response.status} for ${url}`);
  return response.json();
};
const [{ rows: nextPage }, { player: eddy }] = await Promise.all([
  award("", { page: "2", limit: "30" }),
  award("/player", { player: "p_1AxAmL" }),
]);
const archivedDoue = archive.rows.find((row) => row.playerId === "p_4bGFWS");
const outside =
  nextPage.find((row) => row.playerId === archivedDoue.playerId) ||
  nextPage.find((row) => row.rank > 30 && row.name.includes(" "));
assert.ok(outside?.rank > 30, "Need a published player outside the top 30");

for (const width of (process.env.WIDTHS || "1440,390").split(",").map(Number)) {
  const mobile = width < 700;
  const engine = mobile ? "webkit" : "chromium";
  const browser = await pw[engine].launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? pw.devices["iPhone 13"] : {}),
      viewport: { width, height: mobile ? 844 : 960 },
      locale: "fr",
      colorScheme: mobile ? "light" : "dark",
    });
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page
      .context()
      .addCookies([{ name: "vega.lang", value: "fr", url: root }]);
    await page.addInitScript(() => {
      localStorage.setItem(
        "vega.consent.v1",
        JSON.stringify({ measurement: false, at: new Date().toISOString() }),
      );
    });
    const el = (selector) => page.locator(selector);
    const click = (node) => (mobile ? node.tap() : node.click());
    const open = async (season, params = {}) => {
      const url = new URL("/classement-joueurs", root);
      url.search = new URLSearchParams({ season, focus: "europe", ...params });
      await page.goto(url.href, { waitUntil: "domcontentloaded" });
    };
    const tabs = el(".award-tabs .segmented-control").first();
    const tab = async (index, view) => {
      await click(tabs.locator("button").nth(index));
      await page.waitForURL((u) => u.searchParams.get("awardView") === view);
      await tabs
        .locator(`button:nth-child(${index + 1})[aria-pressed="true"]`)
        .waitFor();
    };
    const save = async (name) => {
      await page.mouse.move(1, 1);
      // Scroll each screen into view to request lazy portraits before a full-page capture.
      await page.evaluate(async () => {
        await document.fonts.ready;
        const height = document.documentElement.scrollHeight;
        for (let top = innerHeight; top < height; top += innerHeight) {
          window.scrollTo({ top, behavior: "instant" });
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
        }
        window.scrollTo({ top: 0, behavior: "instant" });
      });
      await el(".award-page img:visible").evaluateAll((images) =>
        Promise.race([
          Promise.all(images.map((img) => img.decode().catch(() => null))),
          new Promise((resolve) => setTimeout(resolve, 5000)),
        ]),
      );
      await page.screenshot({
        path: dir + "/" + width + "-" + name + ".png",
        animations: "disabled",
        fullPage: true,
        scale: "css",
      });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      assert.ok(overflow <= 1, name + " overflows by " + overflow + "px");
      assert.deepEqual(errors, []);
      console.log("PASS", engine, width, name);
    };

    await open(archive.season);
    await el(".award-tabs .home-settings-segment").first().waitFor();
    assert.equal(await tabs.locator("button").count(), 3);
    const choices = el(".award-leaders button.rb-pick");
    const banners = el(".award-duel .rb-banner");
    const primary = banners.first();
    const score = primary.locator(".award-score-trigger");
    const plot = el(".award-gap");
    const gains = el(".award-leaders td.award-gain");
    const stats = el(".award-stats .award-lines");
    // Keep each player's single-profile per-90 values. A stale response can
    // otherwise populate a new comparison under the right name but wrong score.
    const rates = new Map();
    const readRates = () =>
      stats
        .locator(":scope > div:not(.award-stat-labels)")
        .evaluateAll((rows) =>
          rows.map((row) =>
            Array.from(row.children, (cell) => cell.textContent),
          ),
        );
    const toggle = el(".award-compare");
    const rival = el('input.award-rival[role="combobox"]');
    const options = el('.award-duel [role="option"][data-player-id]');
    const queryFor = (text) =>
      text.normalize("NFD").replace(/\p{M}/gu, "").toUpperCase();
    const readBanner = async (banner) => {
      const href = await banner.locator(".rb-profile").getAttribute("href");
      const id = new URL(href, root).searchParams.get("id");
      const points = await banner.locator(".award-score-trigger").innerText();
      assert.match(id, /^p_/);
      return {
        id,
        name: await banner.locator(".rb-bio strong").innerText(),
        score: Number(points.replace(",", ".")),
      };
    };
    const single = async (index, state = "current") => {
      await primary.waitFor();
      await rival.waitFor({ state: "detached" });
      assert.equal(await el(".award-leaders").count(), 1);
      assert.equal(await banners.count(), 1);
      assert.equal(await el(".award-duel .award-weight").count(), 3);
      assert.equal(await plot.count(), 0);
      if (state !== "archived") {
        await stats.waitFor();
        assert.equal(await stats.locator(".rb-name").count(), 0);
      } else {
        assert.equal(await el(".award-stats").count(), 0);
      }
      if (state !== "current") {
        assert.equal(await gains.count(), 0);
        assert.equal(await primary.locator(".rb-up, .rb-down").count(), 0);
      }
      const player = await readBanner(primary);
      assert.equal(
        player.name,
        await choices.nth(index).locator(".rb-name").innerText(),
      );
      if (state === "current" && !rates.has(player.id)) {
        const values = await readRates();
        assert.ok(values.length);
        rates.set(
          player.id,
          new Map(values.map(([key, , rate]) => [key, rate])),
        );
      }
      return player;
    };
    const pick = async (index) => {
      await click(choices.nth(index));
      await el(
        `.award-leaders tbody tr:nth-child(${index + 1}) button.rb-pick[aria-pressed=true]`,
      ).waitFor();
      return single(index);
    };
    const checkGain = async (index, first, player) => {
      const gain = (await gains.nth(index).innerText()).trim();
      if (!previous.has(first.id) || !previous.has(player.id)) {
        assert.match(gain, /^[-–—]$/);
        return;
      }
      // The reference is always the leader, even when comparing two other players.
      const change = ({ id, score }) => score - previous.get(id);
      const expected = Number((change(player) - change(first)).toFixed(1)) || 0;
      assert.equal(Number(gain.replace("−", "-").replace(",", ".")), expected);
      if (expected > 0) assert.ok(gain.startsWith("+"));
    };
    const expectNoResults = async (query) => {
      await rival.fill(query);
      await el('.award-options [role="status"]')
        .filter({ hasText: /Aucun/i })
        .waitFor();
      assert.equal(await options.count(), 0);
    };
    const selectRival = async (a, b, { keyboard, club, query } = {}) => {
      // Reopen the current comparison and replace its rival without closing it.
      await click(rival);
      await rival.fill(query || queryFor(club || b.name));
      const option = el(
        `.award-duel [role="option"][data-player-id="${b.id}"]`,
      );
      await option.waitFor();
      assert.ok((await option.innerText()).includes(b.name));
      if (keyboard) {
        // Results can continue arriving from the directory. Return to the top hit.
        await rival.press("ArrowDown");
        await rival.press("ArrowUp");
        assert.equal(await option.getAttribute("aria-selected"), "true");
        await rival.press("Enter");
      } else {
        await click(option);
      }
      await options.first().waitFor({ state: "hidden" });
      await banners.nth(1).locator(`a[href*="${b.id}"]`).waitFor();
      assert.equal(await banners.count(), 2);
      assert.notEqual(a.id, b.id);
      assert.deepEqual(await readBanner(primary), a);
      assert.deepEqual(await readBanner(banners.nth(1)), b);
      await stats.locator(".rb-name").filter({ hasText: b.name }).waitFor();
      assert.deepEqual(await stats.locator(".rb-name").allTextContents(), [
        a.name,
        b.name,
      ]);
      const values = await readRates();
      assert.ok(
        values.some(([, , right]) => /\d+,\d{2}/.test(right)),
        "Missing rival per-90 data",
      );
      for (const [label, left, right] of values) {
        for (const [player, value] of [
          [a, left],
          [b, right],
        ]) {
          const observed = rates.get(player.id);
          if (observed?.has(label))
            assert.equal(value, observed.get(label), player.name + " " + label);
        }
      }
      assert.equal(
        await plot.isVisible(),
        previous.has(a.id) && previous.has(b.id),
      );
    };
    const compare = async (a, b, checkEmpty = false) => {
      await click(toggle);
      await rival.waitFor();
      assert.ok(await rival.getAttribute("placeholder"));
      assert.equal(await rival.inputValue(), "");
      await click(rival);
      // Global form rules must not put typed names underneath the magnifier.
      const icon = await el(".award-search > svg").boundingBox();
      const textLeft = await rival.evaluate(
        (input) =>
          input.getBoundingClientRect().left +
          parseFloat(getComputedStyle(input).paddingLeft),
      );
      assert.ok(textLeft >= icon.x + icon.width + 3);
      await options.nth(28).waitFor({ state: "attached" });
      const ids = await options.evaluateAll((items) =>
        items.map((item) => item.dataset.playerId),
      );
      assert.equal(ids.length, 29);
      assert.equal(new Set(ids).size, 29);
      assert.ok(!ids.includes(a.id), "The chosen player cannot be a rival");
      if (checkEmpty) {
        await expectNoResults("zz-no-such-footballer-zz");
        assert.equal(await banners.count(), 1);
        assert.deepEqual(await readBanner(primary), a);
      }
      await selectRival(a, b);
    };
    await choices.nth(5).waitFor();
    const dates = el(".award-dates button");
    await dates.last().waitFor();
    const leader = await single(0);
    await save("race");
    const second = await pick(1);
    await checkGain(1, leader, second);
    const third = await pick(2);
    assert.notEqual(third.id, leader.id);
    await checkGain(2, leader, third);
    if (mobile) {
      // A coverage note under xG must not stretch every other row, pushing
      // the positional axes below the floating navigation on a phone.
      const heights = await stats.locator('[role="row"]').evaluateAll((rows) =>
        rows.map((r) => ({
          note: Boolean(r.querySelector("small")),
          height: r.getBoundingClientRect().height,
        })),
      );
      if (heights.some((r) => r.note))
        assert.ok(heights.some((r) => !r.note && r.height < 30));
    }
    await save("selected");
    await compare(third, second, true);
    await selectRival(third, leader, { keyboard: true });
    await selectRival(
      third,
      {
        id: outside.playerId,
        name: outside.name,
        score: outside.score,
      },
      {
        query:
          outside.playerId === archivedDoue.playerId ? "doue" : outside.name,
      },
    );
    const rank = banners.nth(1).locator(".rb-bio small");
    assert.ok((await rank.innerText()).includes("#" + outside.rank));
    const weights = await el(
      ".award-duel .award-weight > div:last-child > span:first-child",
    ).allTextContents();
    assert.equal(weights.length, 3);
    for (const [i, [value, weight]] of [
      [outside.individualScore, 60],
      [outside.collectiveScore, 30],
      [outside.fairPlayScore, 10],
    ].entries()) {
      const points = ((value * weight) / 100).toLocaleString("fr-FR", {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });
      assert.ok(
        weights[i].startsWith(points),
        `Expected ${points}, got ${weights[i]}`,
      );
    }
    await save("outside-top-30");
    if (eddy.rank == null) {
      await selectRival(
        third,
        { id: "p_1AxAmL", name: "Eddy Doué", score: eddy.score },
        { query: "doue" },
      );
      assert.match(await banners.nth(1).innerText(), /Non classé/i);
      await save("unranked");
    }
    const club = await el(".award-leaders td.award-club .rb-name")
      .nth(1)
      .textContent();
    assert.ok(club);
    await selectRival(third, second, { club });
    await save("duel");
    // On small screens the profile follows the table. Its return button must
    // bring the chosen player back into view and restore focus.
    if (width <= 930) {
      for (const banner of await banners.all()) {
        const portrait = await banner.locator(".rb-photo").boundingBox();
        const points = await banner
          .locator(".award-score-trigger")
          .boundingBox();
        assert.ok(
          portrait.x + portrait.width <= points.x,
          "Portrait covers the score",
        );
      }
      const back = el(".award-duel .rb-return");
      await click(back);
      await page.waitForFunction(() =>
        document.activeElement?.matches(
          ".award-leaders button[aria-pressed=true]",
        ),
      );
      const active = await choices.nth(2).boundingBox();
      assert.ok(
        active.y > 0 && active.y + active.height < page.viewportSize().height,
      );
    }
    await click(toggle);
    assert.deepEqual(await single(2), third);

    // A smaller viewport must not silently replace the first player with the leader.
    if (width === 1440) {
      const first = await pick(11);
      await compare(first, second);
      await page.setViewportSize({ width: 390, height: 844 });
      await el(".award-duel .rb-return").waitFor();
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          ),
      );
      assert.deepEqual(await readBanner(primary), first);
      assert.deepEqual(await readBanner(banners.nth(1)), second);
      await page.setViewportSize({ width, height: 960 });
      await click(toggle);
      assert.deepEqual(await pick(2), third);
    }

    // Replacing the primary player or publication should exit comparison mode.
    await compare(third, second);
    assert.deepEqual(await pick(0), leader);
    await compare(leader, second);
    await click(dates.first());
    await page.waitForURL(
      (u) => u.searchParams.get("awardDate") === archiveDay,
    );
    await gains.first().waitFor({ state: "detached" });
    await single(0, "archived");
    const winner = archive.rows[0];
    const archivedScore = winner.score.toLocaleString("fr-FR", {
      minimumFractionDigits: 1,
    });
    assert.equal(
      await primary.locator(".rb-bio strong").innerText(),
      winner.name,
    );
    assert.equal(await score.innerText(), archivedScore);
    assert.equal(await dates.first().getAttribute("aria-pressed"), "true");
    await save("archived");
    await click(score);
    const bubble = el('[role="dialog"][data-pinned] .award-criteria-bubble');
    await bubble.waitFor();
    assert.ok((await bubble.innerText()).includes(winner.name));
    assert.equal(await bubble.locator(".award-criteria-item").count(), 3);
    assert.equal(
      await bubble.locator(".award-criteria-total b").innerText(),
      archivedScore,
    );
    if (mobile) await click(score);
    else await page.keyboard.press("Escape");
    await el(".award-criteria-bubble").waitFor({ state: "detached" });

    // Both names are searchable, but only Désiré has points in the archive.
    await click(toggle);
    await rival.fill("doue");
    const eddyHit = el('.award-options [data-player-id="p_1AxAmL"]');
    await eddyHit.waitFor();
    assert.equal(
      await options.first().getAttribute("data-player-id"),
      archivedDoue.playerId,
    );
    await click(eddyHit);
    await stats.locator(".rb-name").filter({ hasText: "Eddy Doué" }).waitFor();
    assert.equal(
      await banners.nth(1).locator(".award-score-trigger").count(),
      0,
    );
    assert.equal(await el(".award-weight").count(), 0);
    assert.equal(await score.innerText(), archivedScore);
    assert.match(await el(".award-stats .rb-heading").innerText(), /< 14\/12/);
    await save("archived-directory");
    await click(toggle);
    await click(dates.last());
    await page.waitForURL((u) => !u.searchParams.has("awardDate"));
    await gains.first().waitFor({ state: "attached" });
    assert.equal(await dates.last().getAttribute("aria-pressed"), "true");
    assert.deepEqual(await single(0), leader);

    await tab(1, "ranking");
    const ranking = el(".award-ranking");
    const rows = ranking.locator("tbody tr");
    await rows.nth(29).waitFor();
    assert.equal(await rows.count(), 30);
    await save("ranking");
    const sorted = ranking
      .locator('th[aria-sort="descending"]:visible')
      .first();
    const box = await sorted.boundingBox();
    assert.ok(
      box.x + box.width <= width,
      "The season score must be visible before horizontal scroll",
    );
    const first = await rows.first().innerText();
    await click(sorted.locator("button"));
    await ranking
      .locator('th[aria-sort="ascending"]:visible')
      .first()
      .waitFor();
    assert.notEqual(await rows.first().innerText(), first);

    await tab(2, "breakouts");
    await el("#breakouts-title").waitFor();
    await el(".award-breakouts tbody tr").first().waitFor();
    assert.equal(await dates.count(), 0);
    await save("breakouts");
    const point = el(".award-plot button").nth(1);
    await click(point);
    const picked = await point.getAttribute("aria-label");
    await el(".award-breakouts tr[data-selected=true]")
      .getByText(picked, { exact: true })
      .waitFor();
    assert.ok(
      (await el(".award-sample .rb-heading").innerText()).includes(picked),
    );
    // A refresh of a shared URL must hydrate straight back into its selected tab.
    await page.reload({ waitUntil: "domcontentloaded" });
    await el(".award-breakouts tbody tr").first().waitFor();
    await tab(0, null);

    // A bookmarked date for the following season must never replace a settled winner.
    await open("2025/2026", { awardDate: archiveDay });
    await el(".award-page")
      .getByText(/Vainqueur.*2025\/2026/)
      .first()
      .waitFor();
    await single(0, "settled");
    assert.equal(await dates.count(), 0);
    await save("settled");
  } finally {
    await browser.close();
  }
}
