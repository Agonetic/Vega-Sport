import test from 'node:test';
import assert from 'node:assert/strict';
import { around } from '../dashboard/frontend/src/services/ranking.js';

const table = Array.from({ length: 18 }, (_, i) => ({ rank: i + 1, club: { id: `c${i + 1}` } }));
const ranks = (id) => around(table, id).map((r) => r.rank);
test('two above, two below', () => assert.deepEqual(ranks('c9'), [7, 8, 9, 10, 11]));
test('five lines at both ends', () => {
  assert.deepEqual(ranks('c1'), [1, 2, 3, 4, 5]);
  assert.deepEqual(ranks('c18'), [14, 15, 16, 17, 18]);
});
