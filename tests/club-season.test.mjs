// The season a club's page opens on when the club plays a calendar-year season, and the season the site's links carry.
// Failure modes, written first: docs/audits/2026-12-25/FAILURE_MODES_CLUB_CALENDAR_YEAR.md, B and C (the numbers in the names).
import test from "node:test";
import assert from "node:assert/strict";
import { clubSeason, linkSeason, pageSeason, keepsSeason } from "../dashboard/frontend/src/services/club-season.js";
import { slimBootstrapManifest } from "../dashboard/frontend/src/services/bootstrap-manifest.js";
import { expandManifest } from "../dashboard/frontend/src/services/manifest-shape.js";
import { prepareEntityBootstrap } from "../dashboard/frontend/src/server/entity-bootstrap.js";

const SITE = "2026/2027", NEXT = "2027/2028", PAST = "2024/2025";
const PALMEIRAS = "t_Palmei", FLAMENGO = "t_Flamen", ARSENAL = "t_Arsena";
const seasons = [NEXT, SITE, PAST].map((id) => ({ id, chunks: [] }));
const plain = { defaultSeason: SITE, seasons, competitions: [] };
const manifest = { ...plain, clubsAhead: { season: NEXT, clubs: [FLAMENGO, PALMEIRAS] } };

test("B1 B4 a club's page: the next season for a named club, the site's for the others, a past one kept", () => {
  assert.equal(clubSeason(manifest, PALMEIRAS, SITE), NEXT);
  assert.equal(clubSeason(manifest, ARSENAL, SITE), SITE);
  assert.equal(clubSeason(manifest, ARSENAL, NEXT), SITE, "the next season holds nothing of this club");
  assert.equal(clubSeason(manifest, PALMEIRAS, PAST), PAST);
  for (const id of [PALMEIRAS, ARSENAL]) for (const season of [NEXT, SITE, PAST, ""]) assert.equal(clubSeason(plain, id, season), season, "no named club: nothing changes");
  assert.equal(clubSeason(null, PALMEIRAS, SITE), SITE);
});

test("B1 B2 B4 the season shown: the address's, else the one remembered or the site's, by the club", () => {
  const shown = (options) => pageSeason(manifest, { asked: "", remembered: "", club: null, ...options });
  assert.equal(shown({ club: PALMEIRAS }), NEXT);
  assert.equal(shown({ club: ARSENAL }), SITE);
  assert.equal(shown({ club: PALMEIRAS, asked: SITE }), SITE, "the visitor chose 2026");
  assert.equal(shown({ club: ARSENAL, asked: NEXT }), NEXT, "an address is kept");
  assert.equal(shown({ club: PALMEIRAS, asked: "1999/2000" }), NEXT, "a season the site does not hold is no season");
  assert.equal(shown({ club: PALMEIRAS, remembered: PAST }), PAST);
  assert.equal(shown({ club: ARSENAL, remembered: NEXT }), SITE);
  assert.equal(shown({ remembered: NEXT }), NEXT, "a list keeps the season chosen there");
  assert.equal(shown({}), SITE);
  assert.equal(pageSeason(undefined, { asked: "", remembered: "", club: null }), undefined, "no manifest yet");
});

test("B5 the season the rule gave is not remembered for the other clubs", () => {
  assert.equal(keepsSeason(manifest, { club: PALMEIRAS, season: NEXT }), false);
  assert.equal(keepsSeason(manifest, { club: PALMEIRAS, season: PAST }), true);
  assert.equal(keepsSeason(manifest, { club: PALMEIRAS, season: SITE }), true);
  assert.equal(keepsSeason(manifest, { club: null, season: NEXT }), true, "chosen in the directory");
  assert.equal(keepsSeason(plain, { club: PALMEIRAS, season: SITE }), true);
});

