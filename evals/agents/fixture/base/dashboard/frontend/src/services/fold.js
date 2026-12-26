// Lower case, no accents: « Mbappé » and « mbappe » are the same search.
export const fold = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
