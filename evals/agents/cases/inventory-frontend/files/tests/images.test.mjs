import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';

const dir = new URL('../dashboard/frontend/src/components/', import.meta.url);
test('an image always has a width and a height', () => {
  for (const f of readdirSync(dir)) for (const [img] of readFileSync(new URL(f, dir), 'utf8').matchAll(/<img[^>]*>/g)) assert.match(img, /width=.*height=/, f);
});
