// What a page says must be of its own subject: the chosen season's figures, the club's own ground, the hour of the
// visitor, a kick-off that is set, the images a report can fill (full test of the site, 25 Dec 2026).
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { currentPlayerSeason } from "../dashboard/frontend/src/services/actor-reads.js";
import { compactGeneration } from "../dashboard/frontend/src/services/compact-reads.js";
import { clubGround } from "../dashboard/frontend/src/services/club-season.js";
import { reportImages } from "../dashboard/frontend/src/services/reports.js";
import { unsetTime } from "../dashboard/frontend/src/services/match-nav.js";
import { eventLens, minuteMark, minutesPlayed } from "../dashboard/frontend/src/services/match-lens.js";
import { threatBins } from "../dashboard/frontend/src/services/threat-map.js";
import { zonedDay } from "../dashboard/frontend/src/services/fixtures.js";
import { cardKickoff } from "../dashboard/frontend/src/i18n/cards-server.js";
import { localizeReportThread, translateDetail } from "../dashboard/frontend/src/i18n/details-client.js";

const source = (file) => readFileSync(new URL(`../dashboard/frontend/src/${file}`, import.meta.url), "utf8");

test("a season being read never takes the figures of the one before", () => {
  const manifest = { storage: "aws-relational", publicationVersion: "42" };
  const data = {
    appearances: [], matches: [], fixtures: [],
    meta: { actor: { kind: "player", id: "p_4bGFWS" }, actorScope: "all", complete: true, currentSeason: "2026/2027", generation: compactGeneration(manifest) },
  };
  assert.ok(currentPlayerSeason({ manifest, season: "2026/2027", data }, "p_4bGFWS", "2026/2027"));
  // The page keeps 2026/2027 on screen while 2024/2025 is read.
  assert.equal(currentPlayerSeason({ manifest, season: "2024/2025", data }, "p_4bGFWS", "2024/2025"), undefined);
});

test("a club's ground is its league's, not that of a final where it was named « home »", () => {
  const row = (side, leagueId, stadium) => ({ side, match: { leagueId, stadium } });
  const rows = [row("home", "l_fr", "Parc des Princes"), row("away", "l_fr", "Stade Vélodrome"), row("home", "l_icc", "Ahmad bin Ali Stadium")];
  assert.equal(clubGround(rows, { id: "l_fr" }), "Parc des Princes");
  assert.equal(clubGround(rows.slice(2), { id: "l_fr" }), "Ahmad bin Ali Stadium");
  assert.equal(clubGround([row("home", "l_fr", null)], { id: "l_fr" }), null);
  assert.equal(clubGround([], undefined), null);
});

test("a report holds the images it can fill, and its text says how many", () => {
  const teams = { home: { name: "PSG", score: null }, away: { name: "Nice", score: null } };
  const coming = { kind: "match", match: teams, before: { home: 75, draw: 16, away: 9 } };
  const french = (key, vars) => translateDetail({}, key, vars);
  assert.deepEqual(reportImages(coming), [1, 5]);
  assert.match(localizeReportThread(coming, french), /^PSG – Nice en 2 images\.\n/);
  assert.deepEqual(reportImages({ ...coming, before: null }), [1]);
  assert.match(localizeReportThread({ ...coming, before: null }, french), /^PSG – Nice en une image\.\n/);
  const played = { kind: "match", match: { home: { name: "PSG", score: 0 }, away: { name: "Nice", score: 0 } } };
  assert.equal(reportImages(played).length, 6);
  assert.deepEqual(reportImages({ kind: "player", power: { blocks: [] } }), [1, 2, 4, 5, 6]);
  assert.deepEqual(reportImages({ kind: "player", power: null }), [1, 2, 4, 5, 6]);
  assert.equal(reportImages({ kind: "player", power: { blocks: [{ key: "finishing" }] } }).length, 6);
  assert.equal(reportImages({ kind: "club" }).length, 6);
});

test("the image of a coming match gives its hour in Paris, or its day while the hour is not set", () => {
  assert.equal(cardKickoff({ date: "2026-12-27", time: "2026-12-27T19:45:00Z" }, "fr"), "20:45 (Paris)");
  assert.equal(cardKickoff({ date: "2027-05-16", time: "2027-05-16T00:00:00Z" }, "fr"), "16 mai 2027");
  assert.equal(cardKickoff({ date: "2027-05-16", time: null }, "fr"), "16 mai 2027");
});

test("midnight UTC shared by a round is a time not set; one alone is an evening in the Americas", () => {
  const at = (timeUtc) => ({ timeUtc });
  const round = Array.from({ length: 9 }, () => at("2027-05-16T00:00:00Z"));
  assert.equal(unsetTime(round[0], round), true);
  assert.equal(unsetTime(at("2027-05-16T00:00:00Z"), [at("2027-05-16T00:00:00Z")]), false);
  assert.equal(unsetTime(round[0], null), null, "not known while the season is read");
  assert.equal(unsetTime(at("2027-05-16T19:00:00Z"), null), false);
  assert.equal(unsetTime({}, []), false);
});

test("a constant danger draws no peak at 45 and 90", () => {
  const actions = [];
  // The same pass every 10 seconds, 45+5 and 90+6.
  for (const [period, from, to] of [[1, 0, 50], [2, 45, 96]])
    for (let at = from * 60; at < to * 60; at += 10)
      actions.push({ kind: "pass", at, period, side: "home", name: "A", x: 60, y: 50, ex: 80, ey: 50, chain: actions.length, ok: true, complete: true, seq: actions.length });
  const surface = Array.from({ length: 96 }, (_, i) => (i % 12) / 100);
  const lens = eventLens({ actions, markers: [], finishes: [], surface });
  const bins = threatBins(lens, { width: 3 }).map((b) => b.home);
  assert.ok(Math.min(...bins) > 0);
  // Three times the others before; the last pass falls 10 seconds before the whistle.
  assert.ok(Math.max(...bins) / Math.min(...bins) < 1.05, bins.join(" "));
  assert.equal(Math.round(minutesPlayed(lens, 80, 90)), 16);
  assert.equal(Math.round(minutesPlayed(lens, 40, 50)), 15);
  assert.equal(minutesPlayed(lens, 50, 60), 10);
  assert.deepEqual([minuteMark(lens, 90), minuteMark(lens, 45), minuteMark(lens, 60)], ["90+6", "45+5", "60"]);
});

test("a kick-off is written in the visitor's time zone, its day with it", () => {
  assert.equal(zonedDay("2026-12-27T00:30:00Z", "Europe/Paris"), "2026-12-27");
  assert.equal(zonedDay("2026-12-27T00:30:00Z", "America/New_York"), "2026-12-26");
  for (const file of ["HomeMatchday", "HomeSeason", "HomeSeasonTables", "MatchDetail", "MatchNav", "MatchAlertButton", "MatchLink", "ClubScoutTabs"]) {
    const code = source(`components/${file}.jsx`);
    assert.match(code, /useVisitorTimeZone\(\)/, file);
    assert.match(code, /import \{[^}]*\buseVisitorTimeZone\b[^}]*\} from/, `${file} imports it`);
    // formatClock without a zone is Paris: every call names one.
    for (const [call] of code.matchAll(/formatClock\((?:[^()]|\([^()]*\))*\)/g)) assert.match(call, /timeZone/, `${file}: ${call}`);
  }
});

test("« Matchs par compétition » opened directly has its French texts", () => {
  assert.match(source("views/PlayerMatchesPage.jsx"), /from "\.\.\/i18n\/details-client\.js"/);
});
