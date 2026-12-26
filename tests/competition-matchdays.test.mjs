import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultMatchday,
  matchdayGroups,
  roundLabel,
} from "../dashboard/frontend/src/services/competition-matchdays.js";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

test("a matchday combines played games and upcoming fixtures in kickoff order", () => {
  const matches = [
    {
      id: "late",
      date: "2026-11-02",
      time_utc: "2026-11-02T19:45:00Z",
      status: "not_started",
    },
    {
      id: "a",
      date: "2026-10-30",
      time_utc: "2026-10-30T19:45:00Z",
      status: "finished",
    },
    {
      id: "b",
      date: "2026-11-01",
      time_utc: "2026-11-01T19:45:00Z",
      status: "finished",
    },
    { id: "old", date: "2026-10-25", status: "finished" },
    { id: "unclassified", date: "2026-11-04", status: "not_started" },
  ];
  const groups = matchdayGroups(matches, {
    late: { name: "9" },
    a: { name: "9" },
    b: { name: "9" },
    old: { name: "8" },
  });
  assert.deepEqual(
    groups.map((g) => g.label),
    ["8ᵉ journée", "9ᵉ journée", "Journée non renseignée"],
  );
  assert.deepEqual(
    groups[1].matches.map((m) => m.id),
    ["a", "b", "late"],
  );
  assert.equal(defaultMatchday(groups), groups[1].key);
  assert.equal(
    defaultMatchday(groups, "not_started", Date.parse("2026-11-02")),
    groups[1].key,
  );
  assert.deepEqual(
    groups[2].matches.map((m) => m.id),
    ["unclassified"],
  );
});

test("source stage labels and playoff rounds remain distinct", () => {
  assert.equal(roundLabel("1/8"), "Huitièmes de finale");
  assert.equal(
    roundLabel("League Stage - Round 3"),
    "Phase de ligue · 3ᵉ journée",
  );
  const groups = matchdayGroups(
    [
      { id: "a", date: "2026-05-01" },
      { id: "b", date: "2026-05-02" },
    ],
    { a: { name: "1" }, b: { name: "1", playoff: true } },
  );
  assert.equal(groups.length, 2);
  assert.ok(groups.some((group) => group.label === "Play-offs · 1ʳᵉ journée"));
});

test("missing matchdays stay accessible", () => {
  const matches = [
    { id: "old", date: "2025-01-01" },
    { id: "near", date: "2026-11-02" },
    { id: "next", date: "2026-11-03" },
  ];
  const groups = matchdayGroups(matches, {});
  assert.equal(defaultMatchday(groups), "unknown");
  assert.equal(groups[0].matches.length, 3);
});

// S079-40: the season's list, /api/matchdays and a match's own answer all lack the same name.
test("the matches of an unnamed round come without a button that looks for it", async (t) => {
  const picker = {};
  const { default: MatchdaySchedule } = tree({
    "next/link": { __esModule: true, default: () => null },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ client: { configured: true } }),
    },
    "hooks/useLiveScores.js": { __esModule: true, default: () => ({}) },
    "services/resources.js": { useResource: () => ({ loading: false }) },
    "components/MatchLink.jsx": { MatchLink: () => null },
    "components/SelectPill.jsx": {
      __esModule: true,
      default: (props) => ((picker.choose = props.onChange), null),
    },
  })("components/MatchdaySchedule.jsx");
  // The Icelandic league's season of 2026: three of its 162 matches have no round.
  const matches = [
    ["m_30wyrI", null, "2026-04-17T17:30:00Z"],
    ["m_4cXqCZ", "5", "2026-10-24T14:00:00Z"],
  ].map(([id, round_name, time_utc]) => ({
    id,
    round_name,
    time_utc,
    date: time_utc.slice(0, 10),
    status: "finished",
    home_team: { id: `${id}h`, name: "KA" },
    away_team: { id: `${id}a`, name: "ÍA" },
  }));
  const page = await mount(t);
  await page.render(
    React.createElement(MatchdaySchedule, {
      competition: { id: "l_1TTHxD" },
      season: "2026",
      matches,
    }),
  );
  const drawn = [];
  const { createElement } = document;
  document.createElement = (name) => {
    const element = createElement(name);
    drawn.push(element);
    return element;
  };
  await page.act(() => picker.choose("unknown"));
  const texts = (tag) =>
    drawn.filter((e) => e.tagName === tag).map((e) => e.textContent);
  assert.deepEqual(texts("P"), [
    "La journée de ces rencontres n’est pas précisée. Elles restent accessibles par date.",
  ]);
  assert.deepEqual(texts("BUTTON"), []);
});

test("R22 a league phase round named « 3 » and « League Stage - Round 3 » is one round (FAILURE_MODES § 64)", () => {
  const groups = matchdayGroups(
    [
      { id: "a", date: "2026-10-21" },
      { id: "b", date: "2026-10-22" },
      { id: "c", date: "2026-11-04" },
      { id: "d", date: "2026-09-30" },
    ],
    {
      a: { name: "3" },
      b: { name: "League Stage - Round 3" },
      c: { name: "4" },
      d: { name: "League Stage - Round 2" },
    },
  );
  assert.deepEqual(
    groups.map((g) => [g.key, g.name, g.label, g.matches.map((m) => m.id)]),
    [
      ["regular:2", "2", "Phase de ligue · 2ᵉ journée", ["d"]],
      ["regular:3", "3", "Phase de ligue · 3ᵉ journée", ["a", "b"]],
      ["regular:4", "4", "4ᵉ journée", ["c"]],
    ],
  );
});
