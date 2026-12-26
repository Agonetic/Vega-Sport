import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const root = new URL('../dashboard/frontend/', import.meta.url);
const keys = (l) => Object.keys(JSON.parse(readFileSync(new URL(`public/i18n/core/${l}.json`, root)))).sort();

test('every language has the same keys', () => assert.deepEqual(keys('fr'), keys('en')));
test('every text of a component is translated', () => {
  const known = new Set(keys('fr'));
  for (const f of readdirSync(new URL('src/components/', root))) {
    const code = readFileSync(new URL(`src/components/${f}`, root), 'utf8');
    for (const [, key] of code.matchAll(/\bt\('([\w.]+)'/g)) assert.ok(known.has(key), `${f}: ${key}`);
  }
});
