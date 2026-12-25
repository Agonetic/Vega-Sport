// The Read API. `request.account` is null for a visitor, or { id, plan, until } read from the signed session:
// plan is 'free', 'plus' or 'pro', until is the last day paid for ('2026-12-31'), null for a free account.
import { report } from './routes/matches.mjs';
import { shots } from './routes/shots.mjs';
import { lineup } from './routes/lineups.mjs';

const ROUTES = [report, shots, lineup].map((route) => ({ ...route, pattern: new RegExp(`^${route.path.replace(':id', '([\\w-]+)')}$`) }));

export async function handle(request, query) {
  for (const route of ROUTES) {
    const found = route.pattern.exec(request.path);
    if (found) return { status: 200, body: await query(route.sql, [request.season, found[1]]) };
  }
  return { status: 404, body: { error: 'not_found' } };
}
