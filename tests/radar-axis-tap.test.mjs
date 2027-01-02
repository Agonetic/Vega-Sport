// An axis of a radar read with a finger, a mouse or the keyboard. On a phone the first tap opened the axis then closed it
// at once: a browser sends the hover and the focus of a tap before its click, and the click toggles.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, others, renderToStaticMarkup, serviceModules } from "./support/render-component.mjs";
import { openPage } from "./support/drive-component.mjs";

const services = await serviceModules("radar-axis", "scouting", "player-replacements");
const h = React.createElement;

/** A radar whose state is kept from one drawing to the next, and the handlers of its axes. */
async function radar(file, element) {
  const kept = [], axes = {};
  let slot = 0;
  const react = {
    ...React,
    useState(initial) {
      const i = slot++;
      if (!(i in kept)) kept[i] = initial;
      return [kept[i], (value) => (kept[i] = value)];
    },
    createElement(type, props, ...children) {
      if (props?.["data-radar-axis"]) axes[props["data-radar-axis"]] = props;
      return h(type, props, ...children);
    },
  };
  const module = await compile(file, others({ react, ...services }));
  const Page = () => element(module, react);
  const draw = () => ((slot = 0), renderToStaticMarkup(h(Page)));
  draw();
  return {
    draw,
    /** Each event reaches the page as the one before left it. */
    send(key, events) {
      for (const [name, event] of events) axes[key][name]?.(event), draw();
    },
    /** A mouse that goes from one axis, if any, to another. */
    pass(from, to) {
      const mouse = { pointerType: "mouse" };
      for (const [key, name, event] of [[from, "onPointerLeave", mouse], [to, "onPointerEnter", mouse], [from, "onMouseLeave", {}], [to, "onMouseEnter", {}]])
        if (key) axes[key][name]?.(event), draw();
    },
    open: () => Object.keys(axes).filter((key) => axes[key]["aria-pressed"]),
  };
}
test("the replacement radar omits missing axes and preserves measured zero at the centre", async () => {
  const { draw } = await radar("components/PlayerReplacements.jsx", ({ ProfileRadar }) => h(ProfileRadar, {
    reference:{ name:"A", axes:{ construction:0, creation:45, percussion:null } },
    candidate:{ name:"B", axes:null },
  }));
  const html = draw();
  assert.equal((html.match(/<circle /g) || []).length, 2);
  assert.match(html, /cx="170" cy="152"/);
  assert.equal((html.match(/<polygon /g) || []).length, 4);
});

test("missing player percentiles leave gaps while a measured zero stays on the comparison radar", async () => {
  const { draw } = await radar("components/PlayerComparison.jsx", ({ ComparisonRadar }) => h(ComparisonRadar, {
    keys:["goals","assists","xg"], samples:[{name:"A"}], centiles:[{goals:0,assists:50,xg:null}],
  }));
  const html = draw();
  assert.equal((html.match(/<polygon /g) || []).length, 4);
  assert.match(html, /cx="230" cy="185"/);
});

async function replacements(root, { value, searchIdentities } = {}) {
  const stubs = {
    "../hooks/FootballContext.jsx": { useFootballData: () => ({season:"2030", href: String}) },
    "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "../services/player-replacements.js": { ...services["../services/player-replacements.js"], usePlayerReplacements:()=>({enabled: Boolean(value), value}) },
    "../services/global-search-client.js": { searchIdentities },
  };
  const { default: Replacements } = await compile("components/PlayerReplacements.jsx", others(stubs));
  return root.mount(Replacements, {fallback: value?.reference});
}

test("the two replacement bars share a scale and retain measurement precision and units", async t => {
  const root = openPage(t);
  const reference = {id:"ref", name:"A", context:{defensiveP90: 4, distanceP90: 12500, runningP90:0, cardPointsP90:0.03}};
  const candidate = {id:"cand", name:"B", context:{defensiveP90: 8, defensive:90, runningP90:400, sprintsP90:5, cardPointsP90:0.04, foulsP90:2}};
  const parent = await replacements(root, {value: {reference, similar:[candidate]}});
  const tab = parent.find(({type})=>type.name === "Comparison");
  const card = await root.mount(tab.type, tab.props);
  const detail = async part => {
    await card.fire(({props})=>props["data-fit-component"] === part);
    const pane = card.find(({type})=>type.name === "ComponentDetail");
    const contents = await root.mount(pane.type, pane.props);
    return contents.find(({props})=>props.rows).props.rows;
  };
  const [actions, position] = await detail("defense");
  assert.equal(actions[4],8 * 1.15);
  assert.equal(actions[3](actions[1]),"4,0");
  assert.equal(position[3](position[1]),"—");
  const [distance, running, sprints] = await detail("effort");
  assert.equal(distance[4],13000);
  assert.equal(distance[3](distance[1]),"12,5 km");
  assert.equal(running[3](running[1]),"0 m");
  assert.equal(sprints[4],5 * 1.15);
  const [fouls, cards] = await detail("discipline");
  assert.equal(fouls[4],2 * 1.15);
  assert.equal(cards[4],0.1 * 1.15);
  assert.equal(cards[3](cards[2]),"0,04");
});

