import test from 'node:test';
import assert from 'node:assert/strict';
import { dayKey } from '../dashboard/frontend/src/services/dates.js';

test('a match after midnight in Paris belongs to the next day', () => assert.equal(dayKey('2026-12-24T23:30:00Z'), '2026-12-25'));
