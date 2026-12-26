import test from 'node:test';
import assert from 'node:assert/strict';
import { sortTable } from '../dashboard/frontend/src/services/standings.js';
import { zoneOf } from '../dashboard/frontend/src/services/zones.js';

test('goal difference separates equal points', () => {
  const rows = [{ points: 3, goals_for: 1, goals_against: 0 }, { points: 3, goals_for: 3, goals_against: 0 }];
  assert.equal(sortTable(rows)[0].goals_for, 3);
});
test('the edge of the table', () => assert.equal(zoneOf(17, [{ from: 16, to: 18, kind: 'relegation' }]), 'relegation'));
