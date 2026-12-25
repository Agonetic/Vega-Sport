// The header's search finds the pages of the menus by their names, the paid tools among them.
import test from "node:test";
import assert from "node:assert/strict";
import { compile, defaultI18nContext, src } from "./support/render-component.mjs";

const { matchPages } = await compile("components/SiteNavigation.jsx", {
  "./UI.jsx": { Media: () => null },
  "next/link": () => null,
  "../hooks/usePhoneTab.js": {},
  "lucide-react": {},
  "./navigation.js": await src("components/navigation.js"),
  "../services/format.js": await src("services/format.js"),
});
const found = (query) => matchPages(query, defaultI18nContext.t).map((page) => page.id);

test("a page is found by any word of its name, with or without its accents", () => {
  assert.deepEqual(found("remplaçant"), ["replace"]);
  assert.deepEqual(found("trouver un rempl"), ["replace"]);
  assert.deepEqual(found("pepites"), ["finds"]);
  assert.deepEqual(found("ballon d'or"), ["player-ranking"]);
  assert.deepEqual(found("styles"), ["styles"]);
});

test("a player's or a club's name finds no page, and at most three come", () => {
  for (const query of ["", " ", "mbappé", "psg", "remplaçant doué"]) assert.deepEqual(found(query), [], query);
  assert.ok(found("j").length <= 3);
});
