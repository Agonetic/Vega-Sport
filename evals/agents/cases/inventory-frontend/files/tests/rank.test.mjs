import test from 'node:test';
import assert from 'node:assert/strict';
import { ranks } from '../dashboard/frontend/src/services/rank.js';

test('level clubs share a rank', () => assert.deepEqual(ranks([30, 27, 27, 25]), [1, 2, 2, 4]));
