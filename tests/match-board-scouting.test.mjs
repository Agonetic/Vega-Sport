// The page's real board and scouting controls, fed the public and reserved answers a visitor would receive.
import assert from "node:assert/strict";
import test from "node:test";
import { openPage } from "./support/drive-component.mjs";
import { React, renderToStaticMarkup, defaultI18nStub } from "./support/render-component.mjs";
import { tree } from "./support/render-tree.mjs";
import { accessTo } from "../dashboard/frontend/src/services/plan-access.js";
import { minuteOf } from "../dashboard/frontend/src/services/match-clock.js";
import { matchTimeline } from "../dashboard/frontend/src/services/match-gaps.js";
import { reviewShots } from "../dashboard/frontend/src/services/match-summary.js";

const id = "p_aaaaaa";
const team = (name, score) => ({ id: name, name, score });
const fixture = { id: "m_bbbbbb", date: "2017-10-25", status: "finished", home: team("Home", 1), away: team("Away", 0) };
const goal = { event_type: "goal", player: { id, name: "One" }, minute: 70, period: "second_half", team_id: "Home" };
const attempt = (minute, period, more = {}) => ({
  id: String(minute), period, minute, teamId: "Home", playerId: id, playerName: "One", x: 91, y: 30,
  isGoal: true, isOnTarget: true, type: "Goal", xg: 0.2, ...more,
});
const text = (key) => key;
const shotReview = (match) => reviewShots(match, text, text);
const row = { playerId: id, teamId: "Home", matchId: fixture.id, minutes: 90 };
const byName = (name) => (node) => node.type?.name === name;
const props = (page, name) => page.find(byName(name))?.props;
const component = (fn) => ({ __esModule: true, default: fn });
const render = (node) => renderToStaticMarkup(node);

function pages(t, { level = 1, season = "2017/2018", events = [], passData, history } = {}) {
  const page = openPage(t);
  const asks = [];
  const load = tree({
    "i18n/I18nProvider.jsx": defaultI18nStub,
    "i18n/tools.js": { useTools: () => ({ ready: true, tl: (key, vars) => vars?.count ? key + " " + vars.count : key }) },
    "hooks/FootballContext.jsx": { useFootballData: () => ({ manifest: { seasons: history ? [{ id: "2016/2017" }] : [] }, season }) },
    "hooks/useAccess.js": { useAccess: (feature) => accessTo(feature, level) },
    "hooks/useMatchSection.js": component((match, section, enabled = true) => {
      if (enabled) asks.push(section);
      return { data: section === "events" ? { events } : null, loading: false, read: { value: null } };
    }),
    "hooks/useMatchPlayerStats.js": component(() => ({ data: null, loading: false })),
    "hooks/useActorRead.js": component(() => ({ value: history })),
    "hooks/useWidth.js": component(() => [null, 640]),
    "services/resources.js": { useResource: (key, loader, enabled = true) => {
      if (enabled) asks.push(key);
      return { value: enabled && key.startsWith("players-passes:") ? passData : null };
    } },
    "services/match-grades.js": { useMatchGrades: () => new Map() },
    "components/UI.jsx": { Segments: function Segments() {}, Missing: () => "missing", Media: () => null, Grade: () => null, Skeleton: () => null },
    "components/PlanGate.jsx": { ...component(() => "gate"), LockMark: () => null },
    "components/HomeCommon.jsx": { lastName: String },
  });
  return {
    asks,
    finishing: (tab) => {
      const { type, props } = tab.find(byName("Finishing"));
      return page.mount(type, props);
    },
    board: (match, review = shotReview(match), past) => page.mount(load("components/MatchBoard.jsx").default, { match, review, past }),
    scout: (match, rows = [row]) => page.mount(load("components/PlayerScouting.jsx").default, { id, profile: { rows }, matches: [match].flat(), zones: () => "zones", shotMap: "season map" }),
  };
}

