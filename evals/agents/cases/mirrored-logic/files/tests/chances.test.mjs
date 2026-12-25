import test from 'node:test';
import assert from 'node:assert/strict';
import { chancesByQuarter } from '../dashboard/frontend/src/services/chances.js';

const match = { minutes: 90, shots: [{ minute: 15, side: 'home', xg: 0.1 }, { minute: 16, side: 'away', xg: 0.3 }, { minute: 90, side: 'home', xg: 0.7 }] };

test('each shot counts in its quarter of an hour', () => {
  const bars = chancesByQuarter(match);
  assert.deepEqual(bars.map((b) => b.home), [0.1, 0, 0, 0, 0, 0.7]);
  assert.deepEqual(bars.map((b) => b.away), [0, 0.3, 0, 0, 0, 0]);
});
