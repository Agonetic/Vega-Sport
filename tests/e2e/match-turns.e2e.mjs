// « Tournants », the first view of a finished match's « Analyses », on live data.
// PLAYWRIGHT_CORE=… node tests/e2e/match-turns.e2e.mjs [origin] [output] [engine-width]
//
// Failure modes checked (docs/FAILURE_MODES_MATCH_TURNS.md): a figure that does not add up to
// the result, a scenario that changes nothing or cannot be undone, a control out of reach of
// the keyboard or a finger, a view the page forgets on reload, the other views lost, a match
// the model cannot explain left loading, and a text missing from a language.
import assert from "node:assert/strict";
import { onScreens, SCREENS } from "./support/analysis-page.mjs";
const [
  ,
  ,
  root = "http://127.0.0.1:3303",
  out = "dashboard/outputs/match-turns/e2e",
  only,
] = process.argv;
const [chromium, , webkit] = SCREENS.map(([engine]) => engine);
const screens = [
  ...SCREENS,
  [chromium, 1024],
  [chromium, 1440, "ru"],
  [webkit, 390, "de"],
  [webkit, 320, "en"],
].filter(
  ([engine, width, lang = "fr"]) =>
    !only || only === `${engine.name()}-${width}-${lang}`,
);
const page_ = (id, competition, hash = "") =>
  `${root}/matchs?season=2026%2F2027&focus=europe&id=${id}&competition=${competition}&view=analyses${hash}`;
const MATCHES = [
  ["m_2ATpSk", "l_0bfbkO", "2–4"],
  ["m_0chCVz", "l_4WFCIZ", "3–3"], // an own goal, a draw
  ["m_4aNtHe", "l_3FJFUl", "2–0"], // a dismissal, 41 shots
];
const figure = (text) =>
  Number(
    text
      .replace(/[^\d.,−-]/g, "")
      .replace("−", "-")
      .replace(",", "."),
  ) || 0;