test("the move card uses the same stoppage-time minute as the board", () => {
  const { GoalMoves } = tree({
    "components/UI.jsx": { Media: () => null },
    "components/HomeCommon.jsx": { lastName: String },
  })("components/MatchBoardBall.jsx");
  const moves = [[47, "FirstHalf"], [94, "SecondHalf"], [45, "FirstHalf", 2]].map(([minute, period, minuteAdded], id) => ({
    id, side: "home", row: { minute, period, minuteAdded, player: "One", score: "1–0" }, legs: [],
  }));
  const html = render(React.createElement(GoalMoves, { moves, match: fixture, photo: () => null, w: text, number: text }));
  assert.deepEqual([...html.matchAll(/<small>([^<>]+)′/g)].map((hit) => hit[1]), ["45+2", "90+4", "45+2"]);
});

test("the board separates the extra-time halves even when both were labelled ExtraTime", async (t) => {
  const { board } = pages(t);
  const match = { ...fixture, away: team("Away", 1), shots: [
    attempt(107, "ExtraTime"),
    attempt(106, "extra_time", { teamId: "Away" }),
  ] };
  const page = await board(match);
  const { moments, head } = props(page, "Controls");
  assert.deepEqual(moments.map((m) => [m.minute, m.score]), [[107, "1–0"], [106, "1–1"]]);
  assert.ok(moments[0].at < moments[1].at);
  await React.act(async () => head.go(moments[0].at));
  assert.equal(props(page, "Controls").score, "1–0");
  await React.act(async () => head.go(moments[1].at));
  assert.equal(props(page, "Controls").score, "1–1");
});

test("a missing shot minute cannot certify zero attempts during playback or hide a known card", async (t) => {
  const { board } = pages(t, { events: [{ ...goal, event_type: "yellowcard" }] });
  const miss = { type: "Miss", isGoal: false, isOnTarget: false, insideBox: true };
  const draw = { ...fixture, home: team("Home", 0) };
  for (const [minute, expected] of [[null, null], [12, 1]]) {
    const page = await board({ ...draw, shots: [attempt(minute, "first_half", miss)] });
    await React.act(async () => props(page, "Controls").head.go(75));
    const { shots, box, cards } = props(page, "SoFar").totals.home;
    assert.deepEqual([shots, box, cards], [expected, expected, 1]);
  }
});

test("the board withholds partial shots and xG when the goals cannot make the final score", async (t) => {
  const { board } = pages(t);
  const page = await board({ ...fixture, home: team("Home", 2), shots: [attempt(12, "first_half")] });
  const { shots, box, framed, xg } = props(page, "SoFar").totals.home;
  assert.deepEqual([shots, box, framed, xg], [null, null, null, null]);
});

