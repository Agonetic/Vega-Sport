// The end of a match, its rules (docs/audits/2026-12-26/FAILURE_MODES_FINAL_WHISTLE.md; the numbers in the names):
// what is still awaited from the base, and whether the feed shows what the final page would lose. The page itself:
// match-final-page.test.mjs.
import assert from "node:assert/strict";
import test from "node:test";
import { src } from "./support/render-component.mjs";

const { isSettled, eventsAhead, feedAhead, feedAfterResult, heldFeed } = await src("services/match-final.js");
const { isFull } = await src("services/remote-match.js");
const { liveRunning } = await src("services/match-live.js");

const KICKOFF = Date.parse("2026-12-26T19:00:00Z"), HOUR = 3600_000;
const match = (more) => ({
  id: "m_aaaaaa", status: "finished", timeUtc: "2026-12-26T19:00:00Z", stats: [],
  home: { id: "t_h", score: 2 }, away: { id: "t_a", score: 1 }, ...more,
});
const STATS = [{ teamId: "t_h", totalShots: 9 }, { teamId: "t_a", totalShots: 4 }];
const feed = (more) => ({
  match: "m_aaaaaa", status: "finished", score: { home: 2, away: 1 }, events: [{ seq: 1, type: "goal" }], stats: STATS,
  families: { score: "core", events: "live", stats: "live" }, ...more,
});
const stats = [{ key: "totalShots", home: 9, away: 4 }];

test("FW1 FW3 a finished match is settled with its statistics, not with its score", () => {
  assert.equal(isSettled(match(), KICKOFF + 2 * HOUR), false);
  assert.equal(isSettled(match({ stats }), KICKOFF + 2 * HOUR), true);
  assert.equal(isSettled(match({ status: "in_play", stats }), KICKOFF + 2 * HOUR), false);
  assert.deepEqual([isFull(match()), isFull(match({ stats })), isFull(match({ status: "in_play", stats })), isFull(null)], [false, true, false, false]);
});

test("FW2 the statistics first: still awaited while the feed keeps the events", () => {
  assert.equal(isSettled(match({ stats }), KICKOFF + 2 * HOUR, { eventsDue: true }), false);
  assert.equal(eventsAhead(feed()), true);
  assert.equal(eventsAhead(feed({ families: { score: "core", events: "core", stats: "live" } })), false);
  assert.equal(eventsAhead(feed({ events: [] })), false, "nil–nil without a card: nothing to lose");
  assert.equal(eventsAhead(null), false);
});

test("FW12 the live window over (4.5 h after the kick-off), nothing is awaited", () => {
  assert.equal(isSettled(match(), KICKOFF + 4.4 * HOUR), false);
  assert.equal(isSettled(match(), KICKOFF + 4.6 * HOUR), true);
  assert.equal(isSettled(match({ stats }), KICKOFF + 4.6 * HOUR, { eventsDue: true }), true);
  assert.equal(isSettled(match({ timeUtc: null }), KICKOFF), true, "a kick-off that is not known");
});

test("FW8 abandoned, postponed, cancelled, awarded: settled as before, unless the summary is empty", () => {
  for (const status of ["abandoned", "postponed", "canceled", "awarded"]) {
    assert.equal(isSettled(match({ status }), KICKOFF + 2 * HOUR), true, status);
    assert.equal(isSettled(match({ status, summaryState: "pending" }), KICKOFF + 2 * HOUR), false, status);
    assert.equal(feedAhead(feed({ status: "abandoned" }), match({ status })), false);
  }
});

test("FW4 FW5 the feed is ahead only of what the base lacks", () => {
  assert.equal(feedAhead(feed(), match()), true);
  assert.equal(feedAhead(feed({ events: [] }), match()), true, "its statistics alone");
  assert.equal(feedAhead(feed({ stats: [] }), match()), true, "its events alone");
  assert.equal(feedAhead(feed({ events: [], stats: [] }), match()), false);
  const told = { score: "core", events: "core", stats: "core" };
  assert.equal(feedAhead(feed({ families: told }), match()), true, "told that they are in the base, not read yet");
  assert.equal(feedAhead(feed({ families: told }), match({ stats })), false);
  assert.equal(feedAhead(feed({ status: "in_play" }), match()), false);
  assert.equal(feedAhead(null, match()), false);
});

test("FW7 a late feed never replaces the base's result", () => {
  assert.equal(feedAfterResult(feed({ status: "in_play" }), match()), null);
  const corrected = feedAfterResult(feed({ score: { home: 2, away: 2 }, families: { score: "live", events: "live", stats: "live" } }), match());
  assert.deepEqual([corrected.score, corrected.families.score, corrected.families.events], [{ home: 2, away: 1 }, "core", "live"]);
  const told = feedAfterResult(feed({ score: { home: 2, away: 2 } }), match());
  assert.deepEqual(told.score, { home: 2, away: 1 }, "FW14 corrected in the base since the feed was told");
  const agreed = feed();
  assert.equal(feedAfterResult(agreed, match()), agreed);
  const same = feed({ status: "in_play" });
  assert.equal(feedAfterResult(same, match({ status: "in_play" })), same, "no result yet: the feed runs the page");
  assert.equal(feedAfterResult(same, match({ summaryState: "pending" })), same, "a summary without anything: as before");
  assert.equal(feedAfterResult(null, match()), null);
});

test("FW1 while its blocks stay, the feed runs the page as at the whistle", () => {
  const held = heldFeed(feed({ families: { score: "core", events: "core", stats: "live" } }));
  assert.equal(liveRunning(held), true);
  assert.deepEqual(held.families, { score: "live", events: "live", stats: "live" });
});

test("FW11 a detail that the match did not have is asked again once the match is over; what it had is kept", async () => {
  const { FootballDataClient } = await src("services/football-client.js");
  const asked = [], client = new FootballDataClient({ data: {}, manifest: { publicationVersion: "1" } });
  client.endpointResponse = async (match, section) => {
    asked.push(`${match.id}:${section}`);
    if (section === "lineups" || asked.length > 3) return { data: { section }, source: "api" };
    throw Object.assign(new Error("HTTP 404"), { status: 404, code: "NOT_COLLECTED" });
  };
  for (const [id, section] of [["m_aaaaaa", "events"], ["m_aaaaaa", "lineups"], ["m_aaaaab", "events"], ["m_aaaaaa", "events"]])
    await client.ensureEndpoint({ id }, section);
  assert.deepEqual(asked, ["m_aaaaaa:events", "m_aaaaaa:lineups", "m_aaaaab:events"], "asked again, it would say the same");
  client.forgetAbsent("m_aaaaaa");
  assert.deepEqual([...client.payloads.keys()], ["m_aaaaaa:lineups", "m_aaaaab:events"]);
  assert.deepEqual((await client.ensureEndpoint({ id: "m_aaaaaa" }, "events")).data, { section: "events" });
});
