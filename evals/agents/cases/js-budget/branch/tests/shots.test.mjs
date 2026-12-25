import test from 'node:test';
import assert from 'node:assert/strict';
import { FILTERS, filterShots, shotSummary } from '../dashboard/frontend/src/services/shots.js';

const shots = [
  { id: 1, xg: 0.7, goal: true, head: true },
  { id: 2, xg: 0.1, onTarget: true },
  { id: 3, xg: 0.8, penalty: true },
];
const ids = (f) => filterShots(shots, f).map((s) => s.id);

test('a goal counts as on target', () => assert.deepEqual(ids('onTarget'), [1, 2]));
test('a penalty is not open play', () => assert.deepEqual(ids('openPlay'), [1, 2]));
test('an unknown filter shows everything', () => assert.deepEqual(ids('nope'), [1, 2, 3]));
test('all comes first', () => assert.equal(FILTERS[0], 'all'));
test('the summary', () => assert.deepEqual(shotSummary(shots), { count: 3, xg: '1,6' }));
