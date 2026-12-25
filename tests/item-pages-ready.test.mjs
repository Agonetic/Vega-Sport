// A match's and a club's own page stay on screen from the server's HTML on (24 December 2026). Their profile used to be
// a deferred part of the page: the first data that changed before its code had arrived sent the page already drawn back
// to its skeleton, for 1 to 4 s. Heights are held for the same reason: what is drawn must not move once it is read.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { compile, React, renderToStaticMarkup, root } from "./support/render-component.mjs";
import * as clock from "../dashboard/frontend/src/services/match-clock.js";
import { probabilityLines } from "../dashboard/frontend/src/services/forecasts.js";
import * as summary from "../dashboard/frontend/src/services/match-summary.js";
import { summaryStyles } from "../dashboard/frontend/src/components/match-summary-styles.js";

const requireLocal = createRequire(path.join(root, "dashboard/package.json"));
const babel = requireLocal("next/dist/compiled/babel/core"), preset = requireLocal("next/dist/compiled/babel/preset-react");
const read = (file) => fs.readFile(path.join(root, "dashboard/frontend", file), "utf8");

test("a match's and a club's own page bring their profile's code; the other pages leave it for later", async () => {
  for (const [folder, view, profile, list, loader] of [
    // A match's code has its one loader in page-code.js, shared with what is read ahead of a tap.
    ["matchs", "MatchPage", "MatchDetail", "MatchesPage", "services/page-code.js"],
    ["clubs", "ClubPage", "ClubScoutProfile", "ClubsPage", "views/ClubsPage.jsx"],
  ]) {
    const page = (name) => read(`app/(locale)/loc/[lang]/${folder}/${name}/page.jsx`);
    for (const own of ["e/[id]", "d"])
      assert.match(await page(own), new RegExp(`import Page from "[./]+/src/views/${view}\\.jsx";`), `${folder}/${own}`);
    // The shell of in-app visits opens the list as well as an item: it keeps the smaller entry point.
    assert.doesNotMatch(await page("s"), new RegExp(`${view}|${profile}`));
    const own = await read(`src/views/${view}.jsx`), shared = await read(`src/views/${list}.jsx`);
    assert.match(own, new RegExp(`^"use client";\nimport ${profile} from "\\.\\./components/${profile}\\.jsx";`));
    assert.match(own, new RegExp(`return <${list} \\w+=\\{${profile}\\} />;`));
    assert.doesNotMatch(shared, new RegExp(`import ${profile} from`));
    assert.match(await read(`src/${loader}`), new RegExp(`import\\("\\.\\./components/${profile}\\.jsx"\\)`));
    assert.match(shared, /const Lazy(Detail|Profile) = lazy\(load(MatchDetail|ClubProfile)\);/);
  }
});

test("an item's own page is drawn as its HTML was made until it is ready: at that time, without the address's tab", async () => {
  for (const folder of ["matchs", "clubs", "joueurs"])
    assert.match(await read(`app/(locale)/loc/[lang]/${folder}/e/[id]/page.jsx`), /renderEntityRoute\("\w+", Page, \{ lang, id, isStatic: true \}\)/, folder);
  // The clock and the address, in what the match's page draws first. Read directly, they give another page than the
  // HTML (a countdown three minutes older, a link to the statistics): React threw the page away and drew it again.
  for (const file of ["MatchDetail", "MatchNav"]) {
    const code = await read(`src/components/${file}.jsx`), count = (found) => (code.match(found) || []).length;
    assert.ok(count(/useSearchParams\(\)/g) > 0 && count(/useSearchParams\(\)/g) === count(/useStaticQuery\(useSearchParams\(\)\)/g), file);
    assert.ok(count(/useState\(\(\) => Date\.now\(\)\)/g) > 0 && count(/useState\(\(\) => Date\.now\(\)\)/g) === count(/= useStaticTime\(clock\)/g), file);
  }
});

