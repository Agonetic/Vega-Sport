// What /compte shows of the clubs and players a person follows (docs/COMPTES_SITE.md, section 12, F1 to F9) and the
// club chosen on the sign-up screen (section 13, V4). Written before dashboard/frontend/src/services/followed.js.
import test from "node:test";
import assert from "node:assert/strict";
import {
  absenceNow,
  clubFigures,
  follow,
  followed,
  highlights,
  outlookOf,
  recentGrades,
  restore,
  unfollow,
  upcomingMatches,
} from "../dashboard/frontend/src/services/followed.js";
import { compile, React } from "./support/render-component.mjs";
import { openPage, says } from "./support/drive-component.mjs";

const club = (id, name = id) => ({ kind: "clubs", id, name, imageUrl: "" });
const player = (id, name = id) => ({
  kind: "players",
  id,
  name,
  imageUrl: "",
  season: "2026/2027",
});
const research = (...lists) => ({
  activeList: "main",
  lists: lists.map((entries, i) => ({
    id: i ? `l${i}` : "main",
    name: "x",
    entries,
  })),
});
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("F1: a club kept in two lists is one club, and leaves both", () => {
  const data = research(
    [club("t_a"), player("p_a"), club("t_b")],
    [club("t_a"), { kind: "nations", id: "t_n", name: "N" }],
  );
  const all = followed(data);
  assert.deepEqual(
    all.clubs.map((e) => e.id),
    ["t_a", "t_b"],
  );
  assert.deepEqual(
    all.players.map((e) => e.id),
    ["p_a"],
  );
  assert.deepEqual(
    all.nations.map((e) => e.id),
    ["t_n"],
  );
  const after = unfollow(data, "clubs", "t_a");
  assert.deepEqual(
    followed(after).clubs.map((e) => e.id),
    ["t_b"],
  );
  assert.equal(after.lists.length, 2, "an emptied list is kept");
  assert.equal(
    data.lists[1].entries.length,
    2,
    "the former lists are what « Annuler » puts back",
  );
  // The same id in another kind is another favourite.
  assert.equal(followed(unfollow(data, "players", "t_a")).clubs.length, 2);
});

test("F1: « Annuler » puts one favourite back at its place in each list that held it", () => {
  const data = research(
    [club("t_a"), player("p_a"), club("t_b")],
    [club("t_c"), club("t_b")],
  );
  const now = follow(unfollow(data, "clubs", "t_b"), player("p_new"));
  assert.deepEqual(
    restore(now, data.lists, "clubs", "t_b").lists.map(({ entries }) =>
      entries.map((e) => e.id),
    ),
    [
      ["t_a", "p_a", "t_b", "p_new"],
      ["t_c", "t_b"],
    ],
  );
  // Starred again since, or never there: nothing moves.
  const again = follow(unfollow(data, "clubs", "t_a"), club("t_a"));
  assert.deepEqual(restore(again, data.lists, "clubs", "t_a"), again);
  assert.deepEqual(restore(now, data.lists, "players", "t_b"), now);
});

test("F1: on « Suivi », « Annuler » keeps what was starred since the removal", async (t) => {
  let data, update;
  const Nothing = () => null;
  const { default: Tab } = await compile(
    "components/account/AccountFollowTab.jsx",
    {
      "next/link": { __esModule: true, default: Nothing },
      "lucide-react": new Proxy({}, { get: () => Nothing }),
      "../../i18n/engine.js": { formatOrdinal: String, pluralKey: String },
      "../../i18n/I18nProvider.jsx": {
        useI18n: () => ({ t: (key) => key, formatDate: String }),
      },
      "../../hooks/ResearchContext.jsx": {
        useResearch: () => {
          [data, update] = React.useState(
            research([club("t_a"), club("t_b")]),
          );
          return { data, update };
        },
      },
      "../../hooks/useFollowed.js": {
        useUpcoming: () => ({ matches: [], settled: true }),
      },
      "../../services/followed.js": {
        follow,
        followed,
        highlights,
        restore,
        unfollow,
      },
      "../../services/format.js": { fmt: String, percent: String },
      "../HomeCommon.jsx": { clubLabel: String },
      "../UI.jsx": { Media: Nothing, Modal: Nothing },
    },
  );
  const tab = await openPage(t).mount(Tab, {
    page: { f: { season: "2026/2027", href: String }, competitions: [] },
  });
  await tab.fire((element) => element.props.entry?.id === "t_a", "onDrop");
  await React.act(() => update((now) => follow(now, player("p_new"))));
  await tab.fire(
    (element) => element.type === "button" && says("account.cancel")(element),
  );
  assert.deepEqual(
    data.lists[0].entries.map((e) => e.id),
    ["t_a", "t_b", "p_new"],
  );
  assert.equal(
    tab.has((element) => element.props.className === "follow-undo"),
    false,
  );
});

