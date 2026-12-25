import test from 'node:test';
import assert from 'node:assert/strict';
import { filterShots } from '../dashboard/frontend/src/services/shots.js';

const shots = [
  { id: 1, outcome: 'goal', body: 'head', situation: 'corner' },
  { id: 2, outcome: 'saved', body: 'foot', situation: 'open_play' },
  { id: 3, outcome: 'off', body: 'foot', situation: 'open_play' },
];
const ids = (f) => filterShots(shots, f).map((s) => s.id);
test('a goal is on target', () => assert.deepEqual(ids('onTarget'), [1, 2]));
test('a corner is not open play', () => assert.deepEqual(ids('openPlay'), [2, 3]));
