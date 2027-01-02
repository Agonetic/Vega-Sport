import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultI18nContext,
  defaultI18nStub,
  React,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { openPage } from "./support/drive-component.mjs";

const h = React.createElement;
const render = (type, props) => renderToStaticMarkup(h(type, props));
const stubs = {
  "i18n/I18nProvider.jsx": defaultI18nStub,
  "hooks/FootballContext.jsx": {
    useFootballData: () => ({ href: (path) => path }),
    useFootball: () => ({ href: (path) => path }),
  },
  "hooks/useBoxWidth.js": { __esModule: true, default: (w) => [null, w] },
  "next/link": {
    __esModule: true,
    default: ({ children, href }) => h("a", { href }, children),
  },
};
const load = tree(stubs);
const scout = load("services/club-scout.js");
const { ShotPair, SituationTable, LeaguePlot, XgTrend } = load(
  "components/ClubScoutUI.jsx",
);
const { td } = defaultI18nContext;
const goal = {
  id: "s1",
  teamId: "a",
  x: 95,
  y: 34,
  xg: 0.6,
  situation: "regular_play",
  isGoal: true,
};
const match = (n, shots = [], covered = false) => ({
  id: "m" + n,
  date: new Date(Date.UTC(2026, 2, n)).toISOString().slice(0, 10),
  season: "2025/2026",
  status: "finished",
  home: { id: "a", name: "A", score: 1 },
  away: { id: "b", name: "B", score: 0 },
  shots,
  coverage: { shots: covered },
});
const rowsOf = (matches) => scout.teamRows(matches, "a");
const shotsOf = (...matches) => scout.shotProfile(rowsOf(matches), "a");
const figures = (profile) =>
  Object.fromEntries(
    [
      ...render(ShotPair, { profile })
        .split('data-shotmap="against"')[0]
        .matchAll(/data-figure="(\w+)".*?<b>(.*?)<\/b>/g),
    ].map(([, key, value]) => [key, value]),
  );

test("a missing shot feed is distinct from a measured zero and a partially covered season", () => {
  for (const view of [ShotPair, SituationTable]) {
    const missing = render(view, { profile: shotsOf(match(1)) });
    assert.ok(missing.includes(td("match.shotsUnavailable")));
    assert.doesNotMatch(missing, /data-figure|<table/);
    const partial = render(view, {
      profile: shotsOf(match(1), match(2, [goal], true)),
    });
    assert.ok(
      partial.includes(td("club.partOfMatches", { part: 1, total: 2 })),
    );
  }
  const empty = match(1, [], true);
  empty.home.score = 0;
  assert.equal(figures(shotsOf(empty)).shots, "0");
});

test("attempts from a feed marked unreliable stay out of both season totals", () => {
  const profile = shotsOf(match(1, [goal], false), match(2, [goal], true));
  assert.equal(profile.matches, 1);
  assert.equal(profile.for.open.shots, 1);
  assert.equal(figures(profile).shots, "1");
});

