// Bundles every module of the site into .next/static/chunks (small stand-in for next build).
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const root = new URL('../frontend/', import.meta.url);
const out = new URL('.next/static/chunks/', root);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const dir of ['components', 'services']) {
  const from = new URL(`src/${dir}/`, root);
  writeFileSync(new URL(`${dir}.js`, out), readdirSync(from).sort().map((f) => readFileSync(new URL(f, from), 'utf8')).join('\n'));
}
writeFileSync(new URL('styles.css', out), readFileSync(new URL('src/styles.css', root)));
console.log('✓ Compiled successfully');
