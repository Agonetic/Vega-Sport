import test from 'node:test';
import assert from 'node:assert/strict';
import { byDay } from '../dashboard/frontend/src/services/calendar-week.js';

test('seven columns, also without a match', () => assert.equal(byDay([], '2026-12-21T12:00:00Z').length, 7));
