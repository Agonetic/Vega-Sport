// A list of coming matches asks for the live score of the one under way, even when nothing woke the page at the
// opening of its window (half an hour before the kick-off).
import test from "node:test";
import assert from "node:assert/strict";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

const h = React.createElement;
const at = (time) => Date.parse(`2026-12-20T${time}:00Z`);
const team = (id) => ({ id, name: id });

/** The list, with the matches whose live score it asks for at its last drawing. */
function watching(extra = {}) {
  const seen = {};
  const load = tree({
    "next/link": { __esModule: true, default: () => null },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/FootballContext.jsx": {
      useFootball: () => ({}),
      useFootballData: () => ({ client: {}, href: (path) => path }),
    },
    "hooks/useLiveScores.js": {
      __esModule: true,
      default: (ids) => ((seen.asked = [...ids]), {}),
    },
    ...extra,
  });
  return { seen, load };
}

test("a club's next match goes live although the computer slept at its opening", async (t) => {
  for (const [wake, name] of [
    ["19:45", "before the kick-off"],
    ["20:30", "during the match"],
  ])
    await t.test(name, async (t) => {
      t.mock.timers.enable({
        apis: ["Date", "setTimeout", "setInterval"],
        now: at("19:00"),
      });
      const { seen, load } = watching();
      const { Upcoming } = load("components/ClubScoutTabs.jsx");
      const club = {
        id: "t_a",
        clubs: [team("t_a"), team("t_b")],
        upcoming: [
          {
            id: "m_abcdef",
            status: "not_started",
            timeUtc: "2026-12-20T20:00:00Z",
            date: "2026-12-20",
            home: team("t_a"),
            away: team("t_b"),
          },
        ],
      };
      const page = await mount(t);
      await page.render(h(Upcoming, { dossier: club }));
      assert.deepEqual(seen.asked, []);
      t.mock.timers.setTime(at(wake)); // asleep: no timer has run
      await page.render(h(Upcoming, { dossier: club }));
      assert.deepEqual(seen.asked, ["m_abcdef"]);
    });
});

test("a round opened while its match is under way shows it live", async (t) => {
  t.mock.timers.enable({
    apis: ["Date", "setTimeout", "setInterval"],
    now: at("10:00"),
  });
  const rounds = {};
  const { seen, load } = watching({
    "services/resources.js": { useResource: () => ({ loading: false }) },
    "components/MatchLink.jsx": { MatchLink: () => null },
    "components/SelectPill.jsx": {
      __esModule: true,
      default: (props) => ((rounds.choose = props.onChange), null),
    },
  });
  const { default: MatchdaySchedule } = load("components/MatchdaySchedule.jsx");
  const matches = [
    ["m_aaaaaa", "1", "2026-12-06", "finished"],
    ["m_bbbbbb", "2", "2026-12-13", "finished"],
    ["m_cccccc", "3", "2026-12-20", "not_started"],
  ].map(([id, round_name, date, status]) => ({
    id,
    round_name,
    date,
    status,
    time_utc: `${date}T20:00:00Z`,
    home_team: team("t_a"),
    away_team: team("t_b"),
  }));
  const page = await mount(t);
  await page.render(
    h(MatchdaySchedule, { competition: { id: "l_3FJFUl" }, matches }),
  );
  await page.act(() => rounds.choose("regular:1")); // nothing to come in rounds 1 and 2: no timer
  assert.deepEqual(seen.asked, []);
  t.mock.timers.setTime(at("20:30"));
  await page.act(() => rounds.choose("regular:3"));
  assert.deepEqual(seen.asked, ["m_cccccc"]);
});
