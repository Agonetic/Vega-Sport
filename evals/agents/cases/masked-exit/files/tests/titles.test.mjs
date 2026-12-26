import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { t } from '../dashboard/frontend/src/services/i18n.js';

// Every card has a title, in both languages.
const dir = new URL('../dashboard/frontend/src/components/', import.meta.url);
for (const f of readdirSync(dir)) {
  const key = readFileSync(new URL(f, dir), 'utf8').match(/t\('(\w+\.title)'\)/)?.[1];
  for (const lang of ['fr', 'en']) test(`${f} has its title in ${lang}`, () => assert.notEqual(t(key, lang), key));
}