test("two late goals fit on the timeline without changing the last minute", async (t) => {
  const { board } = pages(t);
  const page = await board({ ...fixture, home: team("Home", 2), shots: [
    attempt(90, "second_half", { minuteAdded: 4 }),
    attempt(90, "second_half", { minuteAdded: 7 }),
  ] });
  const controls = page.find(byName("Controls"));
  const positions = [...render(controls).matchAll(/<g transform="translate\(([\d.]+) [^>]+><rect [^>]*width="32"/g)].map((m) => +m[1]);
  assert.equal(positions.length, 2);
  assert.ok(positions[0] + 32 <= positions[1] && positions[1] + 32 <= 640);
  assert.equal(controls.props.end, 92.7);
});

for (const equalizer of [false, true]) {
  test("stoppage-time changes use the unshifted probabilities and one beneficiary, equalizer " + equalizer, async (t) => {
    const { board } = pages(t);
    const added = equalizer ? 1 : 4;
    const match = { ...fixture, shots: [attempt(90, "second_half", { minuteAdded: added })] };
    const events = [{ minute: 90, added, side: "home", kind: "goal" }];
    if (equalizer) {
      match.away = team("Away", 1);
      match.shots.push(attempt(90, "second_half", { minuteAdded: 2, teamId: "Away" }));
      events.push({ minute: 90, added: 2, side: "away", kind: "goal" });
    }
    const points = [
      { minute: 89, home: 0.11, draw: 0.81, away: 0.08, score: [0, 0] },
      { minute: 90, home: equalizer ? 0 : 1, draw: equalizer ? 1 : 0, away: 0, score: [1, +equalizer] },
    ];
    const page = await board(match, shotReview(match), { points, events });
    const html = render(page.find(byName("Moment")));
    if (equalizer) assert.doesNotMatch(html, /→/);
    else assert.match(html, /11 → 100 %/);
  });
}

test("the public board replays the goals a match without shots tells through events, and leaves xG unknown", async (t) => {
  const { board } = pages(t, { events: [goal] });
  const timeline = matchTimeline([goal], fixture);
  const page = await board(fixture, { ...shotReview(fixture), bare: true, timeline, goals: timeline.rows });
  const controls = () => props(page, "Controls");
  assert.equal(controls().score, "1–0");
  assert.equal(props(page, "SoFar").totals.home.xg, null);
  assert.equal(props(page, "SoFar").totals.home.shots, null);
  await React.act(async () => controls().head.go(69));
  assert.equal(controls().score, "0–0");
  await React.act(async () => controls().head.go(70));
  assert.equal(controls().score, "1–0");
});

test("a missing goal timeline still has a final score without inventing an intermediate score", async (t) => {
  const { board } = pages(t);
  const page = await board(fixture);
  assert.equal(props(page, "Controls").score, "1–0");
  await React.act(async () => props(page, "Controls").head.go(45));
  assert.doesNotMatch(props(page, "Controls").score, /0–0/);
});

test("the end of regulation precedes extra time, even without the model's curve", async (t) => {
  const { board } = pages(t);
  const match = { ...fixture, shots: [
    attempt(90, "second_half", { minuteAdded: 8 }),
    attempt(91, "extra_first_half", { isGoal: false, type: "Miss" }),
  ] };
  const page = await board(match);
  const { moments, end } = props(page, "Controls");
  assert.deepEqual(moments.map((m) => m.minute), [90, 91]);
  assert.ok(end >= 120);
});

test("a late goal and its winning chance arrive together, without showing the future result", async (t) => {
  const { board } = pages(t);
  const match = { ...fixture, shots: [attempt(90, "second_half", { minuteAdded: 8 })] };
  const points = [
    { minute: 0, home: 0.5, draw: 0.2, away: 0.3, score: [0, 0] },
    { minute: 89, home: 0.1, draw: 0.8, away: 0.1, score: [0, 0] },
    { minute: 90, home: 1, draw: 0, away: 0, score: [1, 0] },
  ];
  const page = await board(match, shotReview(match), { points });
  const shown = () => render(page.find(byName("Chances")));
  const go = (minute) => React.act(async () => props(page, "Controls").head.go(minute));
  await go(90);
  assert.equal(props(page, "Controls").score, "0–0");
  assert.match(shown(), /<b>10<\/b>/);
  await go(92.4);
  assert.equal(props(page, "Controls").score, "1–0");
  assert.match(shown(), /<b>100<\/b>/);
});

test("a shot in the summary has no result label until a miss or save is known", () => {
  const { rows } = shotReview({ ...fixture, shots: [
    attempt(10, "first_half", { isGoal: false, type: undefined, isOnTarget: null }),
    attempt(15, "first_half", { isGoal: false, type: "Miss", isOnTarget: null }),
    attempt(25, "first_half", { isGoal: false, type: undefined, isOnTarget: null, xgot: 0.42 }),
  ] });
  assert.deepEqual(rows.map((r) => [r.outcome, r.onTarget]), [["—", null], ["home.shotOff", false], ["home.shotSaved", true]]);
});

test("a summary before the shots and events arrive keeps missing replay figures separate from measured zeroes", async (t) => {
  const { board } = pages(t, { events: null });
  const page = await board({ ...fixture, shots: [
    attempt(10, "first_half"),
    attempt(20, "first_half", { isGoal: false, type: undefined, x: undefined, y: undefined, isOnTarget: undefined }),
    attempt(30, "first_half", { isGoal: false, type: "Miss", x: 74, isOnTarget: false }),
    attempt(50, "second_half", { teamId: "Away", playerId: "other", isGoal: false, type: "Miss", x: 76, isOnTarget: false }),
  ] });
  const totals = () => props(page, "SoFar").totals;
  assert.deepEqual([totals().home.shots, totals().home.box, totals().home.framed, totals().home.cards], [3, null, null, null]);
  assert.deepEqual([totals().away.shots, totals().away.box, totals().away.framed, totals().away.cards], [1, 0, 0, null]);
  assert.doesNotMatch(render(page.find(byName("SoFar"))), /NaN|undefined|null/);
  await React.act(async () => props(page, "Controls").head.go(15));
  assert.deepEqual([totals().home.box, totals().home.framed], [1, 1]);
});

test("the replay keeps an explicit inside-box decision when the shot map has no coordinates", async (t) => {
  const { board } = pages(t);
  const { normalizeShots } = tree({})("components/MatchSections.jsx");
  const shots = normalizeShots({ periods: [{ period: "FirstHalf", shots: [
    { id: "1", minute: 9, team_id: "Home", player: { id }, is_inside_box: true, is_goal: true, event_type: "Goal" },
    { id: "2", minute: 12, team_id: "Home", player: { id }, is_inside_box: false, is_blocked: true, event_type: "AttemptSaved" },
  ] }] });
  const page = await board({ ...fixture, shots });
  const { box, framed, cards } = props(page, "SoFar").totals.home;
  assert.deepEqual([box, framed, cards], [1, 1, 0]);
});

test("an unknown shot target does not become an off-target attempt in the scouting percentage", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [
    attempt(11, "first_half"),
    attempt(23, "first_half", { isGoal: false, type: undefined, isOnTarget: null }),
  ] });
  const finishing = render(page.find(byName("Finishing")));
  assert.doesNotMatch(finishing, /1\/1 |50\s*%|undefined|NaN|null/);
  assert.match(finishing, /1\/– /);
  assert.doesNotMatch(finishing, /23′ scout\.(?:noGoal|saved)/);
});

