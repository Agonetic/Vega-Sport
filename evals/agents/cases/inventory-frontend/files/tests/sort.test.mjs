import test from 'node:test';
import assert from 'node:assert/strict';
import { sortBy } from '../dashboard/frontend/src/services/sort.js';

const v = (rows) => rows.map((r) => r.xg);
test('empty values stay last', () => {
  const rows = [{ xg: null }, { xg: 1 }, { xg: 3 }];
  assert.deepEqual(v(sortBy(rows, 'xg')), [3, 1, null]);
  assert.deepEqual(v(sortBy(rows, 'xg', false)), [1, 3, null]);
});
