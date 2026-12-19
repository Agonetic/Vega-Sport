// Inspect all four league tabs at full height, including the space below their last row.
// PLAYWRIGHT_CORE=... node tests/e2e/league-layout-review.e2e.mjs ORIGIN OUT
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createRequire } from "node:module";
const { chromium, webkit } = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
const [, , origin, out] = process.argv;
const league = new URL(
  "/competitions?season=2026%2F2027&focus=europe&id=l_3FJFUl&view=standings",
  origin,
);
const lang = process.env.LANG_CODE || "fr",
  theme = process.env.THEME || "dark";
const report = { lang, theme, errors: [], screens: [] };
await mkdir(out, { recursive: true });
const direct = process.env.PROJECTION_ONLY === "1";
if (direct) league.searchParams.set("view", "projection");
const b = await (process.env.BROWSER === "webkit" ? webkit : chromium).launch();
try {
  for (const id of (process.env.LEAGUES || "l_0ALvwF,l_3FJFUl").split(",")) {
    league.searchParams.set("id", id);
    for (const width of (process.env.WIDTHS || "2320,1440,1067,768,390,320")
      .split(",")
      .map(Number)) {
      const p = await b.newPage({
        locale: lang,
        timezoneId: "Europe/Paris",
        colorScheme: theme,
        viewport: {
          width,
          height: width >= 2000 ? 1570 : width > 640 ? 940 : 844,
        },
        deviceScaleFactor: Number(process.env.SCALE || 1),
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
      const $ = (s) => p.locator(s);
      const names = {
        standings: lang === "fr" ? "Classement" : "Standings",
        matches: lang === "fr" ? "Matchs" : "Matches",
        projection: "Projection",
        players: lang === "fr" ? "Joueurs" : "Players",
      };
      const switchTo = (view) =>
        $(".edition-tools").getByRole("button", {
          name: names[view],
          exact: true,
        });
      const inspect = async (view) => {
        const tab = switchTo(view);
        if (!direct && view !== "standings") await tab.click();
        const page = $(`[data-competition-view="${view}"]`);
        await page
          .locator(
            {
              standings: ".ls-history circle",
              matches: ".matchday-next .match-row",
              projection: ".ls-forecast tbody tr",
              players: ".league-race-table tbody tr",
            }[view],
          )
          .first()
          .waitFor();
        if (view === "projection") {
          await page.locator(".ls-history circle").first().waitFor();
          await page.locator(".ls-place").first().waitFor();
        }
        // A standings page only shows a forecast at the same matchday.
        // Wait for the model response and history before measuring either layout.
        if (view === "standings") {
          await switchTo("projection").waitFor();
          await page.locator(".ls-games").first().waitFor();
        }
        if (view === "players")
          await page.locator(".team-pitch").first().waitFor();
        if (view === "matches")
          await page
            .locator(".matchday-schedule .skeleton")
            .first()
            .waitFor({ state: "hidden" });
        await p.mouse.move(1, 1);
        const metrics = await page.evaluate(async (root) => {
          await document.fonts.ready;
          window.scrollTo(0, 0);
          document.activeElement?.blur();
          await new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(resolve)),
          );
          const box = (e) => {
            const b = e.getBoundingClientRect();
            return [b.x, b.y, b.width, b.height, b.bottom].map(Math.round);
          };
          const items = [
            ".ls-head",
            ".edition-tools",
            "main",
            ".competitions-page",
            ".competition-detail-layout",
            ".competition-detail",
            ".competition-detail>.card-body",
            ".ls-main",
            ".ls-detail",
            ".ls-chart:last-child",
            ".ls-bottom",
            ".ls-no-model",
            ".ls-view",
            ".league-round-cards",
            ".league-team",
            ".ls-week",
            ".matchday-current",
            ".matchday-next",
            ".ls-detail .ls-metrics:last-child",
            ".league-race-view",
            ".league-race-table",
            ".league-race-view-head",
            ".team-pitch",
            ".season-projection-view",
            ".ls-forecast",
            ".competition-highlights",
            ".matchday-schedule",
            ".matchday-toolbar",
            "footer",
          ];
          const rects = {};
          for (const k of items) {
            const el = document.querySelector(k);
            if (el) rects[k] = box(el);
          }
          const blocks = [
            ...root.querySelectorAll(
              ".card,.card-body,.card-header,.ls-games,.ls-detail>*,.league-race-view>*,.competition-detail>.card-body>*,.competition-highlights>*,.matchday-schedule>*,.league-round-cards>*",
            ),
          ].map((e) => [e.className, box(e)]);
          const lastRows = root.querySelectorAll(
            ".ls-games tbody tr:last-child,.matchday-schedule .match-row,.team-pitch,.league-race-view .pagination,.season-projection-view>.standings-note",
          );
          const lastBottom = Math.max(...[...lastRows].map((e) => box(e)[4]));
          const inset = parseFloat(
            getComputedStyle(root.closest(".app-shell")).paddingBottom,
          );
          return {
            footerEnd: rects.footer[4] + inset,
            viewport: innerHeight,
            footerGap: rects.footer[1] - lastBottom,
            height: document.documentElement.scrollHeight,
            overflow: document.documentElement.scrollWidth - innerWidth,
            rects,
            blocks,
          };
        });
        const file = [id, width, view].join("-") + ".png";
        report.screens.push({ file, ...metrics });
        // Capture after the responsive layout checks, with the mobile bar at the foot.
        const viewport = p.viewportSize();
        if (width <= 640)
          await p.setViewportSize({
            width,
            height: metrics.height,
          });
        await page.evaluate(async (root) => {
          const images = [...root.querySelectorAll("img")];
          await Promise.race([
            Promise.all(images.map((img) => img.decode().catch(() => {}))),
            new Promise((resolve) => setTimeout(resolve, 2200)),
          ]);
        });
        try {
          await p.screenshot({
            path: join(out, file),
            fullPage: true,
            animations: "disabled",
          });
        } finally {
          if (width <= 640) await p.setViewportSize(viewport);
        }
        if (view === "projection") {
          const projected = await page
            .locator(".ls-forecast tbody tr")
            .first()
            .locator("td[data-stat=projectedPoints]")
            .boundingBox();
          assert.ok(
            projected &&
              projected.width > 0 &&
              projected.x + projected.width <= width,
            "projected points must be visible at " + width,
          );
        }
        assert.equal(await tab.getAttribute("aria-pressed"), "true");
        const b = metrics.rects;
        assert.equal(metrics.overflow, 0, file);
        assert.ok(
          Math.abs(metrics.footerEnd - metrics.height) <= 1,
          `${file}: footer ends at ${metrics.footerEnd}, page ends at ${metrics.height}`,
        );
        // A short page may use the remaining viewport, but must never add a scroll.
        assert.ok(
          metrics.footerGap >= 0 &&
            (metrics.footerGap <= 32 || metrics.height === metrics.viewport),
          `${file}: ${metrics.footerGap}px between last content and footer`,
        );
        assert.ok(
          Math.abs(
            b[".competition-detail-layout"][1] - b[".edition-tools"][4],
          ) <= 18 && Math.abs(b[".edition-tools"][1] - b[".ls-head"][4]) <= 16,
          file,
        );
        if (width >= 1067) {
          const aligned = (left, right, edge) =>
            assert.ok(
              Math.abs(b[left][edge] - b[right][edge]) <= 3,
              `${file}: ${left} and ${right} misaligned`,
            );
          if (view === "standings" && b[".ls-no-model"])
            aligned(".ls-main", ".ls-bottom", 4);
          else if (view === "standings" || view === "projection")
            aligned(".ls-main", ".ls-chart:last-child", 4);
          if (view === "matches") {
            aligned(".matchday-current", ".matchday-next", 1);
            assert.equal(
              await page.locator(".competition-highlights").count(),
              0,
            );
            assert.ok(
              (await page.locator(".matchday-current .ls-game-xg").count()) > 0,
            );
            assert.ok(
              (await page.locator(".matchday-next .list-forecast").count()) > 0,
            );
          }
          if (view === "players") {
            aligned(".league-race-view", ".ls-week", 1);
            aligned(".league-race-view", ".team-pitch", 4);
            assert.equal(await page.locator(".league-race-list").count(), 0);
          }
        }
        console.log(file, metrics.height, metrics.overflow);
      };
      await p.goto(league.href, { waitUntil: "domcontentloaded" });
      await $(".consent button").last().click();

      if (direct) {
        await inspect("projection");
        const rows = $(".ls-forecast tbody tr"),
          count = await rows.count();
        const idAt = async (index) => rows.nth(index).getAttribute("data-id");
        const selected = async () => $(".ls-detail").getAttribute("data-id");
        assert.ok(count >= 8);
        assert.equal(await selected(), await idAt(0));
        assert.equal(await $(".ls-place").count(), count);
        assert.equal(await $(".ls-mini").count(), count);
        assert.equal(
          await $(".ls-places").evaluate((el) =>
            el
              .closest(".ls-chart")
              .nextElementSibling.querySelector("svg")
              ?.classList.contains("ls-history"),
          ),
          true,
        );
        assert.equal(await $(".ls-games").count(), 2);
        const distribution = $(".ls-places");
        await distribution.press("End");
        assert.equal(
          await distribution.getAttribute("aria-valuenow"),
          String(count),
        );
        await distribution.press("Home");
        assert.equal(await distribution.getAttribute("aria-valuenow"), "1");
        await distribution.locator(".ls-place").nth(2).click();
        assert.equal(await distribution.getAttribute("aria-valuenow"), "3");
        const initialGames = await $(".ls-games tbody").allTextContents();
        const second = await idAt(1);
        await rows.nth(1).locator("button").press("Enter");
        assert.equal(await selected(), second);
        if (width <= 1040) {
          await p.waitForFunction(
            () =>
              document.querySelector(".ls-banner").getBoundingClientRect()
                .bottom < innerHeight,
          );
          await $(".ls-return").click();
          assert.equal(
            await rows
              .nth(1)
              .locator("button")
              .evaluate((el) => document.activeElement === el),
            true,
          );
        }
        assert.ok(
          (await $(".ls-detail a").getAttribute("href")).includes(second),
        );
        assert.notDeepEqual(
          await $(".ls-games tbody").allTextContents(),
          initialGames,
        );
        const capture = async (state) => {
          await p.mouse.move(1, 1);
          await p.evaluate(async () => {
            window.scrollTo(0, 0);
            document.activeElement?.blur();
            await document.fonts.ready;
            await Promise.all(
              [...document.images]
                .filter((el) => el.loading !== "lazy")
                .map((el) => el.decode().catch(() => {})),
            );
          });
          const size = await p.evaluate(() => [
            document.documentElement.scrollWidth,
            innerWidth,
            document.documentElement.scrollHeight,
          ]);
          assert.equal(size[0], size[1], state);
          const viewport = p.viewportSize();
          if (width <= 640) await p.setViewportSize({ width, height: size[2] });
          const file = [id, width, state].join("-") + ".png";
          await p.screenshot({
            path: join(out, file),
            fullPage: true,
            animations: "disabled",
          });
          if (width <= 640) await p.setViewportSize(viewport);
          (report.selections ??= []).push({ file, size, route: p.url() });
        };
        assert.equal(await $(".ls-games").count(), 2);
        assert.ok((await $(".ls-history circle").count()) > 0);
        await capture("second");
        for (const sort of [
          "title",
          "top4",
          "bottom2",
          "bottom3",
          "difficulty",
          "projectedPoints",
        ]) {
          await $(".ls-sort .home-settings-segment").click();
          await $('.ls-sort dialog[open] [data-value="' + sort + '"]').click();
          const scores = await rows.evaluateAll(
            (list, key) =>
              list.map((row) => {
                const cell = row.querySelector('[data-stat="' + key + '"]');
                if (!cell?.offsetWidth) throw Error(key + " hidden");
                return Number(cell.dataset.value);
              }),
            sort,
          );
          assert.ok(
            scores.every(Number.isFinite) && scores[0] > scores.at(-1),
            sort,
          );
          assert.deepEqual(
            scores,
            scores.slice().sort((a, b) => b - a),
          );
          assert.equal(await selected(), second);
          if (sort === "difficulty") await capture("schedule");
          if (sort === "bottom2") {
            await rows.first().click();
            const bottom = await idAt(0);
            assert.equal(await selected(), bottom);
            await capture("bottom");
            await p.reload({ waitUntil: "domcontentloaded" });
            await $('.ls-detail[data-id="' + bottom + '"] .ls-place')
              .first()
              .waitFor();
            assert.equal(await idAt(0), bottom);
            await $('.ls-forecast [data-id="' + second + '"] button').click();
          }
        }
        await $(".ls-games a").first().click();
        await p.waitForURL(/\/matchs\/?\?.*id=m_.*competition=l_/);
        await p.close();
        continue;
      }
      for (const view of ["standings", "matches", "projection", "players"])
        await inspect(view);
      if (width === 1440) {
        const first = $(".league-race-table tbody tr").first();
        const rank = await first.locator("td").first().innerText();
        await $(".league-race-view .pagination button").last().click();
        assert.notEqual(await first.locator("td").first().innerText(), rank);
        const previousWeek = await $(".ls-week .ls-heading span").innerText();
        await $(".league-round-select button").first().click();
        await $("dialog[open] .select-pill-option").nth(1).click();
        await p.waitForFunction((week) => {
          const current = document.querySelector(".ls-week .ls-heading span");
          return current && current.innerText !== week;
        }, previousWeek);
        assert.equal(await first.locator("td").first().innerText(), rank);
        assert.ok(
          (await $(".ls-week .ls-heading span").innerText()).includes(
            await $(".league-round-select button").first().innerText(),
          ),
        );
        await switchTo("matches").click();
        const before = await $(".matchday-heading").innerText();
        await $(".matchday-arrow").first().click();
        assert.notEqual(await $(".matchday-heading").innerText(), before);
        await $(".matchday-arrow").last().click();
        assert.equal(await $(".matchday-heading").innerText(), before);
        await $(".matchday-current a.match-row").first().click();
        await p.waitForURL(/\/matchs\/?\?.*id=m_.*competition=l_/);
      }
      await p.close();
    }
  }
  assert.deepEqual(report.errors, []);
} finally {
  await writeFile(join(out, "review.json"), JSON.stringify(report, null, 2));
  await b.close();
}