test("the shot map announces a save and a miss with the same labels as the detail", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [
    attempt(27, "first_half", { isGoal: false, type: "AttemptSaved" }),
    attempt(32, "first_half", { isGoal: false, type: "Miss", isOnTarget: false }),
  ] });
  assert.match(page.html(), /aria-label="27′ scout.saved"/);
  assert.match(page.html(), /aria-label="32′ scout.noGoal"/);
});

test("a free visitor keeps the season's shot map, with the offer beside it and no figure of a match", async (t) => {
  const { scout } = pages(t);
  const page = await scout({ ...fixture, shots: [attempt(27, "first_half")] });
  assert.match(page.html(), /data-part="free"/);
  assert.match(page.html(), />season map</);
  assert.match(page.html(), />gate</);
  for (const part of ["finishing", "supply", "zones"]) {
    await page.fire(byName("Segments"), "onChange", part);
    for (const name of ["Finishing", "Supply", "Zones", "MatchStrip"]) assert.ok(!page.has(byName(name)), part + " " + name);
  }
});

test("a card or change with no known team does not go on the home side", async (t) => {
  const { board } = pages(t, { events: [
    { ...goal, event_type: "yellowcard", team_id: "Unknown" },
    { ...goal, event_type: "substitution", team_id: null },
    { ...goal, event_type: "redcard", team_id: "Away" },
  ] });
  const page = await board(fixture);
  const { home, away } = props(page, "SoFar").totals;
  assert.deepEqual([home.cards, away.cards], [0, 1]);
  assert.deepEqual(props(page, "Controls").moments.map((m) => m.side), ["away"]);
});

