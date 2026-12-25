// Rows without a value go last, whatever the direction.
export function sortBy(rows, key, desc = true) {
  return [...rows].sort((a, b) => {
    if (a[key] == null || b[key] == null) return (a[key] == null) - (b[key] == null);
    return desc ? b[key] - a[key] : a[key] - b[key];
  });
}
