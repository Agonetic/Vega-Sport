import test from 'node:test';
import assert from 'node:assert/strict';
import { toMetres } from '../dashboard/frontend/src/services/pitch.js';

test('the centre stays the centre', () => assert.deepEqual(toMetres({ x: 50, y: 50 }, true), toMetres({ x: 50, y: 50 })));
test('a corner', () => assert.deepEqual(toMetres({ x: 100, y: 0 }), { x: 105, y: 0 }));