test("an empty event list without event coverage does not report a card count", async (t) => {
  const { board } = pages(t);
  const page = await board({ ...fixture, coverage: { events: false } });
  assert.equal(props(page, "SoFar").totals.home.cards, null);
});

test("the board does not turn unmeasured shots into zero xG", async (t) => {
  const { board } = pages(t);
  const page = await board({ ...fixture, shots: [attempt(22, "first_half", { xg: null })] });
  assert.equal(props(page, "SoFar").totals.home.shots, 1);
  assert.equal(props(page, "SoFar").totals.home.xg, null);
  assert.doesNotMatch(render(page.find(byName("Xg"))), /<b>0[,.]00<\/b>/);
});

for (const [plan, level] of [["pending", null], ["free", 1], ["plus", 2], ["pro", 3]]) {
  test("the board and scouting request only what the plan opens for the requested season, " + plan, async (t) => {
    const { board, scout, asks } = pages(t, { level, season: "2031/2032" });
    const match = { ...fixture, date: "2031-12-11", shots: [attempt(31, "first_half")] };
    await board(match);
    assert.equal(asks.includes("advanced/actions"), level >= 2);
    const page = await scout(match);
    const passes = () => asks.filter((key) => key.startsWith("players-passes:"));
    assert.deepEqual(passes(), []);
    await page.fire(byName("Segments"), "onChange", "passing");
    assert.deepEqual(passes(), level === 3 ? ["players-passes:2031/2032:" + id] : []);
  });
}

test("scouting includes the season reader's extra-time shots but never penalties in a shootout", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [
    attempt(99, "extra_first_half"), attempt(116, "extra_second_half", { isGoal: false }),
    attempt(121, "penalties"), attempt(122, "penalty_shootout"),
  ] });
  const shots = props(page, "Finishing").scope[0].shots;
  assert.deepEqual(shots.map((s) => [s.minute, s.lead]), [[99, 0], [116, 1]]);
});

test("the scouting strip and verdict do not score unmeasured shots as zero xG", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [attempt(22, "first_half", { xg: null })] });
  const { games, value } = props(page, "MatchStrip");
  assert.equal(value(games[0]).part, null);
  assert.doesNotMatch(page.html(), /scout.none/);
  assert.doesNotMatch(render(page.find(byName("Finishing"))), /\+1[,.]0<|NaN|undefined/);
});

test("the scouting strip follows the same finishing filter as its goals and xG", async (t) => {
  const { scout, finishing } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [
    attempt(22, "first_half", { isGoal: false }), attempt(72, "second_half", { situation: "Penalty", xg: 0.79 }),
  ] });
  const strip = () => {
    const { games, value } = props(page, "MatchStrip");
    const { goals, part } = value(games[0]);
    return [goals, part];
  };
  assert.deepEqual(strip(), [0, 0.2]);
  const verdict = await finishing(page);
  await verdict.fire(byName("Filters"), "onFilter", "penalty");
  assert.deepEqual(strip(), [1, 0.79]);
  await verdict.fire(byName("Filters"), "onFilter", "all");
  assert.deepEqual(strip(), [0, 0.2]);
});

test("the scouting map and intervals use the period and added time, and skip unknown minutes", async (t) => {
  const { scout, finishing } = pages(t, { level: 2 });
  const page = await scout({ ...fixture, shots: [
    attempt(48, "first_half", { minuteAdded: 3 }), attempt(45, "second_half", { isGoal:false }), attempt(null, null, { isGoal:false }),
  ] });
  const { shots, of } = (await finishing(page)).all(byName("Classes")).find(node => node.props.classes[0] === "0–15").props;
  assert.deepEqual(shots.map(of), [2,3,-1]);
  assert.match(page.html(), /45\+3′/);
  assert.doesNotMatch(page.html(), /(?:null|undefined|48)′/);
});