test("C1 C2 a link from the pages that are not a club's", () => {
  const link = (season, page, id) => linkSeason(manifest, { season, page, id, club: null });
  assert.equal(link(SITE, "/clubs", PALMEIRAS), NEXT);
  assert.equal(link(SITE, "/clubs", ARSENAL), SITE);
  assert.equal(link(NEXT, "/clubs", ARSENAL), SITE);
  assert.equal(link(PAST, "/clubs", PALMEIRAS), PAST);
  assert.equal(link(SITE, "/clubs", undefined), SITE);
  assert.equal(link(SITE, "/joueurs", "p_abcdef"), SITE);
  assert.equal(link(NEXT, "/matchs", undefined), NEXT, "the season chosen for a list");
});

test("C3 from Palmeiras on 2027: his players and matches there, the lists and the European clubs on the site's season", () => {
  const link = (page, id) => linkSeason(manifest, { season: NEXT, page, id, club: PALMEIRAS });
  assert.equal(link("/clubs", PALMEIRAS), NEXT);
  assert.equal(link("/clubs", FLAMENGO), NEXT);
  assert.equal(link("/clubs", ARSENAL), SITE);
  assert.equal(link("/joueurs", "p_abcdef"), NEXT);
  assert.equal(link("/matchs", "m_abcdef"), NEXT);
  for (const page of ["/clubs", "/joueurs", "/matchs", "/", "/classement-joueurs"]) assert.equal(link(page, undefined), SITE, page);
});

test("C4 from Palmeiras on 2026, chosen: its tabs and the other clubs stay there", () => {
  for (const id of [PALMEIRAS, FLAMENGO, ARSENAL]) assert.equal(linkSeason(manifest, { season: SITE, page: "/clubs", id, club: PALMEIRAS }), SITE);
  assert.equal(linkSeason(manifest, { season: NEXT, page: "/clubs", id: ARSENAL, club: ARSENAL }), NEXT, "a season asked for a European club: its tabs too");
});

test("C5 no named club: every link keeps the page's season", () => {
  for (const season of [NEXT, SITE, PAST, ""]) for (const page of ["/clubs", "/joueurs", "/"]) for (const id of [PALMEIRAS, undefined]) for (const club of [PALMEIRAS, null])
    assert.equal(linkSeason(plain, { season, page, id, club }), season);
});

test("B3 the manifest of the first HTML names the clubs", () => {
  assert.deepEqual(slimBootstrapManifest(manifest, { activeSeason: SITE }).clubsAhead, manifest.clubsAhead);
  assert.deepEqual(expandManifest(manifest).clubsAhead, manifest.clubsAhead);
});

test("B1 B2 B3 the first HTML of a club is on its season", async () => {
  const asked = [];
  const full = { ...manifest, storage: "aws-relational", publicationVersion: "42", capabilities: { compactReads: { club: true }, actorSummary: true } };
  const fetcher = async (path) => {
    asked.push(path);
    if (path.startsWith("/api/dashboard/manifest")) return full;
    if (path.startsWith("/api/read/club")) {
      const id = new URLSearchParams(path.split("?")[1]).get("team");
      return { data: { teams: [{ id, name: id }], competitions: [], matches: [], fixtures: [], appearances: [], metrics: [], meta: {} }, meta: {}, pagination: { pages: 1 } };
    }
    return null;
  };
  const open = (query) => prepareEntityBootstrap("club", new URLSearchParams(query), fetcher, Date.parse("2027-02-10T12:00:00Z"));
  const first = await open(`id=${PALMEIRAS}`);
  assert.deepEqual([first.entityReady.season, first.state.season], [NEXT, NEXT]);
  assert.ok(asked.some((path) => path.startsWith("/api/read/club") && new URLSearchParams(path.split("?")[1]).get("season") === NEXT));
  assert.equal((await open(`id=${PALMEIRAS}&season=${encodeURIComponent(SITE)}`)).entityReady.season, SITE);
  assert.equal((await open(`id=${ARSENAL}`)).entityReady.season, SITE);
});
