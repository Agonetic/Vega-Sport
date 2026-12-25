import test from 'node:test';
import assert from 'node:assert/strict';
import { seasonOf } from '../dashboard/frontend/src/services/season.js';

test('June and July are two seasons', () => assert.deepEqual([seasonOf('2026-06-30'), seasonOf('2026-07-01')], ['2025/26', '2026/27']));
