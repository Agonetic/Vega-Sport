// The address of a match that cannot exist: its page is drawn, to say so, without the season's download.
import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

const h = React.createElement;
const season = "2026/2027";
const manifest = {
  storage: "aws-relational",
  publicationVersion: "g1",
  defaultSeason: season,
  capabilities: { fixturePaginationOrder: true },
  competitions: [],
  seasons: [{ id: season, chunks: [{ leagueId: "l_3FJFUl" }] }],
};

/** What /matchs/ reads beside the manifest at this address, and whether its page is drawn. */
async function visit(t, search) {
  const seen = { reads: [], drawn: false };
  const query = new URLSearchParams(search);
  t.mock.method(globalThis, "fetch", async (url) => {
    const path = String(url);
    if (path.includes("/api/dashboard/manifest"))
      return Response.json(manifest);
    seen.reads.push(path);
    return new Promise(() => {});
  });
  const { FootballProvider, useFootball } = tree({
    "next/navigation": {
      usePathname: () => "/matchs/",
      useSearchParams: () => query,
    },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "components/LoadingPage.jsx": { __esModule: true, default: () => null },
  })("hooks/FootballContext.jsx");
  function Page() {
    useFootball();
    seen.drawn = true;
    return null;
  }
  const page = await mount(t);
  await page.render(h(FootballProvider, null, h(Page)));
  for (let i = 0; i < 5; i++) await page.act(() => setImmediate());
  return seen;
}

for (const [search, name] of [
  ["id=m_abc", "a match's address cut short"],
  ["id=abcdef", "an address with another kind of id"],
  ["id=m_abcdef", "a match's address"],
  ["", "the calendar"],
])
  test(`${name} downloads no season`, async (t) => {
    assert.deepEqual(await visit(t, search), { reads: [], drawn: true });
  });
