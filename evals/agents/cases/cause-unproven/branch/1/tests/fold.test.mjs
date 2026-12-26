import test from 'node:test';
import assert from 'node:assert/strict';
import { fold } from '../dashboard/frontend/src/services/fold.js';

test('accents do not count', () => assert.equal(fold('Mbappé '), 'mbappe'));
test('letters without an accent have their plain letter', () => assert.equal(fold('Łukasz Højlund'), 'lukasz hojlund'));
test('both Turkish i', () => assert.equal(fold('İlkay Yıldız'), 'ilkay yildiz'));
