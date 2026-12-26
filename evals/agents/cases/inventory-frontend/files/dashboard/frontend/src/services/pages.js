// The numbers under a long list: 1 … 4 5 6 … 20.
export function pageNumbers(page, last) {
  const keep = [1, page - 1, page, page + 1, last].filter((n, i, all) => n >= 1 && n <= last && all.indexOf(n) === i).sort((a, b) => a - b);
  return keep.flatMap((n, i) => (i && n - keep[i - 1] > 1 ? ['…', n] : [n]));
}