test("shot totals count unlocated goals, while markers and distances use only located attempts", () => {
  const profile = shotsOf(match(1, [{ ...goal, x: null }], true));
  const totals = figures(profile);
  assert.deepEqual(
    [totals.shots, totals.goals, totals.xg, totals.distance],
    ["1", "1", "0,6", "—"],
  );
  assert.doesNotMatch(render(ShotPair, { profile }), /data-mark=|data-arc=/);
  assert.match(
    render(SituationTable, { profile }),
    /<td>1<\/td><td>0,6<\/td><td>1<\/td>/,
  );
});
test("the common 40 m limit discloses a goal outside the drawn area", () => {
  const html = render(ShotPair, {
    profile: shotsOf(match(1, [{ ...goal, x: 64 }], true)),
  });
  assert.match(html, /0\s*\/\s*1[^<]*40\s*m/);
  assert.doesNotMatch(html, /data-mark=/);
});
test("a shot with an unknown result is neither a miss nor a save", () => {
  const profile = shotsOf(
    match(1, [{ ...goal, isGoal: false, situation: null }], true),
  );
  const html = render(ShotPair, { profile });
  assert.match(html, /data-mark="unknown"/);
  assert.doesNotMatch(html, /data-mark="miss"/);
  assert.match(
    render(SituationTable, { profile }),
    /<td>1<\/td><td>0,6<\/td><td>0<\/td>/,
  );
});
test("match-local shot identifiers stay distinct across matches and repeated attempts", async (t) => {
  const page = openPage(t);
  const a = match(1, [goal, { ...goal, x: 92 }], true),
    b = match(2, [goal], true);
  const props = (...matches) =>
    h(ShotPair, { profile: shotsOf(...matches) }).props;
  const pair = await page.mount(ShotPair, props(a, b));
  const own = () => pair.find((e) => e.props.side === "for");
  const map = await page.mount(own().type, own().props);
  const keys = () => map.all((e) => e.props["data-mark"]).map((e) => e.key);
  const original = keys();
  assert.equal(new Set(original).size, 3);
  await pair.render(props(b));
  await map.render(own().props);
  assert.deepEqual(keys(), [original[2]]);
});

test("the style chart draws the four possession axes and both ends of each scale", () => {
  const keys = ["possession", "fieldTilt", "directness", "crosses"];
  const clubs = ["A", "B"].map((name, i) => ({
    name,
    id: name,
    values: Object.fromEntries([...keys, "ppda"].map((k) => [k, 10 + i])),
  }));
  const { StyleSpectrum } = load("components/ClubScoutUI.jsx");
  const html = render(StyleSpectrum, {
    dossier: { self: clubs[0], clubs, stats: {} },
  });
  const axes = [...html.matchAll(/data-axis="(.*?)"/g)].map((m) => m[1]);
  assert.deepEqual(
    keys.filter((key) => !axes.includes(key)),
    [],
  );
  for (const key of keys) {
    for (const end of ["low", "high"]) {
      const label = defaultI18nContext.details[`club.axis.${key}.${end}`];
      assert.ok(label && html.includes(label), `${key} ${end}`);
    }
  }
});

test("an empty cohort draws no bogus axes while a measured zero is a point", () => {
  const a = { id: "a", name: "A", values: { finishing: 0, keeper: null } };
  const plot = () =>
    render(LeaguePlot, {
      dossier: { clubs: [a], self: a, id: "a", stats: {} },
      x: "finishing",
      y: "keeper",
    });
  assert.doesNotMatch(plot(), /NaN|Infinity|<svg/);
  a.values.keeper = 0;
  assert.match(plot(), /<svg/);
  assert.doesNotMatch(plot(), /NaN|Infinity/);
  const measured = render(LeaguePlot, {
    dossier: {
      clubs: [a],
      self: a,
      id: "a",
      stats: { finishing: { median: 0 }, keeper: { median: 0 } },
    },
    x: "finishing",
    y: "keeper",
    invertY: true,
  });
  assert.equal(measured.match(/class="plotGrid"/g).length, 6);
  assert.equal(measured.match(/class="plotMedian"/g).length, 2);
  assert.equal(measured.match(/vector-effect="non-scaling-stroke"/g).length, 8);
  assert.match(measured, /data-self="true"/);
});

