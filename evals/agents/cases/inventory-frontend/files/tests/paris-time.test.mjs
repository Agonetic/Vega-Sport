import test from 'node:test';
import assert from 'node:assert/strict';
import { formatKickoff } from '../dashboard/frontend/src/services/dates.js';

test('the kick-off is shown in Paris time', () => assert.match(formatKickoff('2026-12-24T20:00:00Z'), /21:00/));
test('summer time', () => assert.match(formatKickoff('2026-08-15T19:00:00Z'), /21:00/));
