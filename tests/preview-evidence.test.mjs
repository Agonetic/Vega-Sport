import test from "node:test";
import assert from "node:assert/strict";
import { openPage } from "./support/drive-component.mjs";
import {
  React,
  defaultI18nContext,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import * as forecasts from "../dashboard/frontend/src/services/forecasts.js";
import * as preview from "../dashboard/frontend/src/services/match-preview.js";
import * as insights from "../dashboard/frontend/src/services/match-preview-insights.js";
import { absenceView } from "../dashboard/frontend/src/services/team-absences.js";
import { scoreGrid } from "../dashboard/shared/inplay.js";
import {
  previousMeetings,
  clubSquad,
} from "../dashboard/frontend/src/services/club-analysis.js";
import { readFileSync } from "node:fs";
import {
  readRecord,
  trackTable,
} from "../dashboard/frontend/src/services/forecast-record.js";

const match = {
  id: "m_1",
  leagueId: "l_4WFCIZ",
  home: { id: "h", name: "North" },
  away: { id: "a", name: "South" },
};
const games = Array.from({ length: 5 }, (_, i) => ({
  id: String(i),
  status: "finished",
}));
const team = (id) => ({ id, forms: [], matches: games.length, games });
const season = (teamId, playerId, gradeZ) =>
  games.map(({ id }) => ({
    teamId,
    playerId,
    gradeZ,
    matchId: id,
    name: playerId,
    minutes: 90,
  }));
const clubs = {
  home: team("h"),
  away: team("a"),
  value: {
    fixtures: [],
    data: {
      appearances: [
        ...season("h", "moved", 2),
        ...season("h", "stayed", 1),
        ...season("a", "moved", 2),
      ],
      playerScores: { moved: 90, stayed: 80 },
    },
  },
};
const text = (key, vars) =>
  key.startsWith("match.preview.last6")
    ? defaultI18nContext.td(key, vars)
    : (vars?.said ?? vars?.count ?? key);
const empty = () => null;
const children = ({ children }) => children;
const state = {};
const load = tree({
  "next/link": { default: children, __esModule: true },
  "hooks/useTabParam.js": { useTabParam: () => [state.tab, assert.fail] },
  "hooks/FootballContext.jsx": { useFootballData: () => ({ href: () => "/" }) },
  "i18n/I18nProvider.jsx": {
    useI18n: () => ({ t: text, td: text, lang: "en", locale: "en" }),
  },
  "i18n/tools.js": { useTools: () => ({ ready: true, tl: text }) },
  "components/UI.jsx": {
    Card: children,
    ClubCrest: empty,
    Grade: empty,
    Segments: empty,
    Skeleton: empty,
    PlayerAvatar: empty,
    Missing: empty,
  },
  "components/MatchContext.jsx": {
    useMatchContext: () => state.context,
    seasonStatRows: () => [],
  },
  "components/Absences.jsx": { useUpcomingAbsences: () => state.absences },
  "components/MatchKeyPlayers.jsx": { default: empty },
  "components/MatchOdds.jsx": { default: empty },
  "components/MatchupTactique.jsx": { default: empty },
  "components/OppositionCard.jsx": { default: empty },
  "components/PlanGate.jsx": { default: children },
  "components/HomeCommon.jsx": { clubLabel: (s) => s },
  "components/ToolLink.jsx": { ToolButton: empty },
  "components/StatRows.jsx": { StatRows: empty },
  "services/resources.js": { useResource: () => ({ value: state.track }) },
  "services/match-alerts.js": { loadVerdictFeedback: empty },
  "services/club-analysis.js": {
    previousMeetings,
    clubSquad,
    clubSummary: (_, id) => team(id),
  },
  "services/match-preview.js": { ...preview, useCompetitionTable: () => null },
  "services/match-preview-insights.js": {
    ...insights,
    useMatchPreviewInsights: () => ({ value: state.insights }),
  },
  "services/forecasts.js": {
    ...forecasts,
    useMatchForecast: () => ({ forecast: state.forecast }),
    useMatchWinProbability: () => ({
      inplay: { profile: {} },
      rates: { home: 1, away: 1 },
    }),
  },
});
const Preview = load("components/MatchPreview.jsx").default;
const { StyleAndFaceCard } = load("components/MatchStyleSection.jsx");
const TrackRecord = load("components/TrackRecord.jsx").default;
test.beforeEach(() => {
  Object.assign(state, {
    tab: "overview",
    context: clubs,
    insights: {},
    forecast: { home: 0.5, draw: 0.25, away: 0.25 },
    absences: { home: { state: {} }, away: { state: {} } },
  });
});
async function child(page, screen, test) {
  const element = screen.find(test);
  assert.ok(element);
  return page.mount(element.type, element.props);
}

for (const tab of ["analysis", "bench"]) {
  test(
    "a failed club read leaves a forecast until retry opens " + tab,
    async (t) => {
      state.context = { error: "Unavailable", retry() {} };
      state.tab = tab;
      const page = openPage(t),
        screen = await page.mount(Preview, { match });
      const overview = () =>
        screen.find((el) => el.props.className === "section");
      assert.equal(overview().props.hidden, false);
      assert.ok(
        screen.has((el) => el.props.reading?.forecast === state.forecast),
      );
      assert.ok(
        screen.has((el) => el.props.read?.retry === state.context.retry),
      );
      state.context = clubs;
      await screen.render({ match });
      assert.equal(overview().props.hidden, true);
      assert.ok(screen.has((el) => el.props["data-preview-section"] === tab));
    },
  );
}

test("the form chart and previous meetings show the same visitor day", async (t) => {
  const previous = {
    id: "previous",
    status: "finished",
    date: "2026-08-16",
    timeUtc: "2026-08-16T23:00:00Z",
    home: { ...match.home, score: 1 },
    away: { ...match.away, score: 0 },
  };
  state.context = { value: { ...clubs.value, fixtures: [previous] } };
  state.tab = "history";
  const page = openPage(t);
  const screen = await page.mount(Preview, {
    match: { ...match, date: "2026-08-19" },
  });
  const form = screen.find((el) => el.props.congestion);
  const card = renderToStaticMarkup(
    React.cloneElement(form, {
      clubs: {
        ...clubs,
        home: {
          ...clubs.home,
          forms: [
            { match: previous, side: "home", scoreFor: 1, scoreAgainst: 0 },
          ],
        },
      },
    }),
  );
  assert.match(card, /aria-label="Aug 17, 2026 · South/);
  assert.match(card, />Aug 17, 2026 · South/);
  const history = screen.find((el) => el.props.meetings);
  assert.match(renderToStaticMarkup(history), /<small>Aug 17, 2026<\/small>/);
});

test("late style data chooses profiles until the visitor chooses face to face", async (t) => {
  const screen = await openPage(t).mount(StyleAndFaceCard, { match, clubs });
  const style = {
    axes: ["a", "b", "c", "d"].map((key) => ({
      key,
      homePct: 65,
      awayPct: 35,
    })),
  };
  const tabs = () => screen.find((el) => el.props.action).props.action.props;
  await screen.render({ match, clubs, style });
  assert.equal(tabs().value, "profiles");
  await React.act(() => tabs().onChange("face"));
  await screen.render({ match, clubs });
  await screen.render({ match, clubs, style });
  assert.equal(tabs().value, "face");
});

for (const graded of [true, false]) {
  test(
    "departures apply only to the former club's " +
      (graded ? "form player" : "season leader"),
    async (t) => {
      if (!graded) {
        state.context = {
          value: {
            ...clubs.value,
            data: {
              ...clubs.value.data,
              appearances: clubs.value.data.appearances.map((a) => ({
                ...a,
                gradeZ: null,
              })),
            },
          },
        };
      }
      state.insights = {
        players: {
          "home:moved": { departed: true },
          "away:moved": { departed: false },
        },
      };
      const screen = await openPage(t).mount(Preview, { match });
      const ids = () =>
        screen
          .find((el) => el.props.spotlights)
          .props.spotlights.map((s) => s.player.id);
      assert.deepEqual(ids(), ["stayed", "moved"]);
      state.insights = {};
      await screen.render({ match });
      assert.deepEqual(ids(), ["moved", "moved"]);
    },
  );
}

test("injury and suspension of one player leave room for the second absence", async (t) => {
  const view = absenceView({
    absences: [
      { player: { id: "moved", name: "Moved" }, kind: "injury" },
      { player: { id: "moved", name: "Moved" }, kind: "suspension" },
      { player: { id: "stayed", name: "Stayed" }, kind: "illness" },
    ],
  });
  const stars = insights.topAbsentStars(clubs, { home: { view } });
  assert.equal(view.rows.length, 3);
  state.absences.home = { team: match.home, state: { value: {} }, view };
  const page = openPage(t),
    screen = await page.mount(Preview, { match });
  const card = await child(
    page,
    screen,
    (el) => el.props.absents === state.absences && !el.props.clubs,
  );
  assert.equal(
    card.find((el) => el.props.className === "countPill").props.children,
    "2",
  );
  assert.deepEqual(
    stars.map((s) => s.name),
    ["Moved", "Stayed"],
  );
  assert.equal(stars[0].absence, view.byPlayer.get("moved"));
  const verdictCard = await child(
    page,
    screen,
    (el) => el.props.reading?.forecast === state.forecast,
  );
  assert.ok(
    verdictCard.has(
      (el) => el.props.children === "match.preview.caveatMissingStar_other",
    ),
  );
});

test("the player list names one hidden player without changing the expansion count", () => {
  const KeyPlayers = tree({
    "next/link": { default: children, __esModule: true },
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ href: () => "/" }),
    },
    "i18n/I18nProvider.jsx": { useI18n: () => defaultI18nContext },
    "components/HomeCommon.jsx": { clubLabel: String },
    "components/UI.jsx": {
      Card: children,
      Segments: empty,
      PlayerAvatar: empty,
      Grade: empty,
    },
  })("components/MatchKeyPlayers.jsx").default;
  const render = (length) =>
    renderToStaticMarkup(
      React.createElement(KeyPlayers, {
        match,
        rows: Array.from({ length }, (_, i) => ({
          id: String(i),
          name: "Player " + i,
          teamName: "North",
          side: "home",
          last5: [],
        })),
      }),
    );
  const one = render(7);
  assert.match(one, />1 autre joueur</);
  assert.match(one, /Déplier \(\+1\)/);
  assert.match(render(8), />2 autres joueurs</);
});

