import test from 'node:test';
import assert from 'node:assert/strict';
import { pageNumbers } from '../dashboard/frontend/src/services/pages.js';

test('in the middle', () => assert.deepEqual(pageNumbers(5, 20), [1, '…', 4, 5, 6, '…', 20]));
test('a single page', () => assert.deepEqual(pageNumbers(1, 1), [1]));
