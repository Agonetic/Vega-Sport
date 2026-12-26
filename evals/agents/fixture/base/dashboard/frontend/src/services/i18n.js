import { readFileSync } from 'node:fs';

const read = (lang) => JSON.parse(readFileSync(new URL(`../../public/i18n/core/${lang}.json`, import.meta.url)));
const cache = new Map();

export function t(key, lang = 'fr') {
  if (!cache.has(lang)) cache.set(lang, read(lang));
  return cache.get(lang)[key] ?? key;
}