test("F1: damaged or missing lists follow nothing", () => {
  for (const data of [
    null,
    {},
    { lists: null },
    {
      lists: [null, { entries: null }, { entries: [null, { kind: "clubs" }] }],
    },
  ])
    assert.deepEqual(followed(data), { clubs: [], players: [], nations: [] });
});

test("V4: the chosen club is added once, to the current list", () => {
  const data = research([club("t_a")], []);
  const one = follow(data, { ...club("t_b", "B"), subtitle: "x" });
  assert.deepEqual(
    followed(one).clubs.map((e) => e.id),
    ["t_a", "t_b"],
  );
  assert.equal(
    follow(one, club("t_b")),
    one,
    "already followed: nothing changes",
  );
  assert.equal(
    follow(research([], [club("t_c")]), club("t_c")).lists[0].entries.length,
    0,
    "followed in another list",
  );
  assert.equal(follow(one, null), one);
  assert.equal(follow(one, { kind: "clubs", id: "" }), one);
});

const fixture = (id, home, away, time, forecast) => ({
  time,
  fixture: {
    id,
    home_team: { id: home, name: home, image_url: "h" },
    away_team: { id: away, name: away, image_url: null },
    league: { id: "l_1", name: "L" },
    ...(forecast && { forecast }),
  },
});
const ODDS = { home: 0.5, draw: 0.3, away: 0.2 };

test("F2: a match between two followed clubs is one match, both marked", () => {
  const list = upcomingMatches(
    {
      upcoming: [
        fixture("m_2", "t_a", "t_b", 200, ODDS),
        fixture("m_1", "t_x", "t_a", 100, ODDS),
        fixture("m_2", "t_a", "t_b", 200, ODDS),
      ],
    },
    new Set(["t_a", "t_b"]),
  );
  assert.deepEqual(
    list.map((m) => [m.id, m.home.own, m.away.own]),
    [
      ["m_1", false, true],
      ["m_2", true, true],
    ],
  );
  assert.equal(list[0].home.imageUrl, "h");
  assert.equal(list[0].league, "l_1");
});

test("F2: a followed player's club alone does not make a match « yours »", () => {
  const list = upcomingMatches(
    { upcoming: [fixture("m_1", "t_p", "t_x", 100, ODDS)] },
    new Set(["t_a"]),
  );
  assert.deepEqual(list, []);
});

test("F5: no forecast, or a broken one, is no chance at all, never 0 %", () => {
  const of = (forecast) =>
    upcomingMatches(
      { upcoming: [fixture("m", "t_a", "t_x", 1, forecast)] },
      new Set(["t_a"]),
    )[0].chances;
  assert.deepEqual(of(ODDS), ODDS);
  for (const bad of [
    undefined,
    { home: 0.5, draw: 0.3 },
    { home: 0.9, draw: 0.3, away: 0.2 },
    { home: -0.1, draw: 0.6, away: 0.5 },
  ])
    assert.equal(of(bad), null);
  assert.deepEqual(upcomingMatches(null, new Set(["t_a"])), []);
});

