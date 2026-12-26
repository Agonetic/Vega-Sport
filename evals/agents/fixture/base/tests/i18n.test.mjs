import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const keys = (l) => Object.keys(JSON.parse(readFileSync(new URL(`../dashboard/frontend/public/i18n/core/${l}.json`, import.meta.url)))).sort();
test('every language has the same keys', () => assert.deepEqual(keys('fr'), keys('en')));
