// The calendar on a day of many matches in play: a live message draws one row again, everything else a row shows still
// draws it (docs/FAILURE_MODES_SITE_SPEED.md, RD-6 and RD-7).
import test from "node:test";
import assert from "node:assert/strict";
import { defaultI18nContext, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

const h = React.createElement;
const NOW = "2026-12-26T16:00:00Z";
const byDefault = (value) => ({ __esModule: true, default: value });
const fixture = (id, kickoff, more) => ({
  id,
  status: "not_started",
  time_utc: `2026-12-${kickoff}:00Z`,
  league: { id: "l_3FJFUl" },
  season: "2026/2027",
  home_team: { id: `t_${id}`, name: id },
  away_team: { id: `t_away_${id}`, name: `Away ${id}` },
  ...more,
});
const live = (match, revision, home = 0) => ({
  match,
  revision,
  status: "in_play",
  minute: 50,
  period: "second_half",
  score: { home, away: 0 },
  updatedAt: NOW,
  freshAt: NOW,
});

/** The calendar over `matches`. `change({...})` hands it new live scores, favourites, squads, language or data, and
 * returns the matches whose row was drawn again. */
async function calendar(t, matches) {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout", "setInterval"],
    now: Date.parse(NOW),
  });
  // As on the site, each of them wakes its own readers only.
  const contexts = Object.fromEntries(
    ["i18n", "football", "favourites", "squads", "scores"].map((name) => [name, React.createContext(null)]),
  );
  const read = (name) => () => React.useContext(contexts[name]);
  const links = new Map(),
    asked = {};
  let drawn = [];
  const week = { matches, complete: true };
  const load = tree({
    "next/link": byDefault((props) => {
      if (props.className?.includes("calendar-match-action"))
        links.set(new URL(props.href, "https://site.test").searchParams.get("id"), props);
      return props.children ?? null;
    }),
    "next/navigation": {
      useSearchParams: () => new URLSearchParams("day=2026-12-26"),
    },
    "i18n/I18nProvider.jsx": { useI18n: read("i18n") },
    "hooks/FootballContext.jsx": { useFootball: read("football") },
    "hooks/useFavourites.js": byDefault(read("favourites")),
    "hooks/useFantasySquads.js": byDefault(read("squads")),
    "hooks/useLiveScores.js": byDefault((ids) => ((asked.ids = [...ids]), read("scores")())),
    "hooks/usePreselect.js": { recordPreselectionChange() {} },
    "services/resources.js": {
      useResource: (_, __, enabled) => (enabled ? { value: week } : {}),
    },
    "components/SeasonSelect.jsx": byDefault(() => null),
    "components/CompetitionPicker.jsx": { CompetitionPicker: () => null },
    "components/ResearchUI.jsx": { ResearchLists: () => null },
    "components/UI.jsx": { Media: () => null },
    "components/CalendarCentre.jsx": {
      ...byDefault(({ view }) => ((asked.open = view.fixture.id), null)),
      CalendarBadge: () => null,
      ForecastTrack: () => null,
    },
    "components/FantasyBadge.jsx": {
      FixtureFantasyBadges: ({ badges, liveData }) => (
        drawn.push([badges.home.slice(2), liveData?.score?.home]), null
      ),
    },
  });
  const { default: CalendarPage } = load("components/CalendarPage.jsx");
  const squads = () => ({
    badgesForFixture: (home) => ({ home }),
    playerIds: new Set(),
  });
  let state = {
    i18n: defaultI18nContext,
    football: {
      manifest: { seasons: [{ id: "2026/2027" }] },
      season: "2026/2027",
      focus: "all",
      filters: { league: "all" },
      competitions: [],
      href: (path, params) => `${path}?${new URLSearchParams(params)}`,
    },
    favourites: { clubs: new Set() },
    squads: squads(),
    scores: Object.fromEntries(matches.map(({ id }) => [id, live(id, 1)])),
  };
  const page = await mount(t);
  // One element for the whole visit: the page draws again for what it reads, not because the test does.
  const shown = h(CalendarPage);
  const change = async (next) => {
    drawn = [];
    state = { ...state, ...next };
    await page.render(
      Object.entries(state).reduce((inner, [name, value]) => h(contexts[name].Provider, { value }, inner), shown),
    );
    return drawn;
  };
  await change({});
  return {
    asked,
    change,
    squads,
    state: () => state,
    tick: async (ms) => ((drawn = []), await page.act(() => t.mock.timers.tick(ms)), drawn),
    click: async (id) => {
      drawn = [];
      asked.open = null;
      await page.act(() =>
        links.get(id).onClick({ button: 0, preventDefault() {} }),
      );
      return drawn.map(([match]) => match).sort();
    },
  };
}

const PLAYING = ["m_a", "m_b", "m_c", "m_d"];
const inPlay = () => PLAYING.map((id) => fixture(id, "26T15:00"));

test("a live message draws the row of its match only", async (t) => {
  const { change, state } = await calendar(t, inPlay());
  const { scores } = state();
  assert.deepEqual(
    await change({ scores: { ...scores, m_c: live("m_c", 2, 1) } }),
    [["m_c", 1]],
  );
});

test("the rest of what a row shows still draws it again", async (t) => {
  const { asked, change, click, squads, state, tick } = await calendar(t, inPlay());
  const all = (rows) => assert.deepEqual(rows.map(([id]) => id).sort(), PLAYING);
  all(await tick(30_000));
  all(await change({ i18n: { ...defaultI18nContext, lang: "en", locale: "en-GB" } }));
  all(await change({ football: { ...state().football } }));
  all(await change({ squads: squads() }));
  const starred = await change({ favourites: { clubs: new Set(["t_m_b"]) } });
  assert.deepEqual(starred, [["m_b", 0]]);

  assert.deepEqual([await click("m_a"), asked.open], [["m_a"], "m_a"]);
  assert.deepEqual([await click("m_d"), asked.open], [["m_a", "m_d"], "m_d"]);
  assert.deepEqual([await click("m_d"), asked.open], [["m_d"], null], "a second click closes it");
});

test("were there too many matches in play, those of the day shown and the last to begin come first", async (t) => {
  const { asked } = await calendar(t, [
    fixture("m_a", "25T19:00", { status: "suspended" }),
    fixture("m_b", "26T13:00"),
    fixture("m_c", "26T15:30"),
    fixture("m_d", "26T15:00"),
    fixture("m_e", "26T19:00"),
  ]);
  assert.deepEqual(asked.ids, ["m_c", "m_d", "m_b", "m_a"]);
});
