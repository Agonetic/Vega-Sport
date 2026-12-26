import test from 'node:test';
import assert from 'node:assert/strict';
import { filterRows } from '../dashboard/frontend/src/services/rank-filter.js';

const rows = [{ name: 'A', club: 'Saint-Étienne', position: 'FW' }, { name: 'B', club: 'Lens', position: 'MF' }];
test('accents do not count in the club filter', () => assert.deepEqual(filterRows(rows, { club: 'etienne' }).map((r) => r.name), ['A']));
test('by position', () => assert.deepEqual(filterRows(rows, { position: 'MF' }).map((r) => r.name), ['B']));