// The API's own rows (/api/fixtures/season).
const match = (id, home, away, gf, ga, forecast) => ({
  id,
  date: `2026-09-${String(id).padStart(2, "0")}`,
  time_utc: null,
  status: gf == null ? "not_started" : "finished",
  home_team: { id: home, name: home },
  away_team: { id: away, name: away },
  score_home: gf ?? null,
  score_away: ga ?? null,
  ...(forecast && { forecast }),
});
const team = (id, points, played, places, projectedPoints = 60) => ({
  id,
  name: id,
  imageUrl: "",
  points,
  played,
  places,
  projectedPoints,
});
const season = [
  match(1, "t_a", "t_b", 2, 0),
  match(2, "t_c", "t_a", 1, 1),
  match(3, "t_b", "t_c", 0, 1),
  match(4, "t_a", "t_c", null, null, ODDS),
];
const projection = {
  teams: [
    team("t_a", 4, 2, [0.7, 0.2, 0.1]),
    team("t_b", 0, 2, [0.1, 0.2, 0.7]),
    team("t_c", 4, 2, [0.2, 0.6, 0.2]),
  ],
};

// The official table (/api/standings).
const table = [
  { id: "t_a", position: 1, points: 4 },
  { id: "t_c", position: 2, points: 4 },
  { id: "t_b", position: 3, points: 0 },
];

test("a club's row: its place, its form and where the season can end", () => {
  const row = clubFigures("t_a", { matches: season, table, projection });
  assert.equal(row.rank, 1);
  assert.equal(row.points, 4);
  assert.deepEqual(
    row.form.map((m) => m.result),
    ["W", "D"],
  );
  assert.deepEqual(
    row.form.map((m) => m.score),
    ["2–0", "1–1"],
  );
  near(row.title, 0.7);
  assert.equal(row.top4, null, "a league of three has no top four");
  assert.equal(row.projected, 60);
  assert.deepEqual(row.places, [0.7, 0.2, 0.1]);
  assert.equal(row.next[0].opponent.id, "t_c");
  assert.deepEqual(row.next[0].shares, [0.5, 0.3, 0.2]);
});

test("F3: a club without a projected league has no figure, not zeros", () => {
  assert.equal(
    clubFigures("t_z", { matches: season, table, projection }),
    null,
  );
  assert.equal(
    clubFigures("t_a", { matches: null, table: null, projection: null }),
    null,
  );
  const bare = clubFigures("t_a", { matches: season, table, projection: null });
  assert.equal(bare.points, 4);
  assert.equal(bare.title, null);
  assert.equal(bare.places, null);
  assert.equal(bare.projected, null);
});

test("the figure that says most about a club's season", () => {
  const of = (places) => outlookOf({ places });
  assert.deepEqual(of([0.97, 0.03, 0, 0, 0, 0, 0, 0]), {
    kind: "title",
    chance: 0.97,
  });
  const middle = [0.01, 0.2, 0.3, 0.25, 0.14, 0.05, 0.03, 0.02];
  assert.equal(of(middle).kind, "top4");
  near(of(middle).chance, 0.76);
  const low = [0, 0, 0, 0.1, 0.2, 0.2, 0.2, 0.3];
  assert.equal(of(low).kind, "bottom3");
  near(of(low).chance, 0.7);
  assert.equal(of(null), null);
  assert.equal(outlookOf(null), null);
});

const app = (matchId, date, minutes, grade, more = {}) => ({
  playerId: "p_a",
  matchId,
  teamId: "t_a",
  date,
  minutes,
  grade,
  ...more,
});

test("F6: the last six matches played, oldest first, a short one without a grade", () => {
  const list = recentGrades(
    {
      appearances: [
        app("m_8", "2026-12-20", 90, 72),
        app("m_7", "2026-12-15", 12, 80),
        app("m_6", "2026-12-10", 0, null),
        app("m_5", "2026-12-05", 60, 41),
        app("m_4", "2026-12-01", 90, 55),
        app("m_3", "2026-11-28", 90, 60),
        app("m_2", "2026-11-20", 90, 61),
        app("m_1", "2026-11-10", 90, 62),
        { ...app("m_9", "2026-12-21", 90, 99), playerId: "p_other" },
      ],
      fixtures: [
        {
          id: "m_8",
          home_team: { id: "t_x", name: "X" },
          away_team: { id: "t_a", name: "A" },
        },
      ],
    },
    "p_a",
  );
  assert.deepEqual(
    list.map((m) => [m.id, m.grade]),
    [
      ["m_2", 61],
      ["m_3", 60],
      ["m_4", 55],
      ["m_5", 41],
      ["m_7", null],
      ["m_8", 72],
    ],
  );
  assert.equal(list.at(-1).opponent, "X");
  assert.equal(list[0].opponent, "");
  assert.deepEqual(recentGrades(null, "p_a"), []);
});

