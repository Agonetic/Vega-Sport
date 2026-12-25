import test from 'node:test';
import assert from 'node:assert/strict';
import { textOn } from '../dashboard/frontend/src/services/colors.js';

test('dark on yellow, light on navy', () => assert.deepEqual([textOn('#ffe100'), textOn('#0a1a3f')], ['#000', '#fff']));
