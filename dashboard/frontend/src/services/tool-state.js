// What an analysis tool shows, in the address (docs/FAILURE_MODES_TOOLS.md § 7).
// A shape gives each parameter its default: a text, or a number as [default, least, most].

/** The state an address asks for; what is missing or out of bounds is the default. */
export const readState = (shape, params) =>
  Object.fromEntries(
    Object.entries(shape).map(([key, start]) => {
      const raw = params?.get(key);
      if (!Array.isArray(start)) return [key, raw || start];
      const n = raw ? Number(raw) : NaN;
      return [key, n >= start[1] && n <= start[2] ? n : start[0]];
    }),
  );

/** The query with this state in it: defaults are left out, other parameters kept. */
export function writeState(shape, state, search) {
  const params = new URLSearchParams(search);
  for (const [key, start] of Object.entries(shape)) {
    const value = state[key];
    params.delete(key);
    if (value !== (Array.isArray(start) ? start[0] : start) && value !== null)
      params.set(key, value);
  }
  const query = params.toString();
  return query && `?${query}`;
}

/** The query without this tool's settings, once it is left (LK-6). */
export const clearState = (shape, search) =>
  writeState(shape, readState(shape, null), search);
