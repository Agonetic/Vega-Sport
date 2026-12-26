const LOCALES = { fr: 'fr-FR', en: 'en-GB' };

export function decimal(value, lang = 'fr', digits = 1) {
  if (value == null || Number.isNaN(value)) return '–';
  return value.toLocaleString(LOCALES[lang] ?? LOCALES.fr, { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
