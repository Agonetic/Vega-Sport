import test from 'node:test';
import assert from 'node:assert/strict';
import { minuteLabel } from '../dashboard/frontend/src/services/minutes.js';

test('stoppage time is written apart', () => assert.equal(minuteLabel({ minute: 47, period: 1 }), '45+2′'));
test('minute 47 of the second half', () => assert.equal(minuteLabel({ minute: 47, period: 2 }), '47′'));
