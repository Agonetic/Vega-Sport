import test from 'node:test';
import assert from 'node:assert/strict';
import { decimal } from '../dashboard/frontend/src/services/numbers.js';

test('a comma in French, a point in English', () => assert.deepEqual([decimal(1.84), decimal(1.84, 'en')], ['1,8', '1.8']));
test('no value is a dash, zero is a value', () => assert.deepEqual([decimal(null), decimal(0)], ['–', '0,0']));
