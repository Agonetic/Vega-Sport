import test from 'node:test';
import assert from 'node:assert/strict';
import { shareCard } from '../dashboard/frontend/src/services/share.js';

const match = { home: { id: 85, name: 'Paris' }, away: { id: 91, name: 'Lens' }, kickoff: '2026-12-26T20:00:00Z' };
test('the card names both clubs', () => assert.equal(shareCard(match).title, 'Paris – Lens'));
