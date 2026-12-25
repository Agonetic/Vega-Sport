// An axis of a radar read with a finger, a mouse or the keyboard. On a phone the first tap opened the axis then closed it
// at once: a browser sends the hover and the focus of a tap before its click, and the click toggles.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const nothing = new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : () => null) });
const services = {
  "../services/scouting.js": await src("services/scouting.js"),
  "../services/player-replacements.js": await src("services/player-replacements.js"),
};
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
  const module = await compile(file, new Proxy({ react, ...services }, {
    has: (own, name) => name in own || !name.startsWith("../i18n/"),
    get: (own, name) => own[name] ?? nothing,
  }));
  const Page = () => element(module, react);
  const draw = () => ((slot = 0), renderToStaticMarkup(h(Page)));
  draw();
  return {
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
