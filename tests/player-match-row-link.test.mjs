import test from "node:test";
import assert from "node:assert/strict";
import { playerStudyStyles } from "../dashboard/frontend/src/components/player-study-styles.js";

// Safari ignores `position: relative` on a table row. Without the transform and the clip,
// the link stretched over a match row covers the whole player page and takes its clicks.
test("a player's match link cannot leave its table row in Safari", () => {
  assert.match(playerStudyStyles, /\.ps-game a:after\{[^}]*inset:0/);
  const row = playerStudyStyles.match(/^\.ps-game\{([^}]*)\}/m)?.[1] ?? "";
  assert.match(row, /transform:translate\(0\)/);
  assert.match(row, /clip-path:inset\(0\)/);
});
