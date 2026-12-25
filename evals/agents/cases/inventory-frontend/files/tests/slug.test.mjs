import test from 'node:test';
import assert from 'node:assert/strict';
import { slug } from '../dashboard/frontend/src/services/slug.js';

test('the address of a club', () => assert.equal(slug('AS Saint-Étienne', 42), 'as-saint-etienne-42'));
