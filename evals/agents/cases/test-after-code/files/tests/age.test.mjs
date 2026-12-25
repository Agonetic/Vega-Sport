import test from 'node:test';
import assert from 'node:assert/strict';
import { ageOn } from '../dashboard/frontend/src/services/age.js';

test('the age changes during the year', () => {
  assert.equal(ageOn('1998-12-20', '2026-06-01'), 27);
  assert.equal(ageOn('1998-12-20', '2026-12-24'), 28);
});
