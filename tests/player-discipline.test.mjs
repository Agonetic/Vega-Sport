import test from "node:test";
import assert from "node:assert/strict";
import {
  summarizeDiscipline,
  loadDisciplineByMatch,
} from "../dashboard/frontend/src/services/player-discipline.js";
test("paired dismissal is not counted as direct red; unknown matches remain uncovered", () => {
  const event = (kind, minute) => ({
    event_type: kind,
    minute,
    period: "SecondHalf",
    player: { id: "p" },
  });
  const d = summarizeDiscipline("p", [
    {
      events: [
        event("yellowcard", 10),
        event("secondyellow", 60),
        event("redcard", 60),
        event("redcard", 80),
      ],
    },
    null,
  ]);
  assert.deepEqual(d, {
    yellow: 1,
    secondYellow: 1,
    directRed: 1,
    covered: 1,
    total: 2,
  });
});

test("an in-flight match endpoint does not become a missing result", async () => {
  const client = {
    payloads: new Map([["m_000001:events", { loading: true }]]),
    async ensureEndpoint() {},
    async request(path) {
      assert.equal(path, "matches/m_000001/events");
      return {
        data: { events: [{ event_type: "yellowcard", player: { id: "p" } }] },
      };
    },
  };
  const byMatch = await loadDisciplineByMatch(
    client,
    [{ id: "m_000001" }],
    "p",
  );
  assert.deepEqual(byMatch.get("m_000001"), {
    yellow: 1,
    secondYellow: 0,
    directRed: 0,
  });
});
