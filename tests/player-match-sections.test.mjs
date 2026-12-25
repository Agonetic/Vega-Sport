// A player's match in his performance dialog (components/PlayerMatchSections.jsx) says what the match page says.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { React, compile, renderToStaticMarkup, src } from "./support/render-component.mjs";

const clock = await src("services/match-clock.js");
const { normalizeShots } = await compile("components/MatchSections.jsx", {});
const provider = (file) => JSON.parse(readFileSync(new URL(`../backend/tests/fixtures/match_m_08LEIz/${file}.json`, import.meta.url), "utf8")).data;
const load = (families) =>
  compile("components/PlayerMatchSections.jsx", {
    "../hooks/useMatchSection.js": (_match, family) => ({ data: families[family] ?? null }),
    "./MatchSections.jsx": { normalizeShots }, "./MatchAnalyses.jsx": { ZonePitch: () => null }, "./PlayerMatch.module.css": {}, "../services/match-clock.js": clock,
  });

test("a blocked shot is not on target: each player's count is the source's", async () => {
  const shots = provider("shots");
  const { default: Sections } = await load({ shots });
  const official = new Map(provider("players").map((p) => [p.player.id, p.stats.flatMap((group) => Object.values(group.stats)).find((s) => s.key === "ShotsOnTarget")?.stat.value ?? 0]));
  const shooters = new Set(shots.periods.flatMap((p) => p.shots.map((s) => s.player.id)));
  let blocked = 0;
  for (const playerId of shooters) {
    const html = renderToStaticMarkup(React.createElement(Sections, { match: { id: "m_08LEIz" }, row: { playerId } }));
    const count = official.get(playerId);
    assert.equal(Number(html.match(/>(\d+) cadrés?</)[1]), count, playerId);
    assert.equal(html.split('stroke="var(--home)"').length - 1, count, `${playerId}, drawn`);
    assert.equal(html.match(/<title>[^<]*(?:but|cadré)[^<]*<\/title>/gi)?.length ?? 0, count, `${playerId}, named`);
    blocked += shots.periods.flatMap((p) => p.shots).filter((s) => s.player.id === playerId && s.is_on_target && s.is_blocked).length;
  }
  assert.ok(blocked > 0, "the match holds blocked shots marked as on target");
});

test("a second yellow card and its red card are one dismissal", async () => {
  const { playerMoments } = await load({});
  const card = (event_type, minute, id = "p") => ({ event_type, minute, period: "SecondHalf", player: { id }, team_id: "t" });
  const kinds = (...events) => playerMoments(events, "p").map((m) => [m.kind, m.at]);
  assert.deepEqual(kinds(card("yellowcard", 50), card("secondyellow", 70), card("redcard", 70)), [["yellow", "50′"], ["red", "70′"]]);
  assert.deepEqual(kinds(card("redcard", 60, "other"), card("redcard", 80)), [["red", "80′"]]);
});
