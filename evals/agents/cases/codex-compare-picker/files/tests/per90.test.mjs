import test from 'node:test';
import assert from 'node:assert/strict';
import { per90, ranked } from '../dashboard/frontend/src/services/per90.js';
import { minutesShare } from '../dashboard/frontend/src/services/minutes-share.js';

test('per 90 minutes', () => assert.equal(per90(10, 1800), 0.5));
test('under 900 minutes nobody is ranked', () => assert.equal(ranked({ minutes: 899 }), false));
test('share of the minutes', () => assert.equal(minutesShare({ minutes: 90 }, [{ status: 'finished', minutes: 90 }, { status: 'finished', minutes: 90 }, { status: 'scheduled' }]), 0.5));