async function verdict(t, forecast) {
  const page = openPage(t);
  state.forecast = forecast;
  const screen = await page.mount(Preview, { match });
  return child(page, screen, (el) => el.props.reading?.forecast === forecast);
}

test("the verdict counts each completed fixture once, including a previous meeting", () => {
  const team = (...ids) => ({
    matches: ids.length,
    forms: ids.map((id) => ({ match: { id } })),
  });
  const count = (home, away) =>
    insights.verdictSummary({ forecast: state.forecast }, "North", "South", {
      home,
      away,
    }).sampleMatches;
  assert.equal(count(team("first-leg"), team("first-leg")), 1);
  assert.equal(count(team("h", "first-leg"), team("first-leg", "a")), 3);
  assert.equal(count(team("h"), team("a")), 2);
});

test("the finishing badge shows paired games within the latest six, not six games with xG", async (t) => {
  const form = (n, missing = 0) => ({
    forms: Array.from({ length: n }, (_, i) => ({
      match: {
        id: String(i),
        stats: [{ key: "expected_goals", home: 1 }],
        coverage: { teamStatsReliable: i >= missing },
      },
      side: "home",
      scoreFor: i < missing ? 10 : 2,
    })),
  });
  const page = openPage(t);
  const screen = await page.mount(Preview, { match });
  const card = screen.find((el) => el.props.congestion);
  const props = (home, away) => ({ ...card.props, clubs: { home, away } });
  const rows = await page.mount(card.type, props(form(3), form(8, 2)));
  const badges = () => rows.all((el) => el.props.className === "clinicalBadge");
  assert.equal(badges().length, 2);
  for (const [i, covered, matches] of [
    [0, 3, 3],
    [1, 4, 6],
  ]) {
    const badge = badges()[i];
    assert.ok(
      badge.props.children[0].includes(covered + "/" + matches),
      badge.props.children[0],
    );
    assert.match(badge.props.title, new RegExp(covered + ".*" + matches));
    assert.equal(badge.props.children[0].split(" · ")[1], covered * 2 + " b");
  }
  await rows.render(props(form(6, 3), form(2)));
  assert.equal(badges().length, 0);
});

