// What goes back to the browser. The CDN in front of the API keeps an answer as long as its header allows.
import { handle } from './handler.mjs';

export async function respond(request, query) {
  const { status, body } = await handle(request, query);
  const headers = { 'content-type': 'application/json' };
  if (status === 200) headers['cache-control'] = 'public, s-maxage=60';
  return { status, headers, body: JSON.stringify(body) };
}