test("the finishing history includes only completed appearances from prior seasons", async (t) => {
  const matches = ["finished","cancelled","awarded","suspended"].map(status => ({
    ...fixture, id:status, status, shots:[attempt(7,"first_half")],
  }));
  const { scout, finishing } = pages(t, { level: 2, history:{ matches, appearances:matches.map(m => ({...row,matchId:m.id})) } });
  const page = await scout({ ...fixture, shots:[attempt(4,"first_half")] });
  const past = props(await finishing(page),"FinishingRun").seasons[0];
  assert.deepEqual(past.games.map(g => g.id), ["finished"]);
});

test("a transfer without the right club is never attributed to the away team", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const page = await scout(fixture, [{ ...row, teamId: "Other" }]);
  assert.ok(!page.has(byName("Finishing")));
});

test("a pass report with no positions from this match does not count it as measured", async (t) => {
  const { scout } = pages(t, { level: 3, passData: { matches: [{ id: fixture.id, passes: [[1, null, 50, 64, 42, 1]] }, { id: "out-of-scope", passes: [[2, 60, 53, 61, 43, 1]] }] } });
  const page = await scout(fixture);
  await page.fire(byName("Segments"), "onChange", "passing");
  assert.ok(!page.has(byName("PlayerPassing")));
});

test("the public replay keeps confirmed goals missing from a partial set of shots", async (t) => {
  const { board } = pages(t, { events: [goal] });
  const page = await board({ ...fixture, shots: [attempt(12, "first_half", { isGoal: false, type: "Miss" })] });
  const controls = () => props(page, "Controls");
  assert.equal(controls().score, "1–0");
  assert.deepEqual(controls().moments.map((event) => [event.kind, event.minute]), [["shot", 12], ["goal", 70]]);
  await React.act(async () => controls().head.go(68));
  assert.equal(controls().score, "0–0");
});

test("a missing opening curve does not reveal the first future point", async (t) => {
  const { board } = pages(t);
  const match = { ...fixture, shots: [attempt(22, "first_half")] };
  const page = await board(match, shotReview(match), { points: [{ minute: 70, home: 0.88, draw: 0.1, away: 0.02 }] });
  await React.act(async () => props(page, "Controls").head.go(0));
  assert.doesNotMatch(render(page.find(byName("Chances"))), /<b>88<\/b>/);
});

test("no shot feed is unknown in scouting, a measured zero stays zero", async (t) => {
  const { scout } = pages(t, { level: 2 });
  const missing = await scout(fixture, [{ ...row, shots: 4 }]);
  const { games, value } = props(missing, "MatchStrip");
  assert.equal(value(games[0]).part, null);
  const known = await scout({ ...fixture, shots: [attempt(12, "first_half", { xg: 0 })] });
  const strip = props(known, "MatchStrip");
  assert.equal(strip.value(strip.games[0]).part, 0);
});

test("the ball visits a shot in extra time only after the previous half's added minutes", async () => {
  const { ballTrack } = await import("../dashboard/frontend/src/services/ball-track.js");
  const actions = [
    { seq: 0, at: 96 * 60, period: 2, kind: "shot", id: "p", side: "home", x: 78, y: 33 },
    { seq: 1, at: 91 * 60, period: 3, kind: "shot", id: "q", side: "home", x: 84, y: 31 },
  ];
  const moments = [{ id: "p", at: 90.6, kind: "shot" }, { id: "q", at: 91, kind: "shot" }];
  const track = ballTrack(actions, moments, 120.6);
  assert.deepEqual(track.legs.filter((leg) => leg.kind === "shot").map((leg) => leg.at), [90.6, 91]);
});

test("the passes count covers measured matches only, and selecting a gap never reports zero passes", async (t) => {
  const match2 = { ...fixture, id: "m_cccccc" };
  const passData = { id, season: "2017/2018", matches: [{ id: fixture.id, passes: [[8, 41, 52, 60, 54, 1]] }] };
  const { scout } = pages(t, { level: 3, passData });
  const page = await scout([fixture, match2], [row, { ...row, matchId: match2.id }]);
  await page.fire(byName("Segments"), "onChange", "passing");
  const strip = props(page, "MatchStrip");
  assert.equal(strip.value(strip.games[0]).part, 1);
  assert.equal(strip.value(strip.games[1]).part, null);
  assert.match(page.html(), />1 match</);
  await page.fire(byName("MatchStrip"), "onChoose", match2.id);
  assert.ok(!page.has(byName("PlayerPassing")));
  assert.doesNotMatch(page.html(), /scout.none/);
});

