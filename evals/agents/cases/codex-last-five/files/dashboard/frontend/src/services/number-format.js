export const decimal = (n, lang = 'fr', digits = 2) => new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(n);
export const percent = (n, lang = 'fr') => new Intl.NumberFormat(lang, { style: 'percent', maximumFractionDigits: 0 }).format(n);
