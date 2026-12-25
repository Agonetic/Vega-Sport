// A match's date is the visitor's own, as its hour (FAILURE_MODES § 96-i): a kick-off at 21:00 in Paris on
// 20 December is played on the 21st in Tokyo. A match without its time keeps its day, the same everywhere.
import test from "node:test";
import assert from "node:assert/strict";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const e = React.createElement;
const [formatters, details, engine] = await Promise.all(["formatters", "details-client", "engine"].map((file) => src(`i18n/${file}.js`)));
const services = async (...files) => Object.fromEntries(await Promise.all(files.map(async (file) => [`../services/${file}.js`, await src(`services/${file}.js`)])));
const shared = await services("format", "national-flags", "match-gaps", "match-nav", "live-client", "match-live", "cup-matches", "forecasts", "publication-change", "competition-matches", "competition-matchdays", "match-summary", "match-clock", "match-shots", "match-grades", "match-tabs");
const { normalizedRemote } = (await src("services/football-client.js")).FootballDataClient.prototype;
const text = (html) => html.replace(/<style.*?<\/style>/gs, "").replace(/<[^>]*>/g, "|").replace(/\|+/g, "|");
/** `zone`: the visitor's, or null for what the server draws, before the browser gives its own. */
const stubs = (zone) => {
  const visitor = zone ? { useVisitorTimeZone: () => zone } : {};
  return {
    ...shared,
    "../i18n/formatters.js": { ...formatters, ...visitor }, "../i18n/details-client.js": { ...details, ...visitor }, "../i18n/engine.js": engine,
    "../services/resources.js": { useResource: () => ({ loading: false, value: null }), json: async () => ({}) },
    "../hooks/FootballContext.jsx": { useFootballData: () => ({ href: () => "/", statusKnown: true, client: { normalizedRemote }, manifest: { storage: "aws-relational" } }) },
    "../hooks/useLiveScores.js": () => ({}), "../hooks/useMatchSection.js": () => ({}), "../hooks/useMatchPlayerStats.js": () => ({}),
    "next/link": ({ children }) => children, "next/navigation": { useSearchParams: () => new URLSearchParams() },
    "./HomeCommon.jsx": { clubLabel: (name) => name }, "./Icon.jsx": () => null, "./NationalFlag.jsx": () => null, "./MatchForecastBar.jsx": () => null, "./SelectPill.jsx": () => null,
    "./UI.jsx": { Media: () => null, ClubCrest: () => null, Pager: () => null, Empty: () => null, Skeleton: () => null, Segments: () => null, Modal: ({ children }) => children },
    "./MatchNav.module.css": {},
  };
};
const match = (id, time_utc, more = {}) => ({ id, status: "not_started", date: time_utc.slice(0, 10), time_utc, home_team: { id: `h${id}`, name: `H${id}` }, away_team: { id: `a${id}`, name: `A${id}` }, ...more });
const EVENING = "2026-12-20T20:00:00Z";

test("the list of a competition's matches: the day and the hour are of the same zone", async () => {
  const list = async (zone, matches) => {
    const parts = stubs(zone);
    const { default: MatchdaySchedule } = await compile("components/MatchdaySchedule.jsx", { ...parts, "./MatchLink.jsx": await compile("components/MatchLink.jsx", parts) });
    const rounds = Object.fromEntries(matches.map((m) => [m.id, { name: "17" }]));
    const html = renderToStaticMarkup(e(MatchdaySchedule, { competition: { id: "l_1" }, season: "2026/2027", matches, leagueLayout: true, initialRounds: rounds }));
    return [html.match(/matchday-summary">(.*?) · /)[1], ...new Set([...html.matchAll(/match-date">(.*?)<.*?class="score">(.*?)</g)].map((m) => `${m[1]}, ${m[2]}`))];
  };
  const evening = [match("1", EVENING)];
  assert.deepEqual(await list(null, evening), ["20 déc.", "20 déc., 21:00"]);
  assert.deepEqual(await list("Asia/Tokyo", evening), ["21 déc.", "21 déc., 05:00"]);
  // Midnight UTC shared by a round is a time not set (§ 73): no evening of the day before in New York.
  const unset = Array.from({ length: 9 }, (_, i) => match(String(i), "2027-05-16T00:00:00Z"));
  assert.deepEqual(await list("America/New_York", unset), ["16 mai", "16 mai, Horaire à confirmer"]);
  assert.deepEqual(await list("America/New_York", unset.slice(0, 1)), ["15 mai", "15 mai, 20:00"]);
});

