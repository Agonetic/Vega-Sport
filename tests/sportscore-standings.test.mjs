import test from "node:test";
import assert from "node:assert/strict";
import { SPORTSCORE_LEAGUES } from "../dashboard/frontend/src/services/sportscore-standings.js";
import {
  FEATURED_LEAGUE_IDS,
  countryLabel,
  orderedFeatured,
} from "../dashboard/frontend/src/services/competition-selector.js";
import { safeImageUrl } from "../dashboard/frontend/src/services/format.js";

test("the seven featured leagues use stable identifiers and keep their provider logos", () => {
  const england = {
    id: "l_4WFCIZ",
    name: "Premier League",
    country: "ENG",
    imageUrl: "english-logo",
  };
  const egypt = {
    id: "l_46aZMC",
    name: "Premier League",
    country: "EGY",
    imageUrl: "egyptian-logo",
  };
  const france = {
    id: "l_3FJFUl",
    name: "Ligue 1",
    country: "FRA",
    imageUrl: "french-logo",
  };
  assert.equal(FEATURED_LEAGUE_IDS.length, 7);
  assert.deepEqual(
    orderedFeatured([egypt, france, england]).map((x) => x.imageUrl),
    ["english-logo", "french-logo"],
  );
  assert.equal(countryLabel("ENG"), "Angleterre");
  assert.equal(countryLabel("EGY"), "Égypte");
});

test("only trusted team images are displayed", () => {
  assert.ok(safeImageUrl("https://img.thesports.com/football/team/abc123.png"));
  assert.equal(safeImageUrl("https://img.thesports.com/other/abc123.png"), "");
  assert.equal(
    safeImageUrl(
      "https://img.thesports.com.evil.test/football/team/abc123.png",
    ),
    "",
  );
});

test("known league ids map to their standings slug", () => {
  assert.equal(SPORTSCORE_LEAGUES.l_4V6jPs, "brazilian-campeonato-paulista-a1");
  assert.equal(
    SPORTSCORE_LEAGUES.l_0eg6C9,
    "united-states-major-league-soccer",
  );
  assert.equal(SPORTSCORE_LEAGUES.unknown, undefined);
});

// Both maps agreed on retired slugs that returned 404. SportScore spells Portugal's slug "primeria".
test("Argentina and Portugal use the current SportScore competition slugs", () => {
  const { l_45VZuL, l_4QexZg } = SPORTSCORE_LEAGUES;
  assert.deepEqual(
    { l_45VZuL, l_4QexZg },
    {
      l_45VZuL: "argentina-division-1",
      l_4QexZg: "portuguese-primeria-liga",
    },
  );
});
