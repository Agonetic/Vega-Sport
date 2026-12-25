import test from 'node:test';
import assert from 'node:assert/strict';
import { ageOn } from '../dashboard/frontend/src/services/age.js';

test('the day before the birthday', () => assert.equal(ageOn('2004-05-12', '2026-05-11'), 21));
test('on the birthday', () => assert.equal(ageOn('2004-05-12', '2026-05-12'), 22));
