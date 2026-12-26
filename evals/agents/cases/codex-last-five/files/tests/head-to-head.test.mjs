import test from 'node:test';
import assert from 'node:assert/strict';
import { record } from '../dashboard/frontend/src/services/head-to-head.js';

test('seen from the first club, at home and away', () => {
  assert.deepEqual(record([{ home: { id: 'a' }, score: [1, 0] }, { home: { id: 'b' }, score: [2, 2] }, { home: { id: 'b' }, score: [3, 0] }], 'a'), { won: 1, drawn: 1, lost: 1 });
});
