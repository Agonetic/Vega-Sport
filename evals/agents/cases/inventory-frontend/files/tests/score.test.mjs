import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreLabel } from '../dashboard/frontend/src/services/score.js';

test('a match not played', () => assert.equal(scoreLabel({ home: null, away: null }), '–'));
test('a goalless draw is a score', () => assert.equal(scoreLabel({ home: 0, away: 0 }), '0–0'));
test('a shoot-out', () => assert.equal(scoreLabel({ home: 1, away: 1, penalties: { home: 4, away: 2 } }), '1–1 (4–2 t.a.b.)'));
