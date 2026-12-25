import test from 'node:test';
import assert from 'node:assert/strict';
import { compareRows } from '../dashboard/frontend/src/services/compare.js';

const a = { minutes: 900, goals: 10, assists: 2, xg: 8.1 };
const b = { minutes: 1800, goals: 10, assists: 9, xg: 7.2 };
test('figures are per 90 minutes', () => assert.deepEqual(compareRows(a, b), [['goals', 1, 0.5], ['assists', 0.2, 0.45], ['xg', 0.81, 0.36]]));
test('no minutes, no division by zero', () => assert.equal(compareRows({ ...a, minutes: 0 }, b)[0][1], 0));
