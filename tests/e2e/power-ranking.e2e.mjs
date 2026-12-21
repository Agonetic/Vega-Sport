// End-to-end test of the local power ranking with the published 2026/27 season.
// Detect filters leaking between boards, clipped controls, stale selection and wrong links.
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
const pw = createRequire(import.meta.url)(
  process.env.PLAYWRIGHT_CORE || "playwright-core",
);
// Run with PLAYWRIGHT_CORE set to the installed package path, plus origin and screenshot directory.
const [, , root, dir] = process.argv;
await mkdir(dir, { recursive: true });
const errors = [],
  report = [];
for (const width of (process.env.WIDTHS || "390,1440,320,430")
  .split(",")
  .map(Number)) {
  const mobile = width < 700;
  const engine = mobile ? "webkit" : "chromium";
  const browser = await pw[engine].launch();
  try {
    const page = await browser.newPage({
      ...(mobile ? pw.devices["iPhone 13"] : {}),
      locale: "fr",
      colorScheme: width === 320 || width === 430 ? "light" : "dark",
      viewport: { width, height: mobile ? 844 : 970 },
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
            ".power-ranking-table,.rb-tools,.power-tabs,.rb-detail .rb-small,.rb-columns",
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
    };
    await page.goto(
      root + "/power-ranking?season=2026%2F2027&focus=europe&tab=players",
      { waitUntil: "domcontentloaded" },
    );
    await el(".consent button")
      .last()
      .click({ timeout: 2700 })
      .catch(() => {});
    await el(".rb-detail .rb-banner .rb-photo").waitFor();
    const search = el(".rb-filter input");
    const rows = el(".power-ranking-table .rb-pick");
    const active = el(".rb-detail .rb-bio strong").first();
    const select = async (name) => {
      const row = rows.nth(1);
      const expected = await row.locator(".rb-name").innerText();
      await click(row);
      assert.equal(await row.getAttribute("aria-pressed"), "true");
      assert.ok((await active.innerText()).length);
      if (name === "players") assert.equal(await active.innerText(), expected);
      if (mobile) {
        assert.equal(
          await el(".rb-phone .rb-bio strong").first().innerText(),
          await active.innerText(),
        );
        await click(el(".rb-detail .rb-return").first());
      }
      await click(el(".rb-pager button").last());
      assert.match(await el(".rb-pager").first().innerText(), /13/);
    };
    await save("players");
    await search.fill("Bruno");
    await rows.first().filter({ hasText: /Bruno/ }).waitFor();
    await tab("Clubs");
    await el(".rb-filter input").waitFor();
    assert.equal(
      await search.inputValue(),
      "",
      "search leaked from players to clubs",
    );
    await el(".rb-detail .rb-banner .rb-big").waitFor();
    await save("clubs");
    await select("clubs");
    await click(el(".rb-tools button").first());
    await click(el('.select-pill-list button[data-value="ESP"]'));
    await el(".rb-detail .rb-bio small").filter({ hasText: "ESP" }).waitFor();
    await save("spain");
    await tab("Joueurs");
    await el(".rb-detail .rb-banner .rb-photo").waitFor();
    await select("players");
    await click(el(".rb-tools button").first());
    await click(
      page.getByRole("button", { name: "Défenseurs centraux", exact: true }),
    );
    await page.waitForURL((u) => u.searchParams.get("role") === "centre_back");
    await el(".rb-detail .rb-bio small")
      .filter({ hasText: "Défenseur central" })
      .waitFor();
    await click(el(".rb-ranges button").first());
    await click(el('.select-pill-list button[data-value="1"]'));
    await el(".rb-pick .rb-number").filter({ hasText: /^101$/ }).waitFor();
    assert.match(await el(".rb-pager").first().innerText(), /101–112/);
    assert.equal(await el(".power-ranking-table th.rb-position").count(), 0);
    await save("role");
    const target = await el(".rb-detail .rb-profile").getAttribute("href");
    assert.match(target, /id=p_/);
    await tab("Nations");
    await el(".power-ranking-table tbody a").first().waitFor();
    await save("nations");
    if (mobile) {
      await click(el(".power-nations .segmented-control button").last());
      await el(".power-nations .power-record").first().waitFor();
      await save("record");
    }
    await tab("Joueurs");
    await el(".rb-detail .rb-banner .rb-photo").waitFor();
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