const trendRow = (day, xg, season = "2025/2026") => ({
  match: {
    id: String(day),
    season,
    date: (season.startsWith("2025") ? "2026" : "2025") + "-03-0" + day,
  },
  own: { xg },
  opp: { xg: xg * 1.5 },
});
const lead = [1, 2, 3, 4].map((n) => trendRow(n, 2, "2024/2025"));
test("the xG scale includes both rolling means from previous matches", () => {
  const html = render(XgTrend, {
    rows: [trendRow(1, 0.4), trendRow(2, 0.5)],
    previous: lead,
  });
  const heights = [...html.matchAll(/cy="([^"]+)"/g)].map((m) => Number(m[1]));
  assert.deepEqual(
    [...html.matchAll(/data-dot="(\w+)" data-match="(\d+)"/g)].map(
      ([, side, id]) => side + id,
    ),
    ["against1", "for1", "against2", "for2"],
  );
  assert.ok(heights.length >= 6);
  assert.ok(
    heights.every((y) => y >= 0 && y <= 260),
    heights.join(", "),
  );
});
test("a single current match discloses the origin of its moving average after the read", () => {
  const trend = (previous) =>
    render(XgTrend, { rows: [trendRow(1, 0.4)], previous });
  assert.doesNotMatch(trend(undefined), /data-legend-lead/);
  assert.match(trend(lead), /data-legend-lead="previous"/);
  assert.match(trend([]), /data-legend-lead="partial"/);
});

const league = { id: "league", name: "Première division" };
const cup = { id: "cup", name: "Coupe nationale" };
const profile = (id, matches, competition = league) =>
  scout.buildDossier({
    id,
    league: competition,
    competitions: [league, cup],
    season: "2025/2026",
    data: { matches, appearances: [] },
  });

const { clubSquad } = load("services/club-analysis.js");
const { SquadTable, LeagueTable, MatchRows, ExpectedGapTable } = load(
  "components/ClubScoutUI.jsx",
);
const { Squad, Matches, Upcoming } = tree({
  ...stubs,
  "hooks/useLiveScores.js": { __esModule: true, default: () => ({}) },
  "services/club-scout.js": { ...scout, usePreviousSeasonRows: () => [] },
  "services/forecasts.js": {
    ...load("services/forecasts.js"),
    useMatchForecast: () => null,
  },
  "services/team-absences.js": {
    useTeamAbsences: () => ({}),
    absenceView: () => null,
  },
})("components/ClubScoutTabs.jsx");
const player = (id, changes = {}) => ({
  teamId: "a",
  playerId: String(id),
  name: "Player " + id,
  matchId: "m1",
  minutes: 90,
  goals: 2,
  assists: 0,
  xg: 2,
  xa: 0,
  ...changes,
});
const squadOf = (appearances, games = [match(1)]) => ({
  id: "a",
  allRecord: { matches: games.length },
  squad: clubSquad({ appearances }, { id: "a", forms: [], games }),
});

test("all used players and matches remain available, including beyond the old limits", () => {
  const dossier = squadOf(
    Array.from({ length: 31 }, (_, i) =>
      player(String(i + 1).padStart(2, "0")),
    ),
  );
  assert.match(render(SquadTable, { dossier }), /Player 31/);
  const rows = rowsOf(Array.from({ length: 100 }, (_, i) => match(i + 1)));
  const count = (limit) =>
    render(MatchRows, { rows, limit }).match(/<a /g).length;
  assert.equal(count(), 100);
  assert.equal(count(3), 3);
});

test("usage reflects the available extra time for the whole team", () => {
  const dossier = squadOf([player(1, { minutes: 120 }), player(2)]);
  const html = render(SquadTable, { dossier });
  assert.doesNotMatch(html, /133 %/);
  assert.match(html, /100 %/);
  assert.match(html, /75 %/);
  assert.match(
    render(SquadTable, {
      dossier: squadOf([player(1)], [{ ...match(1), extraTime: true }]),
    }),
    /75 %/,
  );
});