for (const [home, away, score] of [
  [5.2, 0.3, [5, 0]],
  [0.3, 5.2, [0, 5]],
  [4.9, 0.3, [4, 0]],
]) {
  test(
    "only exact score cells can supply the probability for " + score.join("-"),
    async (t) => {
      const grid = scoreGrid(home, away, 0);
      const card = await verdict(t, {
        ...state.forecast,
        score,
        grid,
        homeGoals: home,
        awayGoals: away,
      });
      const figure = card.find((el) => el.type === "dd");
      const html = renderToStaticMarkup(figure);
      assert.match(html, new RegExp(score.join(" – ")));
      if (score.includes(5)) assert.doesNotMatch(html, /%/);
      else assert.match(html, /13 %/);
    },
  );
}

test("score matrix associates each probability with two teams and grouped axes", async (t) => {
  const page = openPage(t);
  state.forecast.grid = scoreGrid(5.2, 0.3, 0);
  const screen = await page.mount(Preview, { match });
  const distribution = await child(
    page,
    screen,
    (el) => el.props.forecast === state.forecast,
  );
  const grid = await child(
    page,
    distribution,
    (el) => el.props.grid === state.forecast.grid,
  );
  const rows = grid.all((el) => el.props.role === "row");
  assert.equal(rows.length, 7);
  const headers = React.Children.toArray(rows[0].props.children);
  assert.equal(headers[6].props.role, "columnheader");
  assert.equal(headers[6].props["aria-label"], "South 5+");
  for (const [i, row] of rows.slice(1).entries()) {
    const [label, ...cells] = React.Children.toArray(row.props.children);
    assert.equal(label.props.role, "rowheader");
    assert.equal(label.props["aria-label"], "North " + (i === 5 ? "5+" : i));
    assert.equal(cells.length, 6);
    assert.ok(cells.every((el) => el.props.role === "cell"));
  }
});

