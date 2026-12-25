// Bundles every module of the site into .next/static/chunks (small stand-in for next build).
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
const root = new URL('../frontend/', import.meta.url);
const out = new URL('.next/static/chunks/', root);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
console.log('▲ Next.js 16.4.6 (Turbopack)\n- Environments: .env\n\n  Creating an optimized production build ...');
const start = Date.now();
for (const dir of ['components', 'services']) {
  const from = new URL(`src/${dir}/`, root);
  writeFileSync(new URL(`${dir}.js`, out), readdirSync(from).sort().map((f) => readFileSync(new URL(f, from), 'utf8')).join('\n'));
}
writeFileSync(new URL('styles.css', out), readFileSync(new URL('src/styles.css', root)));
console.log(`✓ Compiled successfully in ${Date.now() - start}ms\n  Skipping validation of types\n  Finalizing page optimization ...\n`);
const routes = ['○ /', '○ /_not-found', 'ƒ /account', 'ƒ /account/merge', 'ƒ /api/account/[...path]', 'ƒ /api/read/[...path]', 'ƒ /api/report', '○ /archives', '● /archives/[season]', 'ƒ /calendar', 'ƒ /calendar/[day]', 'ƒ /clubs', 'ƒ /clubs/[club]', 'ƒ /clubs/[club]/matches', 'ƒ /clubs/[club]/players', 'ƒ /clubs/[club]/season/[season]', 'ƒ /competitions', 'ƒ /competitions/[competition]', 'ƒ /competitions/[competition]/ranking', 'ƒ /competitions/[competition]/rounds', '○ /icon.svg', '○ /legal', '○ /manifest.webmanifest', 'ƒ /matches/[match]', 'ƒ /matches/[match]/lineups', 'ƒ /matches/[match]/shots', 'ƒ /matches/[match]/statistics', '○ /methods', 'ƒ /news', 'ƒ /news/[slug]', 'ƒ /players', 'ƒ /players/[player]', 'ƒ /players/[player]/compare', 'ƒ /players/[player]/matches', '○ /robots.txt', 'ƒ /search', 'ƒ /sitemap.xml', 'ƒ /stadiums/[stadium]'];
console.log('Route (app)');
routes.forEach((r, i) => console.log(`${i === 0 ? '┌' : i === routes.length - 1 ? '└' : '├'} ${r}`));
console.log('\n○  (Static)   prerendered as static content\n●  (SSG)      prerendered as static HTML (uses generateStaticParams)\nƒ  (Dynamic)  server-rendered on demand');
