import test from "node:test";
import assert from "node:assert/strict";
import { tree } from "./support/render-tree.mjs";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { lateReads, openPage } from "./support/drive-component.mjs";

const paris = { id: "p", name: "Paris" }, madrid = { id: "m", name: "Madrid" };
const input = e => e.type === "input", option = e => e.props.role === "option";

async function picker(t, player = false) {
  const page = openPage(t), requests = lateReads(), picked = [];
  const data = { season: "2026/2027", manifest: { publicationVersion: "11" } };
  const load = tree({
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "i18n/tools.js": { useTools: () => ({ tl: key => key }) },
    "hooks/FootballContext.jsx": { useFootballData: () => data },
    "services/compact-reads.js": {
      compactGeneration: manifest => manifest.publicationVersion,
      readCompact: async (_, params) => ({ data: { clubs: await requests.read(params) } }),
    },
    "services/global-search-client.js": {
      searchIdentities: async (q, season, { generation }) => ({ players: await requests.read({ q, season, generation }) }),
    },
    "components/UI.jsx": { ClubCrest: () => null, Media: () => null },
  });
  const pickers = load("components/ClubPicker.jsx");
  const Picker = player ? pickers.PlayerPicker : pickers.default;
  const props = { suggestions: [paris, madrid], onSelect: item => picked.push(item.id) };
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const menu = await page.mount(given => {
    const child = Picker(given);
    return child.type(child.props);
  }, props);
  const open = () => menu.fire(e => e.type === "button");
  const key = key => menu.fire(input, "onKeyDown", { key, preventDefault() {} });
  const type = value => menu.fire(input, "onChange", { target: { value } });
  const wait = () => React.act(async () => t.mock.timers.tick(200));
  await open();
  return { ...requests, data, picked, menu, open, key, type, wait, update: change => menu.render({ ...props, ...change }) };
}

test("typing a new query immediately retires the previous keyboard choice", async t => {
  const p = await picker(t);
  await p.type("Paris"); await p.wait(); await p.answer(0, [paris]);
  assert.equal(p.menu.all(option).length, 1);
  await p.type("Madrid"); await p.key("Enter");
  assert.deepEqual(p.picked, []);
  await p.key("ArrowDown"); await p.wait(); await p.answer(1, [madrid]);
  assert.ok(p.menu.find(input).props["aria-activedescendant"]);
  await p.key("Enter");
  assert.deepEqual(p.picked, ["m"]);
});

test("pressing Down before results arrive keeps the first result reachable", async t => {
  const p = await picker(t);
  await p.type("Paris"); await p.key("ArrowDown"); await p.wait(); await p.answer(0, [paris]);
  await p.key("Enter");
  assert.deepEqual(p.picked, ["p"]);
});

test("a player found shows his club and his photo: six players can share a name", async t => {
  const p = await picker(t, true);
  await p.type("Vinicius"); await p.wait();
  // As /api/search answers.
  await p.answer(0, [{ kind: "players", id: "p_2LE0rN", name: "Vinícius Júnior", imageUrl: "https://cdn.test/v.webp", meta: "Real Madrid", rank: 1 }]);
  const { item } = p.menu.find(option).props.children.props;
  assert.deepEqual([item.name, item.meta, item.imageUrl], ["Vinícius Júnior", "Real Madrid", "https://cdn.test/v.webp"]);
});

for (const player of [false, true]) {
  const subject = player ? "player" : "club";
  test(subject + " suggestions and results cannot pick the other side after reopening", async t => {
    const p = await picker(t, player);
    await p.type("Paris"); await p.wait(); await p.answer(0, [paris]);
    await p.key("Escape"); await p.update({ exclude: "p" }); await p.open(); await p.key("Enter");
    assert.deepEqual(p.picked, []);
    await p.type(""); await p.key("Enter");
    assert.deepEqual(p.picked, ["m"]);
  });

  test(subject + " results belong to the requested season and publication, even after a late answer", async t => {
    const p = await picker(t, player);
    await p.type("United"); await p.wait(); await p.answer(0, [paris]);
    p.data.season = "2027/2028"; await p.update({});
    assert.equal(p.menu.all(option).length, 0);
    await p.wait();
    p.data.manifest.publicationVersion = "12"; await p.update({}); await p.wait();
    assert.equal(p.asked[2].params.generation, "12");
    assert.equal(p.asked[2].params.season, "2027/2028");
    await p.answer(2, [madrid]); await p.answer(1, [paris]); await p.key("Enter");
    assert.deepEqual(p.picked, ["m"]);
  });
}
