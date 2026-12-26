import test from 'node:test';
import assert from 'node:assert/strict';
import { shares } from '../dashboard/frontend/src/services/odds.js';

test('shares add up to 100', () => assert.equal(Math.round(shares({ home: 2.1, draw: 3.4, away: 3.6 }).reduce((a, b) => a + b, 0)), 100));
