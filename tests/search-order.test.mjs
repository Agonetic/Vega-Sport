// The header's search when the server names the players and clubs: Enter opens the first result, the closest name.
import test from "node:test";
import assert from "node:assert/strict";
import { defaultI18nStub, React } from "./support/render-component.mjs";
import { mount, tree } from "./support/render-tree.mjs";

const h = React.createElement;

/** The first result for « america », with a club and a competition of these names. */
async function first(t, club, competition) {
  let input;
  const options = [];
  const { default: GlobalSearch } = tree({
    react: {
      ...React,
      createElement: (type, props, ...children) => {
        if (type === "input") input = props;
        return h(type, props, ...children);
      },
    },
    "next/link": {
      __esModule: true,
      default: ({ id, href }) => (
        (options[Number(id.split("-").at(-1))] = href),
        null
      ),
    },
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "hooks/useFavourites.js": { __esModule: true, default: () => ({}) },
    "hooks/FootballContext.jsx": {
      FootballContext: React.createContext({
        season: "2026/2027",
        manifest: {
          storage: "aws-relational",
          capabilities: { boundedSearch: true },
        },
        allCompetitions: [{ id: "l_abcdef", name: competition, country: "" }],
        href: (path, { id }) => path + id,
      }),
    },
    "services/resources.js": {
      cachedResource: () => true,
      useResource: (key) =>
        key.startsWith("identity-search:")
          ? {
              value: { clubs: [{ kind: "clubs", id: "t_abcdef", name: club }] },
            }
          : {},
    },
  })("components/GlobalSearch.jsx");
  const page = await mount(t);
  await page.render(h(GlobalSearch));
  await page.act(() => {
    input.onFocus();
    input.onChange({ target: { value: "america" } });
  });
  return options[0];
}

test("a club typed by its exact name comes before a competition that only holds the word", async (t) => {
  assert.equal(await first(t, "América", "Copa América"), "/clubs/t_abcdef");
});

test("a competition typed by its exact name stays before a club that only begins like it", async (t) => {
  assert.equal(
    await first(t, "América Mineiro", "América"),
    "/competitions/l_abcdef",
  );
});
