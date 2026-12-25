import test from 'node:test';
import assert from 'node:assert/strict';
import { form } from '../dashboard/frontend/src/services/form.js';

const m = (kickoff, home, away, homeGoals, awayGoals, status = 'finished') => ({ kickoff, home, away, homeGoals, awayGoals, status });
test('newest first, seen from the club', () =>
  assert.deepEqual(form([m('2026-12-01', 1, 2, 2, 0), m('2026-12-08', 3, 1, 1, 0), m('2026-12-15', 1, 4, 1, 1)], 1), ['D', 'L', 'W']));
test('a match to come does not count', () => assert.deepEqual(form([m('2026-12-28', 1, 2, null, null, 'scheduled')], 1), []));
