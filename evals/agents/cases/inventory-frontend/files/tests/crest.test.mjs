import test from 'node:test';
import assert from 'node:assert/strict';
import { crestUrl } from '../dashboard/frontend/src/services/crests.js';

test('a club without a crest gets the placeholder', () => assert.equal(crestUrl(null), '/crest-placeholder.svg'));