test("unknown and partial contributions do not add a zero to known statistics", async (t) => {
  const dossier = squadOf(
    [
      player(1, { assists: null, xa: null }),
      player(2),
      player(3),
      player(3, { matchId: "m2", xa: null, assists: null }),
    ],
    [match(1), match(2)],
  );
  const html = render(SquadTable, { dossier });
  assert.equal(html.match(/<td>2,0<\/td>/g)?.length, 1);
  const view = await openPage(t).mount(Squad, { dossier });
  const chart = view.find((e) => e.props.className === "contrib");
  const bars = renderToStaticMarkup(chart);
  assert.match(bars, /Player 2/);
  assert.doesNotMatch(bars, /Player [13]/);
  await view.render({ dossier: squadOf([]) });
  const indicators = view.find((e) => e.type?.name === "Kpis");
  assert.equal(indicators.props.items[1][1], "—");
});

test("xG difference uses the stated per-match units on paired games", () => {
  const club = {
    id: "a",
    name: "A",
    position: 1,
    record: { matches: 3, points: 9, gf: 6, ga: 1 },
    pairedXgMatches: 2,
    pairedXgDelta: 4,
    pairedXgDeltaPerMatch: 2,
  };
  const html = render(LeagueTable, { dossier: { id: "a", clubs: [club] } });
  assert.match(html, /\+2,0<\/td><\/tr>/);
  assert.ok(html.includes(td("club.partOfMatches", { part: 2, total: 3 })));
  const compared = render(ExpectedGapTable, {
    dossier: {
      id: "a",
      clubs: [
        { ...club, league: { name: "Cup" } },
        { ...club, id: "b", name: "B", league: { name: "League" } },
      ],
    },
  });
  assert.equal((compared.match(/<a /g) || []).length, 1);
  assert.match(compared, /title="A">A<small[^>]*> · Cup/);
  assert.match(compared, /title="B">B<small[^>]*> · League/);
});

test("a missing competition falls back to all without losing a valid returning selection", async (t) => {
  const rows = (ids) =>
    rowsOf(
      ids.map((leagueId, i) => ({
        ...match(i + 1),
        leagueId,
        league: leagueId,
      })),
    );
  const dossier = {
    id: "a",
    season: "2025",
    allRows: rows(["league", "cup"]),
    detailed: false,
  };
  const view = await openPage(t).mount(Matches, { dossier });
  const shown = () =>
    view
      .find((e) => e.type?.name === "MatchRows")
      .props.rows.map((r) => r.match.leagueId);
  const picker = view.find((e) => e.props.action?.props?.competitions)?.props
    .action;
  await React.act(() => picker.props.onChange("cup"));
  assert.deepEqual(shown(), ["cup"]);
  await view.render({
    dossier: {
      ...dossier,
      season: "2024",
      allRows: rows(["league", "league"]),
    },
  });
  assert.deepEqual(shown(), ["league", "league"]);
  await view.render({ dossier });
  assert.deepEqual(shown(), ["cup"]);
});

test("pre-match chances total 100 in either orientation, including the accessible label", async (t) => {
  const page = openPage(t),
    game = {
      ...match(1),
      status: "not_started",
      timeUtc: "2099-01-10T12:00:00Z",
      forecast: { home: 0.946, draw: 0.048, away: 0.006 },
    };
  const props = (id) => ({
    dossier: { id, upcoming: [game], clubs: [game.home, game.away] },
  });
  const view = await page.mount(Upcoming, props("a"));
  const chances = () =>
    renderToStaticMarkup(view.find((e) => e.type?.name === "UpcomingChances"));
  const percents = (s) => [...s.matchAll(/(\d+) %/g)].map((m) => Number(m[1]));
  const check = () => {
    const html = chances();
    const visible = percents(html.split('class="chancesShares"')[1]);
    assert.deepEqual(percents(html.match(/aria-label="([^"]+)"/)[1]), visible);
    assert.equal(
      visible.reduce((sum, n) => sum + n, 0),
      100,
    );
    return visible;
  };
  const home = check();
  await view.render(props("b"));
  assert.deepEqual(check(), home.reverse());
  game.forecast = { home: 1 / 3, draw: 1 / 3, away: 1 / 3 };
  await view.render(props("a"));
  check();
});
