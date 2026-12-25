// A nation's page: what it shows while the code of its « Analyse » tab arrives.
import test from "node:test";
import assert from "node:assert/strict";
import {
  defaultI18nStub,
  React,
  renderToStaticMarkup,
} from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";

const h = React.createElement;

test("a nation's tabs are all in its grey page, which never comes back under its head", () => {
  let nation = { loading: true };
  const stubs = {
    "next/link": {
      __esModule: true,
      default: ({ children }) => h("a", null, children),
    },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/FootballContext.jsx": {
      useFootballData: () => ({ season: "2026/2027", href: (path) => path }),
    },
    "hooks/ResearchContext.jsx": { useResearch: () => ({}) },
    "hooks/useTabParam.js": { useTabParam: () => ["analysis", () => {}] },
  };
  const { NationProfile } = tree({
    ...stubs,
    "services/nations.js": {
      ...tree(stubs)("services/nations.js"),
      useNation: () => nation,
    },
    "components/TeamHero.jsx": { __esModule: true, default: () => h("header") },
    "components/TopBarDetailActions.jsx": {
      __esModule: true,
      default: () => null,
    },
  })("components/NationPages.jsx");
  const page = () => renderToStaticMarkup(h(NationProfile, { id: "FRA" }));
  const count = (html, what) => html.split(what).length - 1;

  const grey = page();
  nation = {
    value: {
      id: "FRA",
      name: "France",
      season: "2026/2027",
      matches: [],
      record: { played: 0 },
      elo: [],
      tournaments: [],
    },
  };
  const opened = page();
  const [, track] = grey.match(/team-skeleton-track">(.*?)<\/div>/);
  assert.deepEqual(
    {
      tabs: count(opened, 'role="tab"'),
      greyTabs: count(track, "skeleton-pill"),
      greyPagesUnderTheHead: count(opened, "data-nation-skeleton"),
    },
    { tabs: 5, greyTabs: 5, greyPagesUnderTheHead: 0 },
  );
  assert.match(opened, /<header>.*role="status"/s);
});
