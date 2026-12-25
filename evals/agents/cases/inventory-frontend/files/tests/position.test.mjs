import test from 'node:test';
import assert from 'node:assert/strict';
import { lineOf } from '../dashboard/frontend/src/services/position.js';

test('a wing-back defends', () => assert.equal(lineOf('RWB'), 'D'));
test('an unknown position has no line', () => assert.equal(lineOf('?'), null));
