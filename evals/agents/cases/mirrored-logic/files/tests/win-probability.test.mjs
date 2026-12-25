import test from 'node:test';
import assert from 'node:assert/strict';
import { winProbabilityPoints } from '../dashboard/frontend/src/services/win-probability.js';

const match = { minutes: 90, forecast: [{ minute: 0, home: 0.5 }, { minute: 45, home: 0.25 }, { minute: 90, home: 1 }] };

test('the curve goes from one edge to the other', () => {
  assert.deepEqual(winProbabilityPoints(match, 600, 100).map((p) => [p.x, p.y]), [[0, 50], [300, 75], [600, 0]]);
});
