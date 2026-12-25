import test from 'node:test';
import assert from 'node:assert/strict';
import { xgSteps } from '../dashboard/frontend/src/services/xg-race.js';

test('the line runs to the final whistle', () => {
  const m = { minutes: 90, shots: [{ minute: 30, side: 'home', xg: 0.5 }] };
  assert.deepEqual(xgSteps(m, 'home').map((s) => [s.minute, s.xg]), [[0, 0], [30, 0], [30, 0.5], [90, 0.5]]);
});