/** The heights the match's clock is drawn at, by the width it measures (the server draws it for 710 px), and its tooltips. */
async function clocks(widths) {
  const team = (id, score) => ({ id, name: id, score });
  const match = {
    id: "m_1", home: team("t_h", 1), away: team("t_a", 0),
    shots: [{ id: "one", minute: 30, period: "FirstHalf", teamId: "t_h", playerName: "Kylian Test", xg: 0.3, isGoal: true }],
  };
  const points = Array.from({ length: 91 }, (_, minute) => ({ minute, home: 0.4, draw: 0.3, away: 0.3, score: [0, 0] }));
  const chart = probabilityLines({ status: "finished", points, events: [] });
  const review = summary.reviewShots(match), windowed = summary.shotWindow(review, "all");
  const heights = [], titles = [];
  for (const width of widths) {
    const { MatchStory } = await compile("components/MatchSummaryTrends.jsx", {
      "../hooks/useMatchSection.js": () => ({ data: { events: [], points: [] } }), "../hooks/useBoxWidth.js": () => [null, width],
      "../services/match-momentum.js": { momentumPanels: () => [] }, "../services/match-summary.js": summary, "../services/match-clock.js": clock,
      "../services/forecasts.js": { shareTriplet: (home, draw, away) => ({ home, draw, away }) }, "../services/format.js": { number: String },
      "./HomeCommon.jsx": { clubLabel: (name) => name }, "./MatchWinProbability.jsx": { __esModule: true, default: () => null, spreadChips: (at) => at },
      "./MatchMomentum.jsx": () => null, "./Hint.jsx": { Hint: () => null }, "./Icon.jsx": () => null,
      "./MatchSummaryShots.jsx": { minute: (row) => `${row.minute}′`, scoringSide: (row) => row.side, Periods: () => null },
      "./UI.jsx": { Media: () => null, Skeleton: () => null, Modal: () => null },
    });
    for (const mode of ["probability", "xg"]) {
      const html = renderToStaticMarkup(React.createElement(MatchStory, {
        match, chart, windowed, active: windowed.rows[0], pick: () => {}, periods: review.periods, period: "all", change: () => {},
        mode, setMode: () => {}, hasVega: true, hasRaw: true, goalChanges: new Map(),
      }));
      titles.push(...[...html.matchAll(/<title>(.*?)<\/title>/g)].map((m) => m[1]));
      const [, w, h] = html.match(/<svg viewBox="0 0 (\d+) (\d+)"[^>]*class="ms-axis"/) || [];
      heights.push([Number(w), Number(h)]);
    }
  }
  return { heights, titles };
}

test("the match's clock has its final height before its width is known", async () => {
  const [wide, narrow] = [/\n\.ms-axis \{[^}]*\bheight:(\d+)px/, /@container\(max-width:(449)px\) \{ \.ms-axis \{ height:(\d+)px; \} \}/].map((rule) => summaryStyles.match(rule));
  assert.ok(wide && narrow, "the held heights are in the summary's styles");
  assert.ok(summaryStyles.indexOf(narrow[0]) > summaryStyles.indexOf(wide[0]), "the narrow one comes last, or it never applies");
  assert.match(summaryStyles, /\.ms-summary \{ container-type:inline-size;/);
  const held = (width) => Number(width <= Number(narrow[1]) ? narrow[2] : wide[1]);
  const { heights } = await clocks([340, 361, 449, 450, 581, 710, 960]);
  for (const [width, height] of heights) assert.equal(held(width), height, `${width} px wide`);
});

test("a goal's tooltip is in the server's HTML: an empty one is an hydration error, and the page is drawn again", async () => {
  const { titles } = await clocks([710]);
  assert.ok(titles.includes("30′ · Kylian Test") && titles.every(Boolean), JSON.stringify(titles));
  // React's server keeps a title's text only when it is one piece: `<title>{a} · {b}</title>` gives an empty one.
  const files = (await fs.readdir(path.join(root, "dashboard/frontend/src"), { recursive: true })).filter((file) => file.endsWith(".jsx"));
  for (const file of files) {
    const code = await read(`src/${file}`);
    if (!code.includes("<title")) continue;
    babel.traverse(babel.parseSync(code, { babelrc: false, configFile: false, presets: [preset], sourceType: "module" }), {
      JSXElement({ node }) {
        if (node.openingElement.name.name !== "title") return;
        const pieces = node.children.filter((child) =>
          child.type === "JSXText" ? child.value.trim() || !child.value.includes("\n") : child.expression?.type !== "JSXEmptyExpression");
        assert.ok(pieces.length < 2, `${file}:${node.loc.start.line}: a title in ${pieces.length} pieces`);
      },
    });
  }
});

test("the clubs' directory holds the height of its first page while it is read, on a phone", async () => {
  const page = await read("src/server/ClubDirectoryPage.jsx");
  const inside = (width) => page.split(`@media(max-width:${width}px){`)[1]?.split("\n}")[0] || "";
  // Measured on a phone and on a tablet: the ten rows of the ranking with their loading marks.
  assert.match(inside(930), /\.club-board \.skeleton-table\{min-height:671px\}/);
  assert.match(inside(600), /\.club-board \.skeleton-table\{min-height:675px\}/);
});