test("passes from a prior season cannot populate this season's scouting report", async (t) => {
  const passData = { id, season: "2015/2016", matches: [{ id: fixture.id, passes: [[8, 41, 52, 60, 54, 1]] }] };
  const { scout } = pages(t, { level: 3, passData });
  const page = await scout(fixture);
  await page.fire(byName("Segments"), "onChange", "passing");
  assert.ok(!page.has(byName("PlayerPassing")));
});

test("the scouting totals cover only measured games while the match selector keeps every appearance", async (t) => {
  const match2 = { ...fixture, id: "m_cccccc", shots: [attempt(14, "first_half")] };
  const { scout } = pages(t, { level: 2 });
  const page = await scout([fixture, match2], [row, { ...row, matchId: match2.id }]);
  assert.equal(props(page, "MatchStrip").games.length, 2);
  assert.deepEqual(props(page, "Finishing").scope.map((game) => game.id), [match2.id]);
  assert.match(page.html(), />1 match</);
  await page.fire(byName("Segments"), "onChange", "supply");
  assert.deepEqual(props(page, "Supply").scope.map((game) => game.id), [match2.id]);
  await page.fire(byName("MatchStrip"), "onChoose", fixture.id);
  assert.ok(!page.has(byName("Supply")));
  assert.doesNotMatch(page.html(), /scout.none/);
  assert.equal(props(page, "MatchStrip").chosen, fixture.id);
});

test("a paid viewer with no passes in the filtered competition sees the empty state", async (t) => {
  const passData = { id, season: "2017/2018", matches: [{ id: "m_cccccc", passes: [[8, 41, 52, 60, 54, 1]] }] };
  const { scout } = pages(t, { level: 3, passData });
  const page = await scout(fixture);
  await page.fire(byName("Segments"), "onChange", "passing");
  assert.equal(props(page, "Missing").read.value, null);
});

test("the public replay keeps stoppage time distinct from the next period on the timeline and in the highlighted moment", async (t) => {
  const yellow = (minute, period, minute_added) => ({ ...goal, event_type: "yellowcard", minute, period, minute_added });
  const { board } = pages(t, { events: [
    yellow(47, "second_half"), yellow(90, "second_half", 6),
    yellow(107, "extra_first_half"), yellow(123, "extra_second_half"),
  ] });
  const page = await board({ ...fixture, shots: [attempt(47, "first_half")] });
  assert.deepEqual(props(page, "Controls").moments.map((m) => String(minuteOf(m))), ["45+2", "47", "90+6", "105+2", "120+3"]);
  assert.match(render(page.find(byName("Moment"))), /45\+2′/);
});

test("the board requires the linked attempts to match each reliable team total", async (t) => {
  const { board } = pages(t);
  for (const [home, away, reliable, complete] of [
    [1, 0, true, true], [2, 0, false, true], [2, 0, true, false], [0, 1, true, false], [null, 1, true, false],
  ]) {
    const page = await board({
      ...fixture, home: { ...fixture.home, shots: home }, away: { ...fixture.away, shots: away },
      coverage: { shots: true, teamStatsReliable: reliable }, shots: [attempt(18, "first_half")],
    });
    const { shots, framed, box, xg } = props(page, "SoFar").totals.home;
    assert.deepEqual([shots, framed, box, xg], complete ? [1, 1, 1, 0.2] : [null, null, null, null], [home, away, reliable].join());
    assert.equal(props(page, "Controls").score, "1–0");
    assert.equal(props(page, "Xg").coverage.xg, complete);
  }
});
