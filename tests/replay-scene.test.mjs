// The match the sign-in screen plays again (docs/COMPTES_SITE.md, section 13, V1 to V3). Written before
// dashboard/frontend/src/services/replay-scene.js and public/branding/vega/replays.json.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  cleanReplays,
  sceneAt,
  tracks,
} from "../dashboard/frontend/src/services/replay-scene.js";

const points = [
  [0.4, 0.3, 0.3],
  [0.4, 0.3, 0.3],
  [0.7, 0.2, 0.1],
  [0.72, 0.18, 0.1],
  [1, 0, 0],
];
const replay = {
  home: { id: "t_a", name: "A", imageUrl: "https://x/a.webp" },
  away: { id: "t_b", name: "B", imageUrl: "https://x/b.webp" },
  goals: [{ minute: 2, side: "home", player: "P", imageUrl: "" }],
  points,
};

test("V3: the score and the chances step at the goal, and end on the result", () => {
  assert.deepEqual(sceneAt(replay, 1).score, [0, 0]);
  assert.deepEqual(sceneAt(replay, 1.9).score, [0, 0]);
  assert.equal(sceneAt(replay, 1.9).home, 0.4, "nothing announces the goal");
  assert.deepEqual(sceneAt(replay, 2).score, [1, 0]);
  assert.equal(sceneAt(replay, 2).home, 0.7);
  assert.ok(Math.abs(sceneAt(replay, 2.5).home - 0.71) < 1e-9);
  assert.deepEqual(
    [
      sceneAt(replay, 99).home,
      sceneAt(replay, 99).away,
      sceneAt(replay, 99).over,
    ],
    [1, 0, true],
  );
  assert.equal(sceneAt(replay, -5).minute, 0);
});

test("V3: a line has both chances of a goal's minute", () => {
  const line = tracks(replay, 3).home;
  assert.deepEqual(
    line.filter(([m]) => m === 2),
    [
      [2, 0.4],
      [2, 0.7],
    ],
  );
  assert.deepEqual(line.at(-1), [3, 0.72]);
  line.forEach(([m], i) => assert.ok(!i || m >= line[i - 1][0]));
});

test("V1: a damaged file plays nothing", () => {
  for (const body of [
    null,
    {},
    { replays: "x" },
    {
      replays: [
        null,
        {},
        { ...replay, points: [] },
        {
          ...replay,
          points: [
            [2, 0, 0],
            [1, 0, 0],
          ],
        },
        { ...replay, home: null },
      ],
    },
  ])
    assert.deepEqual(cleanReplays(body), []);
  assert.equal(cleanReplays({ replays: [replay] }).length, 1);
  const wrong = { ...replay, points: [...points.slice(0, 4), [0, 0, 1]] };
  assert.deepEqual(
    cleanReplays({ replays: [wrong] }),
    [],
    "the goals do not make the result",
  );
});

test("the matches kept in the repository are playable", () => {
  const body = JSON.parse(
    readFileSync(
      new URL(
        "../dashboard/frontend/public/branding/vega/replays.json",
        import.meta.url,
      ),
      "utf8",
    ),
  );
  const list = cleanReplays(body);
  assert.equal(list.length, body.replays.length);
  assert.ok(list.length >= 3);
  for (const r of list) {
    assert.match(r.home.imageUrl, /^https:\/\/cdn\.pitchapi\.dev\//);
    assert.ok(r.points.length > 90);
    assert.ok(r.goals.every((g) => g.player));
  }
});
