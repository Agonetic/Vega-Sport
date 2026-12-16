// A provider's two-year season is written « 2026-2027 » on 77 of the manifest's 145 competitions (15 Dec 2026); the
// site's seasons and the Read API's strict routes say « 2026/2027 ». Sent as held, a league's rounds and a match's two
// club previews were refused (HTTP 400), and its fates and its projection were never asked.
import test from "node:test";
import assert from "node:assert/strict";
import { seasonLabel } from "../dashboard/frontend/src/model.js";
import { roundsUrl } from "../dashboard/frontend/src/services/league-rounds.js";
import { fatesUrl } from "../dashboard/frontend/src/services/league-fates.js";
import { seasonProjectionUrl } from "../dashboard/frontend/src/services/forecasts.js";

const seasonOf = (url) => new URL(url, "https://vega.test").searchParams.get("season");

test("a two-year season written with a hyphen is the site's season", () => {
  assert.equal(seasonLabel("2026-2027"), "2026/2027");
  assert.equal(seasonLabel("2021-2022"), "2021/2022");
});

test("the seasons the site already filed keep their label", () => {
  assert.equal(seasonLabel("2026"), "2026/2027");
  assert.equal(seasonLabel(2026), "2026/2027");
  assert.equal(seasonLabel("2026/2027"), "2026/2027");
  assert.equal(seasonLabel(""), "");
  assert.equal(seasonLabel(null), "");
  assert.equal(seasonLabel(undefined), "");
});

test("a season that is not two years keeps its own name", () => {
  // A tournament's edition and a short form are other things than a two-year season: left as they are.
  for (const name of ["2026 Canada-Mexico-USA", "2022 Qatar", "2026-27", "Euro 2024", "2026-2027 Apertura"])
    assert.equal(seasonLabel(name), name);
});

test("a league's rounds, round and race are asked with the site's season", () => {
  for (const route of ["/api/rankings/rounds", "/api/rankings/round"]) {
    const url = roundsUrl(route, "l_v0000265", "2026-2027");
    assert.equal(url.split("?")[0], route);
    assert.equal(seasonOf(url), "2026/2027");
    assert.equal(new URL(url, "https://vega.test").searchParams.get("competition"), "l_v0000265");
  }
  const race = new URL(roundsUrl("/api/rankings/round", "l_v0000265", "2026-2027", { round: "w2026-11-10", race: "all" }), "https://vega.test");
  assert.deepEqual([...race.searchParams.keys()], ["competition", "season", "round", "race"]);
  assert.equal(race.searchParams.get("round"), "w2026-11-10");
  // A season already in the site's form goes out unchanged.
  assert.equal(seasonOf(roundsUrl("/api/rankings/rounds", "l_1Isor4", "2026/2027")), "2026/2027");
});

test("a league's fates are asked with the site's season", () => {
  const url = fatesUrl("l_v0000265", "2025-2026");
  assert.equal(url.split("?")[0], "/api/rankings/fates");
  assert.equal(seasonOf(url), "2025/2026");
  assert.equal(new URL(url, "https://vega.test").searchParams.get("competition"), "l_v0000265");
  assert.equal(seasonOf(fatesUrl("l_1Isor4", "2025/2026")), "2025/2026");
});

test("season projections normalize hyphenated and single-year seasons and reject tournaments", () => {
  for (const raw of ["2026-2027", "2026", "2026/2027"]) {
    const url = seasonProjectionUrl("l_v0000265", raw);
    assert.ok(url, `expected projection URL for ${raw}`);
    assert.equal(url.split("?")[0], "/api/forecasts/season");
    assert.equal(seasonOf(url), "2026/2027");
    assert.equal(new URL(url, "https://vega.test").searchParams.get("competition"), "l_v0000265");
  }
  for (const invalid of ["", null, undefined, "2026 Canada-Mexico-USA", "Euro 2024"]) {
    assert.equal(seasonProjectionUrl("l_v0000265", invalid), null);
  }
  assert.equal(seasonProjectionUrl("", "2026/2027"), null);
});