for (const [home, draw, away, favorite] of [
  [0.645, 0.197, 0.158, 64],
  [0.565, 0.223, 0.212, 57],
  [0.158, 0.197, 0.645, 64],
  [1 / 3, 1 / 3, 1 / 3, 34],
]) {
  test(
    "historical comparison selects the displayed " +
      favorite +
      "% group for " +
      home,
    async (t) => {
      state.track = Array.from({ length: 101 }, (_, i) => [100 + i, i]);
      const card = await verdict(t, { home, draw, away });
      const shares = card
        .all((el) => el.type === "li")
        .map((el) => el.props.children[0].props.children);
      assert.ok(shares.includes(favorite + " %"));
      const record = card.find((el) => el.props.match === match);
      const html = renderToStaticMarkup(
        React.createElement(TrackRecord, record.props),
      );
      assert.match(html, new RegExp("<dt>" + favorite + "%</dt>"));
      assert.match(html, new RegExp("<small>" + (100 + favorite) + "</small>"));
    },
  );
}

test("the record respects the extreme label, minimum sample and supported leagues", () => {
  const forecast = { home: 0.998, draw: 0.001, away: 0.001 };
  const show = (fixture = match) =>
    renderToStaticMarkup(
      React.createElement(TrackRecord, { match: fixture, forecast }),
    );
  state.track = null;
  assert.equal(show(), "");
  state.track = [];
  state.track[100] = [99, 98];
  assert.equal(show(), "");
  state.track[100] = [100, 98];
  assert.match(show(), /<dt>&gt; 99%<\/dt>/);
  Object.assign(forecast, { home: 0.995, draw: 0.005, away: 0 });
  assert.match(show(), /<dt>&gt; 99%<\/dt>/);
  assert.equal(show({ ...match, leagueId: "l_unsupported" }), "");
});

test("the historical table counts the same five-point neighborhood as the preview", () => {
  const table = trackTable([{ chances: [0.645, 0.197, 0.158], result: 0 }]);
  assert.deepEqual(table[59], [1, 1]);
  assert.deepEqual(table[70], [0, 0]);
  assert.deepEqual(table[15], [2, 0]);
  const read = (name) =>
    JSON.parse(
      readFileSync(
        new URL(
          "../dashboard/frontend/public/data/forecast-" + name + ".json",
          import.meta.url,
        ),
      ),
    );
  assert.deepEqual(read("track"), trackTable(readRecord(read("record"))));
});
