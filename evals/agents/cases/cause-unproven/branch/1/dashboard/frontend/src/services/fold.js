// Letters that carry no accent to remove, and the one typed on a plain keyboard.
const PLAIN = { ł: 'l', ø: 'o', đ: 'd', ı: 'i', ß: 'ss', æ: 'ae', œ: 'oe' };

// Lower case, no accents: « Mbappé » and « mbappe » are the same search, « Yıldız » and « yildiz » too.
// Read letter by letter, so that İ (an i and its dot) stays one letter.
export const fold = (s) =>
  [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(s.toLowerCase().trim())]
    .map(({ segment }) => PLAIN[segment] ?? segment.normalize('NFD').replace(/\p{M}/gu, ''))
    .join('');