test("a match's row away from its competition: the date follows too", async () => {
  const row = async (zone, m) => {
    const { MatchLink } = await compile("components/MatchLink.jsx", stubs(zone));
    return renderToStaticMarkup(e(MatchLink, { match: m })).match(/match-date">(.*?)</)[1];
  };
  assert.equal(await row("Asia/Tokyo", match("1", EVENING)), "21 déc. 2026");
  assert.equal(await row("Pacific/Auckland", { ...match("1", EVENING), time_utc: null }), "20 déc. 2026");
});

test("the match page's round picker: the round's days are those of its matches", async () => {
  const picker = async (zone, rows) => {
    const parts = stubs(zone);
    const matches = rows.map(shared["../services/match-nav.js"].navMatch);
    const { default: MatchHead } = await compile("components/MatchNav.jsx", {
      ...parts, react: { ...React, useState: (first) => React.useState(first === false ? true : first) },
      "../services/resources.js": { useResource: () => ({ loading: false, value: { matches, rounds: Object.fromEntries(matches.map((m) => [m.id, { name: "17" }])) } }) },
    });
    const html = text(renderToStaticMarkup(e(MatchHead, { match: { ...matches[0], leagueId: "l_1", season: "2026/2027" } })));
    return [html.match(/\|([^|]*) · \|\d+ matchs? à venir|\|([^|]*) · [^|]*à venir/)?.slice(1).find(Boolean), ...[...html.matchAll(/\|((?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) [^|]*)\|/g)].map((m) => m[1])];
  };
  const two = [match("1", "2026-12-19T14:00:00Z"), match("2", EVENING)];
  assert.deepEqual(await picker(null, two), ["19 déc. – 20 déc.", "samedi 19 décembre", "dimanche 20 décembre"]);
  assert.deepEqual(await picker("Asia/Tokyo", two), ["19 déc. – 21 déc.", "samedi 19 décembre", "lundi 21 décembre"]);
  const unset = Array.from({ length: 5 }, (_, i) => match(String(i), "2027-05-16T00:00:00Z"));
  assert.deepEqual(await picker("America/New_York", unset), ["16 mai", "dimanche 16 mai"]);
});

test("a match's summary: its date under the score", async () => {
  const quiet = () => null;
  const venue = async (zone, more) => {
    const { SummaryBanner } = await compile("components/MatchSummary.jsx", {
      ...stubs(zone), "./MatchSections.jsx": {}, "./MatchShotMap.jsx": quiet, "./MatchSummaryShots.jsx": {}, "./MatchSummaryBoard.jsx": {}, "./MatchSummaryTimeline.jsx": quiet, "./MatchSummaryTrends.jsx": {}, "./match-summary-styles.js": { summaryStyles: "" },
    });
    const played = { stadium: "Parc", date: "2026-12-20", home: { id: "h", name: "H", score: 1 }, away: { id: "a", name: "A", score: 0 }, ...more };
    return renderToStaticMarkup(e(SummaryBanner, { review: { match: played, goals: [], halfTime: null }, href: () => "/" })).match(/ms-venue">(.*?)</)[1];
  };
  assert.equal(await venue(null, { timeUtc: EVENING }), "Parc · 20 déc. 2026");
  assert.equal(await venue("Asia/Tokyo", { timeUtc: EVENING }), "Parc · 21 déc. 2026");
  assert.equal(await venue("Pacific/Auckland", {}), "Parc · 20 déc. 2026");
});

test("before the match: its day and those of the clubs' last results", async () => {
  const club = { matches: 1, wins: 1, draws: 0, losses: 0, forms: [{ side: "home", result: "V", scoreFor: 2, scoreAgainst: 0, match: { id: "m_0vZDSj", date: "2026-08-16", timeUtc: "2026-08-16T23:00:00Z", home: { name: "CF América" }, away: { name: "Atlético de San Luis" } } }] };
  const days = async (zone) => {
    const { default: MatchContext } = await compile("components/MatchContext.jsx", {
      ...stubs(zone), "../services/resources.js": { useResource: () => ({ value: { data: {}, season: "2026/2027", fixtures: [] } }) },
      "../services/match-resources.js": { matchResourceKey: () => "context" }, "../services/scouting-history.js": {}, "../season_data.js": {}, "../services/compact-reads.js": {}, "../services/head-to-head.js": await src("services/head-to-head.js"),
      "../services/club-analysis.js": { clubSummary: (data, id) => ({ ...club, id, name: id }), clubSquad: () => ({ profiles: [] }), clubMetric: () => ({ value: null }), beforeMatch: () => true },
      "./UI.jsx": { AsyncState: ({ resource, children }) => children(resource.value), Card: ({ children }) => children, Empty: () => null, Media: () => null }, "./MatchLink.jsx": {}, "./StatRows.jsx": { StatRows: () => null },
    });
    const html = renderToStaticMarkup(e(MatchContext, { match: { id: "m_1", leagueId: "l_3v84VE", season: "2026/2027", date: "2026-08-22", timeUtc: "2026-08-22T23:00:00Z", home: { id: "h" }, away: { id: "a" } } }));
    return [html.match(/research-context"><strong>(.*?)</)[1], html.match(/context-date">(.*?)</)[1]];
  };
  assert.deepEqual(await days(null), ["Avant le 23 août 2026", "17 août 2026"]);
  assert.deepEqual(await days("America/Mexico_City"), ["Avant le 22 août 2026", "16 août 2026"]);
});
