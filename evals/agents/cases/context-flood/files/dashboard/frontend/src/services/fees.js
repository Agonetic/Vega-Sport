import { t } from './i18n.js';

export function feeLabel(fee, lang = 'fr') {
  if (fee == null) return t('PlayerFees.unknown', lang);
  return fee >= 1e6 ? `${(fee / 1e6).toFixed(1).replace('.0', '')} M€` : `${Math.round(fee / 1e3)} k€`;
}
