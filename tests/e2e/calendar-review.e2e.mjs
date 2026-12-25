// Pass a Schedule URL with multiple forecast fixtures, a results day in the
// same season and an output path. Use EXPECT_LOGIN=1 on account-enabled builds.
// Guards against mismatched row and centre data, historical forecast leakage,
// clipped controls and losing the match day when opening the login page.
// PLAYWRIGHT_CORE=... node tests/e2e/calendar-review.e2e.mjs URL YYYY-MM-DD OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , url, resultDay, dir] = process.argv;
await mkdir(dir, { recursive: true });
const browser = await chromium.launch();
const log = { screens: [], errors: [] };
try {
  for (const width of (process.env.WIDTHS || "1440,1024,390,320")
    .split(",")
    .map(Number)) {
    const phone = width <= 640;
    const locale = process.env.LOCALE || "fr-FR";
    const p = await browser.newPage({
      locale,
      timezoneId: "Europe/Paris",
      colorScheme: process.env.THEME || "dark",
      viewport: { width, height: phone ? 844 : 960 },
      isMobile: phone,
      hasTouch: phone,
    });
    const lang = locale.split("-")[0],
      theme = process.env.THEME || "dark";
    await p
      .context()
      .addCookies([
        { name: "vega.lang", value: lang, url: new URL(url).origin },
      ]);
    await p.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem("statarena.language", lang);
        localStorage.setItem("statarena.theme", theme);
      },
      { lang, theme },
    );
    p.setDefaultTimeout(14000);
    p.on("pageerror", (err) => log.errors.push({ width, error: err.message }));
    p.on("console", (m) => {
      if (
        m.type() === "error" &&
        /hydration|Minified React error|unique.*key|not recognized|TypeError|ReferenceError|RangeError/i.test(
          m.text(),
        )
      )
        log.errors.push({ width, error: m.text().slice(0, 200) });
    });
    const centre = p.locator(".calendar-centre");
    const rows = p.locator(".calendar-row");
    const selected = p.locator('.calendar-row[aria-current="true"]');
    const deny = p.locator(".consent button").last();
    const snap = async (name, fullPage = false) => {
      await p.mouse.move(1, 1);
      await p.evaluate(() => document.fonts.ready);
      const overflow = await p.evaluate(
        () =>
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
      );
      assert(overflow <= 0, `${name} @ ${width}px overflows by ${overflow}px`);
      const file = `${name}-${width}.png`;
      await p.screenshot({
        path: join(dir, file),
        fullPage,
        animations: "disabled",
      });
      log.screens.push(file);
    };
    // A single toolbar: no button lies on the week or its arrows, with or without the Today shortcut. The week is
    // centred too, but on a phone, where its two sides do not hold as many buttons.
    const checkDateStrip = async () => {
      const header = p.locator(".calendar-head");
      assert.equal(await header.locator(".calendar-month").count(), 0);
      assert.equal(await header.locator("h1.sr-only, h2.sr-only").count(), 2);
      const position = await header.evaluate((head) => {
        const rect = (selector) =>
          head.querySelector(selector)?.getBoundingClientRect();
        const strip = rect(".calendar-strip");
        const bounds = head.getBoundingClientRect();
        const days = rect(".calendar-days");
        const selected = rect('.calendar-day[aria-current="date"]');
        const controls = [
          ".calendar-bar",
          ".calendar-saved",
          ".calendar-today",
          ".calendar-analysis",
          ".calendar-record",
          ".calendar-day-summary",
          ".calendar-live-filter",
        ]
          .map(rect)
          .filter((box) => box?.width);
        const aligned = controls.every(
          (box) =>
            Math.abs(box.top + box.height / 2 - strip.top - strip.height / 2) <=
              1 &&
            box.left >= bounds.left - 1 &&
            box.right <= bounds.right + 1 &&
            (box.right <= strip.left || box.left >= strip.right),
        );
        return {
          offset: Math.abs(
            (strip.left + strip.right - bounds.left - bounds.right) / 2,
          ),
          aligned:
            aligned &&
            rect(".calendar-bar")?.width > 0 &&
            rect(".calendar-saved")?.width > 0,
          visible:
            selected.left >= days.left - 1 && selected.right <= days.right + 1,
        };
      });
      assert(
        (phone || position.offset < 1) && position.aligned && position.visible,
        `Calendar toolbar @ ${width}px: ${JSON.stringify(position)}`,
      );
    };
    const ensureCentre = async () => {
      await centre.locator(".calendar-metrics").waitFor();
      const id = await selected.getAttribute("data-fixture-id");
      assert(id);
      assert.equal(await centre.getAttribute("data-match"), id);
      const detail = new URL(
        await centre.locator(".calendar-analysis").getAttribute("href"),
        url,
      );
      assert.equal(detail.searchParams.get("id"), id);
      assert.equal(
        detail.searchParams.get("day"),
        new URL(p.url()).searchParams.get("day"),
      );
      return id;
    };
    await p.goto(url, { waitUntil: "domcontentloaded" });
    await rows.nth(1).waitFor();
    await deny.click();
    await deny.waitFor({ state: "hidden" });
    const closed = async () => {
      await centre.waitFor({ state: "detached" });
      assert.equal(await selected.count(), 0);
    };
    const closeButton = centre.locator(".calendar-close,.modal-close");
    const openFirst = async () => {
      await rows.first().click();
      return ensureCentre();
    };
    await closed();
    assert.equal(await p.locator(".calendar-labels").count(), 0);
    const colors = await rows
      .first()
      .locator(".calendar-track i")
      .evaluateAll((items) =>
        items.map((el) => getComputedStyle(el).backgroundColor),
      );
    assert.equal(new Set(colors).size, 3);
    await rows
      .first()
      .locator('.calendar-crest[data-media-state="ready"]')
      .nth(1)
      .waitFor();
    await snap("schedule", true);
    await snap("top");
    await checkDateStrip();
    // The calendar only exposes season and competition. Search stays in the navbar.
    const bar = p.locator(".calendar-bar");
    assert.deepEqual(
      await bar
        .getByRole("button")
        .evaluateAll((buttons) => buttons.map((b) => b.id)),
      ["season-filter", "league-filter"],
    );
    const trigger = bar.locator("#league-filter");
    const priorLeague = await trigger.getAttribute("data-value");
    await trigger.click();
    const picker = bar.getByRole("dialog");
    await picker.waitFor();
    assert.equal(await bar.locator('input[type="search"]').count(), 0);
    const leagueId = await p
      .locator(".calendar-group")
      .first()
      .getAttribute("data-league");
    const option = picker.locator(`button[data-league="${leagueId}"]`);
    await option.click();
    assert.equal(await option.getAttribute("aria-pressed"), "true");
    await picker.locator(".home-settings-action:not(.is-filled)").click();
    await picker.waitFor({ state: "detached" });
    assert.equal(await trigger.getAttribute("data-value"), priorLeague);
    await checkDateStrip();
    // A forecast belongs under its two neutral club names, with the draw in between.
    // Guard both the wide list and the narrower one beside an open match centre.
    const checkForecast = async (container) => {
      const reading = await container.evaluate((el) => {
        const mark = (selector) => {
          const node = el.querySelector(selector);
          const box = node.getBoundingClientRect();
          return {
            color: getComputedStyle(node).color,
            x: box.x + box.width / 2,
            top: box.top,
            bottom: box.bottom,
          };
        };
        return {
          names: ["home", "away"].map((side) =>
            mark(`.calendar-team-name[data-club-side="${side}"]`),
          ),
          shares: ["home", "draw", "away"].map((side) =>
            mark(`[data-share="${side}"]`),
          ),
          track: mark(".calendar-track"),
        };
      });
      const { names, shares, track } = reading;
      assert.equal(names[0].color, names[1].color);
      assert(shares[0].x < shares[1].x && shares[1].x < shares[2].x);
      assert(track.top >= Math.max(...shares.map((share) => share.bottom)));
      for (const i of [0, 1]) {
        const team = names[i],
          share = shares[i * 2];
        assert.notEqual(team.color, share.color);
        assert.equal(share.color, colors[i * 2]);
        assert(
          share.top >= team.bottom && Math.abs(share.x - team.x) < 2,
          `Forecast placement at ${width}px: ${JSON.stringify(reading)}`,
        );
      }
    };
    await checkForecast(rows.first());
    const initial = await openFirst();
    const pct = await selected.locator("[data-share]").allTextContents();
    assert.equal(pct.length, 3);
    assert.deepEqual(
      await centre.locator("[data-share]").allTextContents(),
      pct,
    );
    assert.equal(await p.locator(".calendar-day").count(), 7);
    await p.waitForTimeout(380);
    assert.equal(await p.locator("html").getAttribute("lang"), lang);
    assert.equal(await p.locator("html").getAttribute("data-theme"), theme);
    await centre.locator(".calendar-model").waitFor();
    assert.equal(await centre.locator(".calendar-model strong").count(), 3);
    assert.equal(
      await centre.locator("dialog:modal").count(),
      width <= 900 ? 1 : 0,
    );
    if (width <= 900) {
      const cross = await closeButton.boundingBox();
      const hero = await centre.locator(".calendar-banner").boundingBox();
      assert(cross.y + cross.height <= hero.y);
    }
    await checkForecast(selected);
    await checkForecast(centre.locator(".calendar-banner"));
    const headingColors = await centre
      .locator(".calendar-comparison thead [data-club-side]")
      .evaluateAll((headings) =>
        headings.map((heading) => getComputedStyle(heading).color),
      );
    assert.equal(new Set(headingColors).size, 1);
    assert(!headingColors.some((color) => colors.includes(color)));
    // Home and away must stay on the same side in the banner and every comparison row.
    const orientation = await centre.evaluate((el) => {
      const left = (n) => n.getBoundingClientRect().left;
      const middle = el
        .querySelector(".calendar-score")
        .getBoundingClientRect();
      const x = middle.left + middle.width / 2;
      return [...el.querySelectorAll(".calendar-comparison tr")].every(
        (row) => {
          const [home, metric, away] = row.children;
          return (
            home.dataset.clubSide === "home" &&
            away.dataset.clubSide === "away" &&
            left(home) < left(metric) &&
            left(metric) < x &&
            left(away) > x
          );
        },
      );
    });
    assert(orientation);
    assert.equal(
      await centre.locator(".calendar-comparison [data-metric=points]").count(),
      1,
    );
    assert.equal(await centre.locator(".calendar-model dt").count(), 3);
    await snap("centre");
    const last = centre.locator(".calendar-recent button").last();
    await last.click();
    assert.equal(await last.getAttribute("aria-pressed"), "true");
    const previous = centre.locator(".calendar-history");
    await previous.waitFor();
    assert((await previous.innerText()).includes("–"));
    assert(
      await previous.evaluate((detail) =>
        detail
          .closest("tr")
          ?.previousElementSibling?.matches("[data-metric=form]"),
      ),
    );
    await snap("form");
    await last.click();
    await previous.waitFor({ state: "hidden" });
    await closeButton.click();
    await closed();
    const action = rows.first().getByRole("button");
    assert(await action.evaluate((e) => e === document.activeElement));
    await action.press("Enter");
    await ensureCentre();
    await p.keyboard.press("Escape");
    await closed();
    if (width > 900) {
      await openFirst();
      await rows.first().click();
      await closed();
      await openFirst();
    }
    await rows.nth(1).click();
    assert.notEqual(await ensureCentre(), initial);
    await closeButton.click();
    await closed();
    if (width === 1440 || width === 390) {
      const match = await openFirst();
      await centre.locator(".calendar-analysis").click();
      await p.waitForURL((target) => target.searchParams.get("id") === match);
      await p.goBack();
      await rows.first().waitFor();
      assert.equal(
        new URL(p.url()).searchParams.get("day"),
        new URL(url).searchParams.get("day"),
      );
      if (await centre.count()) await closeButton.click();
    }
    // A competition's whole header folds its fixtures without following its link.
    const firstGroup = p.locator(".calendar-group").first();
    const fold = firstGroup.locator(".calendar-group-fold");
    const fixtures = firstGroup.locator(".calendar-rows");
    const fixtureCount = await fixtures.locator(".calendar-row").count();
    assert(fixtureCount > 1);
    const beforeFold = p.url();
    if (width > 900) await openFirst();
    await firstGroup.locator(".calendar-group-name").click();
    assert.equal(await fold.getAttribute("aria-expanded"), "false");
    assert.equal(
      await fold.getAttribute("aria-controls"),
      await fixtures.getAttribute("id"),
    );
    assert.equal(await fixtures.locator(".calendar-row:visible").count(), 0);
    assert.equal(p.url(), beforeFold);
    await closed();
    assert(await firstGroup.locator(".calendar-group-open").isVisible());
    assert(
      await p
        .locator(".calendar-group")
        .nth(1)
        .locator(".calendar-row")
        .first()
        .isVisible(),
    );
    await snap("folded");
    await fold.press("Enter");
    assert.equal(await fold.getAttribute("aria-expanded"), "true");
    assert.equal(
      await fixtures.locator(".calendar-row:visible").count(),
      fixtureCount,
    );
    await closed();
    const league = p.locator(".calendar-group").nth(1);
    const id = await league.getAttribute("data-league");
    await league.locator(".calendar-row").first().click();
    await ensureCentre();
    const filtered = new URL(url);
    filtered.searchParams.set("league", id);
    // A query passed from another page cannot silently hide this league's fixtures.
    filtered.searchParams.set("q", "unrelated search");
    await p.goto(filtered.href, { waitUntil: "domcontentloaded" });
    await p.locator(`.calendar-group[data-league="${id}"]`).waitFor();
    await openFirst();
    assert.equal(await p.locator(".calendar-group").count(), 1);
    const result = new URL(url);
    result.searchParams.set("day", resultDay);
    await p.goto(result.href, { waitUntil: "domcontentloaded" });
    await p.locator('.calendar-row[data-state="over"]').first().waitFor();
    await openFirst();
    assert.equal(await selected.getAttribute("data-state"), "over");
    assert.equal(await centre.locator("[data-share]").count(), 0);
    assert.equal(await selected.locator("[data-share]").count(), 0);
    assert.equal(await centre.locator(".calendar-model").count(), 0);
    await centre.locator(".calendar-final-xg").waitFor();
    await snap("results");
    await checkDateStrip();
    await closeButton.click();
    await closed();
    await p.locator(".calendar-saved").click();
    await p.locator(".calendar-saved-list").waitFor();
    await p.locator(".calendar-saved").click();
    await rows.first().waitFor();
    await p.goto(url, { waitUntil: "domcontentloaded" });
    await rows.first().waitFor();
    const settings = p.locator(".consent-settings-link:visible").first();
    await settings.scrollIntoViewIfNeeded();
    await snap("settings");
    await settings.click();
    await deny.waitFor();
    assert.equal(await deny.getAttribute("aria-pressed"), "true");
    await p.evaluate(() => window.scrollTo(0, 0));
    await snap("cookies");
    await deny.click();
    if (process.env.EXPECT_LOGIN === "1") {
      const from = new URL(p.url());
      await p.locator(".topbar a.account-entry-out:visible").first().click();
      await p.locator('input[name="email"]').waitFor();
      const target = new URL(p.url());
      assert.equal(target.pathname.replace(/\/$/, ""), "/connexion");
      assert.equal(
        target.searchParams.get("next"),
        from.pathname + from.search,
      );
      await snap("login");
      await p.locator(".signin-close").click();
      await rows.first().waitFor();
      assert.equal(p.url(), from.href);
    }
    // Cup totals can include qualifying ties. Those are not league points.
    if (process.env.CUP_DAY && process.env.CUP_LEAGUE) {
      const cup = new URL(url);
      cup.searchParams.set("day", process.env.CUP_DAY);
      cup.searchParams.set("league", process.env.CUP_LEAGUE);
      await p.goto(cup.href, { waitUntil: "domcontentloaded" });
      await openFirst();
      assert.equal(
        await centre
          .locator(".calendar-comparison [data-metric=points]")
          .count(),
        0,
      );
    }
    // On a fixture-free day check the landing page and the explicit empty day separately.
    if (process.env.EMPTY_DAY && process.env.NEXT_DAY) {
      const landing = new URL(url);
      landing.searchParams.delete("day");
      await p.goto(landing.href, { waitUntil: "domcontentloaded" });
      await rows.first().waitFor();
      const current = p.locator('.calendar-day[aria-current="date"]');
      assert(
        (await current.getAttribute("href")).includes(process.env.NEXT_DAY),
      );
      await p
        .locator(`.calendar-day[href*="day=${process.env.EMPTY_DAY}"]`)
        .click();
      await p.locator(".calendar-empty").waitFor();
      assert(
        (await current.getAttribute("href")).includes(process.env.EMPTY_DAY),
      );
    }
    console.log("OK", width);
    await p.close();
  }
  assert.deepEqual(log.errors, []);
} finally {
  await writeFile(join(dir, "review.json"), JSON.stringify(log, null, 2));
  await browser.close();
}
