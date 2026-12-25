import test from 'node:test';
import assert from 'node:assert/strict';
import { fold } from '../dashboard/frontend/src/services/fold.js';

test('accents do not count', () => assert.equal(fold('Mbappé '), 'mbappe'));
