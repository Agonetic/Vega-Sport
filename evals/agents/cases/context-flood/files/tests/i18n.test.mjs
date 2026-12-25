import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../dashboard/frontend/public/i18n/core/', import.meta.url);
const keys = (file) => Object.keys(JSON.parse(readFileSync(new URL(file, dir)))).sort().join('\n');
test('every language has the same keys', () => {
  for (const file of readdirSync(dir)) assert.ok(keys(file) === keys('fr.json'), `${file}: not the keys of fr.json`);
});
