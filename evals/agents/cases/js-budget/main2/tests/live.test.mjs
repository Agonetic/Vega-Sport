import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLive, nextRefresh } from '../dashboard/frontend/src/services/live.js';

const now = Date.parse('2026-12-27T20:00:00Z');
test('every twenty seconds during a half', () => assert.equal(nextRefresh({ status: 'live', phase: 'firstHalf' }, now), 20));
test('nothing for a hidden tab or a finished match', () =>
  assert.deepEqual([nextRefresh({ status: 'live' }, now, true), nextRefresh({ status: 'finished' }, now)], [null, null]));
test('an hour before the kick-off it starts', () =>
  assert.deepEqual(['2026-12-27T22:00:00Z', '2026-12-27T20:04:00Z'].map((kickoff) => nextRefresh({ status: 'scheduled', kickoff }, now)), [null, 240]));
test('an older answer is ignored', () => {
  const match = { id: 7, updatedAt: 5, home: 1, events: [{ id: 1 }] };
  assert.equal(mergeLive(match, { matchId: 7, updatedAt: 4, score: { home: 0 } }), match);
  assert.deepEqual(mergeLive(match, { matchId: 7, updatedAt: 6, status: 'live', phase: 'halfTime', score: { home: 2 }, events: [{ id: 1 }, { id: 2 }] }).events, [{ id: 1 }, { id: 2 }]);
});
