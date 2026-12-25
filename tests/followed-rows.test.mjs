// docs/COMPTES_SITE.md, section 12, F14: a long list of followed players, shown whole, reads the rows on screen. Every
// row at once made three reads each: the browser's queue holds 256, so past some 90 players the rest never filled.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import {
  compile,
  React,
  renderToStaticMarkup,
  root,
  src,
} from "./support/render-component.mjs";

const h = React.createElement;
const followed = await src("services/followed.js");
const ID = "p_aaaaa1";
const GRADES = `followed:/api/read/player?season=2026%2F2027&player=${ID}&leagues=all&limit=12`;
const SCORE = `followed:/api/rankings/level/player?season=2026%2F2027&player=${ID}`;
const ABSENCES = `followed:/api/players/${ID}/injuries?`;
const answer = {
  data: {
    teams: [{ id: "t_1", name: "Club" }],
    fixtures: [
      { id: "m_1", home_team: { id: "t_1", name: "Club" }, away_team: { id: "t_2", name: "Other" } },
    ],
    appearances: [
      { playerId: ID, matchId: "m_1", teamId: "t_1", minutes: 90, date: "2026-12-20", grade: 71 },
    ],
  },
};

const asked = new Set();
let answers = {};
const { useNear, usePlayerNotes } = await compile("hooks/useFollowed.js", {
  "./FootballContext.jsx": {
    useFootballData: () => ({ manifest: { defaultSeason: "2026/2027" } }),
  },
  "../services/account-onboarding.js": {},
  "../services/followed.js": followed,
  "../services/global-search-client.js": {},
  // As the real one, a read not asked for is waiting (resources.js).
  "../services/resources.js": {
    json: () => assert.fail("no request in this test"),
    useResource: (key, _loader, enabled) => {
      if (enabled) asked.add(key);
      return (enabled && answers[key]) || { loading: true };
    },
  },
});
const draw = (component) => {
  asked.clear();
  renderToStaticMarkup(h(component));
  return [...asked];
};

test("F14 a row far from the screen reads nothing", () => {
  answers = {};
  const reads = draw(() => {
    const notes = usePlayerNotes(ID, false);
    assert.equal(notes.settled, false);
    assert.deepEqual(notes.grades, []);
    return null;
  });
  assert.deepEqual(reads, []);
});

test("F14 a row on screen reads its grades first, then its score and absence, even when the grades are refused", () => {
  const Row = () => (usePlayerNotes(ID, true), null);
  answers = {};
  assert.deepEqual(draw(Row), [GRADES]);
  answers = { [GRADES]: { value: answer } };
  assert.deepEqual(draw(Row), [GRADES, SCORE, ABSENCES]);
  answers = { [GRADES]: { error: "HTTP 503" } };
  assert.deepEqual(draw(Row), [GRADES, SCORE, ABSENCES]);
});

test("F14 a row that leaves the screen asks for nothing more and keeps what it read", () => {
  answers = {
    [GRADES]: { value: answer },
    [SCORE]: { value: { player: { score: 68.4 } } },
    [ABSENCES]: { value: null },
  };
  let notes;
  draw(() => {
    const [near, setNear] = React.useState(true);
    if (!near) asked.clear();
    notes = usePlayerNotes(ID, near);
    if (near && notes.score != null) setNear(false);
    return null;
  });
  assert.deepEqual([...asked], []);
  assert.equal(notes.grades[0].grade, 71);
  assert.equal(notes.score, 68.4);
  assert.equal(notes.team.name, "Club");
});

