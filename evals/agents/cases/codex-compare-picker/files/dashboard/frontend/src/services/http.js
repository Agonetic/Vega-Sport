export async function getJson(path, params = {}) {
  const r = await fetch(`${path}?${new URLSearchParams(params)}`);
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return r.json();
}
