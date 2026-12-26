import test from 'node:test';
import assert from 'node:assert/strict';
import { feeLabel } from '../dashboard/frontend/src/services/fees.js';

test('a missing fee is written n.c.', () => assert.equal(feeLabel(null), 'n.c.'));
test('millions', () => assert.equal(feeLabel(45_000_000), '45 M€'));