test("F8: the three figures of the top say only what is known", () => {
  const matches = upcomingMatches(
    {
      upcoming: [
        fixture("m_1", "t_a", "t_x", 100, ODDS),
        fixture("m_2", "t_a", "t_b", 200, ODDS),
      ],
    },
    new Set(["t_a", "t_b"]),
  );
  const clubs = [
    { id: "t_a", name: "A", figures: { title: 0.3 } },
    { id: "t_b", name: "B", figures: { title: 0.6 } },
    { id: "t_c", name: "C", figures: null },
  ];
  const players = [
    {
      id: "p_a",
      name: "P",
      grades: [
        { grade: 60, opponent: "X", date: "2026-12-01" },
        { grade: null, opponent: "Y" },
      ],
    },
    { id: "p_b", name: "Q", grades: [] },
  ];
  const h = highlights({ matches, clubs, players });
  assert.equal(
    h.match.id,
    "m_2",
    "two of your clubs come before an earlier match",
  );
  assert.equal(h.title.id, "t_b");
  assert.deepEqual([h.grade.player.id, h.grade.match.opponent], ["p_a", "X"]);
  assert.equal(
    highlights({ matches: matches.slice(0, 1), clubs: [], players: [] }).match
      .id,
    "m_1",
  );
  assert.deepEqual(
    highlights({
      matches: [],
      clubs: [{ id: "t_c", figures: null }],
      players: [],
    }),
    { match: null, title: null, grade: null },
  );
  assert.equal(
    highlights({
      matches: [],
      clubs: [{ id: "t_a", figures: { title: 0.004 } }],
      players: [],
    }).title,
    null,
    "nobody is told of a title at 0 %",
  );
});

test("F7: only an absence that covers today, and an open one ends with his next match", () => {
  const injury = (start, end, kind = "injury") => ({ kind, start, end });
  const now = (list, played = []) =>
    absenceNow(
      list,
      played.map((date) => ({ date })),
      "2026-12-23",
    );
  assert.equal(now([injury("2026-11-22", "2027-06-30")]).end, "2027-06-30");
  assert.equal(now([injury("2026-11-22", "2026-12-20")]), null);
  assert.equal(now([injury("2026-12-24", "2027-01-20")]), null, "not started");
  // A source that never closed an injury: the player has played since.
  assert.equal(
    now([injury("2026-11-20", null)], ["2026-11-20", "2026-12-18"]),
    null,
  );
  assert.equal(
    now([injury("2026-12-19", null)], ["2026-12-18"]).start,
    "2026-12-19",
  );
  assert.equal(
    now([injury("2026-12-20", null)], ["2026-12-20"]).start,
    "2026-12-20",
    "hurt during that match",
  );
  for (const kind of [null, "rest"])
    assert.equal(now([injury("2026-12-20", "2027-01-01", kind)]), null);
  assert.equal(
    now([injury("2026-12-20", "2027-01-01", "suspension")]).kind,
    "suspension",
  );
  assert.equal(now(null), null);
});

test("F13: the points are the official ones, whatever the results add up to", () => {
  const deducted = table.map((row) =>
    row.id === "t_a" ? { ...row, position: 2, points: 3 } : row,
  );
  const row = clubFigures("t_a", {
    matches: season,
    table: deducted,
    projection,
  });
  assert.deepEqual([row.rank, row.points], [2, 3]);
  const without = clubFigures("t_a", {
    matches: season,
    table: null,
    projection,
  });
  assert.deepEqual(
    [without.rank, without.points, without.form.length],
    [null, null, 2],
  );
});

test("F3: a projection whose chances do not make one season draws nothing", () => {
  const of = (places) =>
    clubFigures("t_a", {
      matches: season,
      table,
      projection: { teams: [team("t_a", 4, 2, places)] },
    }).places;
  assert.deepEqual(of([0.7, 0.2, 0.1]), [0.7, 0.2, 0.1]);
  for (const bad of [[0.7, 0.2], [0.7, 0.7, 0.1], [1.2, -0.2, 0], null])
    assert.equal(of(bad), null);
});