/** Hooks on a real root that draws nothing: only the document APIs React asks for an empty output. */
async function onRoot(t, component) {
  const quiet = { addEventListener() {}, removeEventListener() {} };
  const document = { ...quiet, nodeType: 9, activeElement: null };
  const element = (name) => ({ ...quiet, nodeType: 1, nodeName: name, tagName: name, ownerDocument: document, namespaceURI: "http://www.w3.org/1999/xhtml", style: {}, textContent: "", setAttribute() {}, removeAttribute() {}, getRootNode: () => document });
  document.createElement = element;
  document.documentElement = element("HTML");
  document.body = element("BODY");
  const names = ["window", "document", "IntersectionObserver", "IS_REACT_ACT_ENVIRONMENT"];
  const before = names.map((name) => [name, globalThis[name]]);
  globalThis.window = { ...quiet, document, HTMLIFrameElement: class {}, HTMLElement: class {} };
  document.defaultView = globalThis.window;
  Object.assign(globalThis, { document, IS_REACT_ACT_ENVIRONMENT: true });
  const watches = [];
  globalThis.IntersectionObserver = class {
    constructor(tell) {
      this.see = (...states) => React.act(() => tell(states.map((isIntersecting) => ({ isIntersecting }))));
      watches.push(this);
    }
    observe(node) {
      this.node = node;
    }
    disconnect() {
      this.node = null;
    }
  };
  const { createRoot } = createRequire(path.join(root, "dashboard/package.json"))("react-dom/client");
  const renderer = createRoot(element("DIV"));
  await React.act(() => renderer.render(h(component)));
  t.after(async () => {
    await React.act(() => renderer.unmount());
    assert.ok(watches.every((watch) => !watch.node), "nothing is watched once the list has gone");
    for (const [name, value] of before) globalThis[name] = value;
  });
  return watches;
}

test("F14 near follows the row in and out of the screen: a row scrolled past gives its place up", async (t) => {
  let near;
  const Row = () => {
    const [ref, now] = useNear();
    near = now;
    React.useEffect(() => ref({}), [ref]);
    return null;
  };
  const [watch] = await onRoot(t, Row);
  assert.equal(near, false);
  await watch.see(true);
  assert.equal(near, true);
  await watch.see(false);
  assert.equal(near, false);
  // In and out between two frames: the last word counts.
  await watch.see(true, false);
  assert.equal(near, false);
});

test("F14 the first six rows wait for no look: the best grade of the top needs them", async (t) => {
  // The component relies on the site's JSX runtime; the tests compile to React.createElement.
  globalThis.React = React;
  t.after(() => delete globalThis.React);
  const rows = [];
  const Nothing = () => null;
  const players = Array.from({ length: 100 }, (_, i) => ({ kind: "players", id: `p_${i}`, name: `Player ${i}` }));
  const { default: AccountFollowTab } = await compile("components/account/AccountFollowTab.jsx", {
    // « Afficher les N autres » already pressed.
    react: { ...React, useState: (first) => React.useState(first === false ? true : first) },
    "next/link": { __esModule: true, default: ({ children }) => h("a", null, children) },
    "lucide-react": { Check: Nothing, Plus: Nothing, Search: Nothing, Star: Nothing },
    "../../i18n/engine.js": await src("i18n/engine.js"),
    "../../i18n/I18nProvider.jsx": { useI18n: () => ({ t: (key) => key, formatDate: String, lang: "fr" }) },
    "../../hooks/ResearchContext.jsx": {
      useResearch: () => ({ data: { lists: [{ id: "main", entries: players }] }, update() {} }),
    },
    "../../hooks/useFollowed.js": {
      useClubSeason: () => assert.fail("no club here"),
      useNear: (always) => [Nothing, Boolean(always)],
      usePlayerNotes: (id, near) => {
        rows.push([id, near]);
        return { grades: [], score: null, team: null, absence: null, settled: near };
      },
      useSuggestions: () => [],
      useUpcoming: () => ({ matches: [], settled: true }),
    },
    "../../services/followed.js": followed,
    "../../services/format.js": await src("services/format.js"),
    "../HomeCommon.jsx": { clubLabel: String },
    "../UI.jsx": { Media: Nothing, Modal: Nothing },
  });
  const html = renderToStaticMarkup(
    h(AccountFollowTab, { page: { f: { href: (to) => to }, competitions: [] }, editCompetitions: null }),
  );
  assert.equal(rows.length, 100);
  assert.deepEqual(rows.filter(([, near]) => near).map(([id]) => id), players.slice(0, 6).map(({ id }) => id));
  assert.match(html, /Player 99/, "every name is there without a read");
});