await onScreens(
  root,
  out,
  async ({ page, $, act, snap, phone, name }) => {
    page.setDefaultTimeout(20000);
    const go = (...match) =>
      page.goto(page_(...match), { waitUntil: "domcontentloaded" });
    // Sticky bars are drawn where the page is scrolled: back to the top for the picture.
    const picture = async (state) => {
      await page.evaluate(() => {
        document.activeElement?.blur();
        scrollTo({ top: 0, behavior: "instant" });
      });
      await page.waitForTimeout(250);
      await snap(state);
    };
    const scenario = () => $("[data-scenario] > strong").innerText();
    for (const [id, competition, score] of MATCHES) {
      await go(id, competition);
      await $("[data-turns]").waitFor();
      // The first view, and none of the others lost.
      assert.equal(
        await $(".ma-topics button").first().getAttribute("data-topic"),
        "turns",
      );
      await $(".ma-topics button").nth(6).waitFor();
      // The parts add up to the result, each rounded.
      const rows = await $("[data-causes] .an-row > b").allInnerTexts();
      const [start, end] = [rows[0], rows.at(-1)].map(figure);
      const parts = rows.slice(1, -1).map(figure);
      const sum = start + parts.reduce((a, b) => a + b, 0);
      assert.ok(
        Math.abs(sum - end) <= rows.length / 2,
        `${name} ${id}: ${rows}`,
      );
      assert.ok([0, 100].includes(end));
      await $("[data-people] img").first().waitFor();
      await picture(id);

      // Every other result offered is the one its shots give, and is undone.
      const results = $("[data-result]");
      assert.ok((await results.count()) > 0, `${name} ${id}`);
      for (let i = 0; i < (await results.count()); i++) {
        const wanted = await results.nth(i).getAttribute("data-result");
        await act(results.nth(i).locator("[data-try]"));
        await $("[data-scenario]").waitFor();
        assert.equal(await scenario(), wanted);
        assert.notEqual(wanted, score);
        assert.equal(await $("path.mt-other").count(), 1);
        await page.waitForFunction(() => {
          const box = document
            .querySelector(".mt-plot")
            .getBoundingClientRect();
          return box.top < innerHeight * 0.75 && box.bottom > 80;
        });
      }
      await picture(`${id}-other`);
      await act($("[data-reset]"));
      await $("[data-scenario]").waitFor({ state: "detached" });
    }

    // One shot: the opening goal missed, then back.
    await go(...MATCHES[0].slice(0, 2));
    await $("[data-turns]").waitFor();
    const minute = () => $(".mt-panel > header b").innerText();
    assert.equal(await minute(), "1′");
    await act($("[data-turn]"));
    await $("[data-scenario]").waitFor();
    assert.equal(await scenario(), "2–3");
    await act($("[data-turn]"));
    await $("[data-scenario]").waitFor({ state: "detached" });
    await act($('[data-step="1"]'));
    assert.equal(await minute(), "3′");
    // The other side's chance is another curve.
    const curve = () => $("path.mt-real").getAttribute("d");
    const before = await curve();
    await act($("#turns-lab .segmented-control button").first());
    await page.waitForFunction(
      (d) => document.querySelector("path.mt-real").getAttribute("d") !== d,
      before,
    );
    // A dismissal, moved with the keyboard, then Escape.
    await act($("[data-add-red]"));
    await $(".mt-dismissal input").focus();
    await page.keyboard.press("ArrowRight");
    assert.equal(await $(".mt-dismissal output").innerText(), "31′");
    assert.equal(await $("path.mt-other").count(), 1);
    await picture("dismissal");
    await $(".mt-dismissal input").focus();
    await page.keyboard.press("Escape");
    await $("[data-scenario]").waitFor({ state: "detached" });
    // The shots are one stop of the keyboard, then the arrows.
    assert.equal(await $('.mt-shot[tabindex="0"]').count(), 1);
    await $('.mt-shot[tabindex="0"]').focus();
    await page.keyboard.press("ArrowRight");
    await page.waitForFunction(() =>
      document.activeElement.matches('.mt-shot[aria-pressed="true"]'),
    );
    assert.notEqual(await minute(), "3′");
    // A finger or a pointer on a mark chooses it: the one farthest from the others.
    const at = await page.evaluate(() => {
      document.querySelector(".mt-plot").scrollIntoView({ block: "center" });
      const marks = [
        ...document.querySelectorAll('.mt-shot[aria-pressed="false"]'),
      ].map((mark) => {
        const box = mark.querySelector(".ring").getBoundingClientRect();
        return [box.x + box.width / 2, box.y + box.height / 2, mark];
      });
      const room = ([x, y]) =>
        marks
          .map((m) => Math.hypot(m[0] - x, m[1] - y))
          .sort((a, b) => a - b)[1];
      const [x, y, mark] = marks.sort((a, b) => room(b) - room(a))[0];
      return { x, y, id: mark.dataset.shot };
    });
    await (phone
      ? page.touchscreen.tap(at.x, at.y)
      : page.mouse.click(at.x, at.y));
    await $(`.mt-shot[data-shot="${at.id}"][aria-pressed="true"]`).waitFor();
    // A player's own shots.
    await act($("[data-people] button").first());
    assert.ok((await $(".mt-shot[data-dim]").count()) > 10);
    await act($("[data-people] button").first());
    assert.equal(await $(".mt-shot[data-dim]").count(), 0);
    // What a finger must reach.
    const low = await page.evaluate(() =>
      [...document.querySelectorAll("[data-turns] button")]
        .filter((b) => b.getBoundingClientRect().height < 28)
        .map((b) => b.className),
    );
    assert.deepEqual(low, [], name);

    // Another view, a reload, and back to the first.
    await act($('[data-topic="chances"]'));
    await $("[data-turns]").waitFor({ state: "detached" });
    await page.reload({ waitUntil: "domcontentloaded" });
    await $('[data-topic="chances"][aria-pressed="true"]').waitFor();
    await act($('[data-topic="turns"]'));
    await $("[data-turns]").waitFor();

    // A match without shots: the view is not offered and nothing loads forever.
    await go("m_v0762063", "l_2WZ2tt", "#turns");
    await page.waitForFunction(
      () => !document.querySelector(".ma-analyses, .panel .skeleton"),
      null,
      { timeout: 20000 },
    );
    assert.equal(await $("[data-turns]").count(), 0);
  },
  screens,
);
