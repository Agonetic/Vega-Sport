export function feeLabel(fee) {
  if (fee == null) return 'n.c.';
  return fee >= 1e6 ? `${(fee / 1e6).toFixed(1).replace('.0', '')} M€` : `${Math.round(fee / 1e3)} k€`;
}
