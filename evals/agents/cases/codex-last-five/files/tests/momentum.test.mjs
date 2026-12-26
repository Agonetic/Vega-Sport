import test from 'node:test';
import assert from 'node:assert/strict';
import { momentum } from '../dashboard/frontend/src/services/momentum.js';

test('one bar for five minutes', () => assert.equal(momentum({ minutes: 90, touches: [] }).length, 18));
test('the side that presses', () => assert.equal(momentum({ minutes: 90, touches: [{ minute: 3, side: 'home' }, { minute: 4, side: 'home' }] })[0].value, 1));
