// node tests/e2e/nations-directory.e2e.mjs [origin] [screenshots directory]
// Exercise the national-team directory, its ranking and the route into a profile.
import assert from "node:assert/strict";
import { reviewScreens } from "./three-screens.mjs";

const [
  ,
  ,
  root = "http://127.0.0.1:3295",
  dir = "dashboard/outputs/nations14/e2e",
] = process.argv;
const url = new URL("/nations?season=2026%2F2027&focus=europe", root);

await reviewScreens(
  root,
  dir,
  async ({ page, width, mobile, click, pageErrors: errors, saveDirectory }) => {
    const board = page.locator(".rb.nations-board");
    const table = board.locator(".rb-table").first();
    // Only the current page has rows: the other nations are links, in a noscript of the server HTML.
    const rows = table.locator("tbody tr");
    const pager = board.locator(".rb-pager");
    const profile = board.locator(".rb-profile");
    const ranked = page.getByRole("button", { name: /^Classées/i });
    const all = page.getByRole("button", { name: /^Toutes/i });
    const total = async () => {
      const range = await pager.locator("span").innerText();
      return Number(range.split("/").at(-1).replace(/\D/g, ""));
    };
    const save = (name) =>
      saveDirectory(
        name,
        "html,main,.nations-board,.rb-panel,.rb-table,.rb-detail,.rb-pager,.power-tabs,.nations-heading-bar,.nations-toolbar .segmented-control button",
        name + " at " + width + "px",
      );
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await rows.nth(1).waitFor();
    await profile.waitFor();
    await page.evaluate(() => document.fonts.ready);
    assert.equal(await ranked.getAttribute("aria-pressed"), "true");
    const rankedTotal = await total();
    assert.ok(rankedTotal > (await rows.count()));
    await board.locator(".rb-history svg[role=img]").first().waitFor();
    await save("ranked");

    const search = page.locator(".nations-search input");
    await search.fill("France");
    await profile.filter({ hasText: "France" }).waitFor();
    await search.fill("");

    const first = await rows.first().locator(".rb-name").innerText();
    await click(pager.locator("button").last());
    assert.notEqual(await rows.first().locator(".rb-name").innerText(), first);
    await click(pager.locator("button").first());
    assert.equal(await rows.first().locator(".rb-name").innerText(), first);

    // Check the drawn numbers in both directions, including negative Elo changes.
    for (const label of [/^Δ\s*Elo/, /^Écart/, /^Elo/]) {
      const column = table.locator("th").filter({ hasText: label });
      const index = await column.evaluate((th) => th.cellIndex);
      const directions = [];
      for (let turn = 0; turn < 2; turn++) {
        await click(column.locator("button"));
        const direction = await column.getAttribute("aria-sort");
        directions.push(direction);
        const values = await rows.evaluateAll(
          (items, i) =>
            items
              .map((row) =>
                Number(
                  row.cells[i].innerText
                    .replace(/\s/g, "")
                    .replace("−", "-")
                    .replace(",", "."),
                ),
              )
              .filter(Number.isFinite),
          index,
        );
        assert.ok(values.length >= 2, "Missing values for " + label);
        const sign = direction === "ascending" ? 1 : -1;
        assert.deepEqual(
          values,
          [...values].sort((a, b) => sign * (a - b)),
          String(label),
        );
      }
      assert.deepEqual(directions.sort(), ["ascending", "descending"]);
    }

    await click(all);
    assert.equal(await all.getAttribute("aria-pressed"), "true");
    assert.ok((await total()) > rankedTotal);
    await save("all");
    await click(ranked);
    assert.equal(await ranked.getAttribute("aria-pressed"), "true");
    assert.equal(await total(), rankedTotal);

    const other = rows
      .filter({ has: page.locator('.rb-pick[aria-pressed="false"]') })
      .first();
    const name = await other
      .locator(".rb-name")
      .evaluate((n) => n.firstChild.textContent.trim());
    const previous = await profile.getAttribute("href");
    await click(other.locator(".rb-pick"));
    await profile.filter({ hasText: name }).waitFor();
    const href = await profile.getAttribute("href");
    assert.notEqual(href, previous);
    const id = new URL(href, root).searchParams.get("id");
    assert.match(id, /^t_/);
    if (mobile) {
      await page.waitForFunction(() => {
        const rect = document
          .querySelector(".nations-board .rb-profile")
          ?.getBoundingClientRect();
        return rect && rect.top >= 0 && rect.bottom <= innerHeight;
      });
    }
    await save("selection");
    if (mobile) {
      await click(board.locator(".rb-return"));
      await page.waitForFunction(() =>
        document.activeElement?.matches(
          '.nations-board .rb-pick[aria-pressed="true"]',
        ),
      );
      await click(rows.locator('.rb-pick[aria-pressed="true"]'));
    }
    await click(profile);
    await page.waitForURL(
      (u) =>
        u.pathname.startsWith("/nations") && u.searchParams.get("id") === id,
    );
    await page.locator(".team-hero-name").filter({ hasText: name }).waitFor();
    await page.locator("#nation-panel").waitFor();
    assert.equal(await board.count(), 0);
    // The last French match of Euro 2024 was in July. The curve has to
    // include it without borrowing newer matches from the all-time history.
    await page.goto(url.href, { waitUntil: "domcontentloaded" });
    await search.fill("France");
    await click(page.locator(".nations-heading-bar .home-settings-segment"));
    await click(
      page.locator('dialog .home-settings-season[data-value="2023/2024"]'),
    );
    await profile.filter({ hasText: "2023/2024" }).waitFor();
    const history = board.locator(".rb-history");
    await history.locator('[data-result="2024-07-09"]').waitFor();
    await history.getByText(/France.*9 juil. 2024/).waitFor();
    const ranges = history.locator(".segmented-control button");
    await click(ranges.last());
    assert.equal(await ranges.last().getAttribute("aria-pressed"), "true");
    await click(ranges.first());
    assert.equal(await ranges.first().getAttribute("aria-pressed"), "true");
    await save("historical");
    assert.deepEqual(errors, []);
    console.log("PASS national teams", width, id);
  },
);