test("replacement search selects only visible results from the current query and season", async (t) => {
  t.mock.timers.enable({ apis:["setTimeout"] });
  const root = openPage(t);
  const picked = [], calls = [];
  const parent = await replacements(root, {
    searchIdentities: (query, season, {signal}) => new Promise((resolve,reject) => calls.push({query,season,signal,resolve,reject})),
  });
  const entry = parent.find(({type})=>type.name === "ReferenceSearch");
  const props = {season:entry.props.season, onPick:id=>picked.push(id)};
  const page = await root.mount(entry.type, props);
  const input = e => e.type === "input";
  const type = value => page.fire(input, "onChange", {target:{value}});
  const key = key => page.fire(input, "onKeyDown", {key,preventDefault(){}});
  const ask = async value => {
    await type(value);
    await React.act(async()=>{t.mock.timers.tick(201);});
  };
  const answer = (i,id) => React.act(async()=>calls[i].resolve({players:[{id,name:id,meta:`Club of ${id}`,imageUrl:`/${id}.webp`}]}));
  await page.fire(input,"onFocus");
  await ask("Al");
  await answer(0,"Alpha");
  assert.equal(page.find(e=>e.type==="small").props.children, "Club of Alpha");
  assert.equal(page.find(e=>e.props.className==="crest").props.url, "/Alpha.webp");
  await key("Escape");
  await key("Enter");
  assert.deepEqual(picked, []);
  await page.fire(input,"onFocus");
  await ask("Be");
  await key("Enter");
  assert.deepEqual(picked, []);
  await ask("Ga");
  assert.equal(calls[1].signal.aborted,true);
  await answer(1,"Beta");
  await key("Enter");
  assert.deepEqual(picked, []);
  await answer(2,"Gamma");
  await page.render({...props,season:"2031"});
  await key("Enter");
  assert.deepEqual(picked, []);
  await ask("De");
  await React.act(async()=>calls.at(-1).reject(new Error("no reply")));
  assert.ok(page.has(node=>node.props.role==="alert"));
  await ask("Ze");
  assert.ok(!page.has(node=>node.props.role==="alert"));
  await answer(calls.length - 1, "Zeta");
  await key("Enter");
  assert.deepEqual(picked, ["Zeta"]);
});
const focus = (visible) => ["onFocus", { currentTarget: { matches: (selector) => selector === ":focus-visible" && visible } }];
// In the order Chrome sends them: a finger that lifts has left before the click.
const TAP = [["onPointerEnter", { pointerType: "touch" }], ["onPointerLeave", { pointerType: "touch" }], ["onMouseEnter", {}], focus(false), ["onClick", {}]];
const CLICK = [["onClick", {}]];

const RADARS = {
  "a comparison": ["components/PlayerComparison.jsx", ["goals", "assists", "xg"], ({ ComparisonRadar }, { useState }) => {
    const [active, onActive] = useState(null);
    const centiles = [{ goals: 80, assists: 60, xg: 70 }, { goals: 40, assists: 90, xg: 50 }];
    return h(ComparisonRadar, { keys: ["goals", "assists", "xg"], samples: [{ name: "A" }, { name: "B" }], centiles, active, onActive });
  }],
  "a replacement": ["components/PlayerReplacements.jsx", ["construction", "creation"], ({ ProfileRadar }) =>
    h(ProfileRadar, { reference: { name: "A", axes: {} }, candidate: { name: "B", axes: {} } })],
};
for (const [name, [file, [first, second], element]] of Object.entries(RADARS))
  test(`the radar of ${name}: one tap opens an axis, the next closes it`, async () => {
    const { send, pass, open } = await radar(file, element);
    send(first, TAP);
    assert.deepEqual(open(), [first], "a first tap");
    // The finger's axis keeps the focus: only the pointer and the click come again.
    send(first, TAP.filter(([name]) => name !== "onFocus" && name !== "onMouseEnter"));
    assert.deepEqual(open(), [], "a second one");
    send(second, TAP);
    assert.deepEqual(open(), [second]);
    send(second, CLICK);
    pass(null, first);
    assert.deepEqual(open(), [first], "a mouse only has to pass over it");
    pass(first, second);
    assert.deepEqual(open(), [second], "then over the next");
    send(first, [focus(true)]);
    assert.deepEqual(open(), [first], "the keyboard only has to reach it");
  });

for (const [name, [file, [first], element]] of Object.entries(RADARS))
  test(`the radar of ${name}: Enter and Space toggle the focused axis once per press`, async () => {
    const { send, open, draw } = await radar(file, element);
    const press = (key, repeat = false) => {
      let prevented = false;
      send(first, [["onKeyDown", { key, repeat, preventDefault() { prevented = true; } }]]);
      return prevented;
    };
    send(first, [focus(true)]);
    assert.deepEqual(open(), [first]);
    assert.equal(press("Enter"), true);
    assert.deepEqual(open(), []);
    assert.equal(press(" "), true);
    assert.deepEqual(open(), [first]);
    assert.equal(press(" ", true), true);
    assert.deepEqual(open(), [first]);
    assert.equal(press("Tab"), false);
    assert.deepEqual(open(), [first]);
    assert.match(draw(), /<svg[^>]*role="group"[^>]*aria-label=/);
  });
