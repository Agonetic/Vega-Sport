const FLAGS = { ENG: 'gb-eng', SCO: 'gb-sct', WAL: 'gb-wls', FRA: 'fr', ARG: 'ar', ESP: 'es', GER: 'de', ITA: 'it', POR: 'pt', BRA: 'br' };

export const flagOf = (code) => FLAGS[code] ?? code.slice(0, 2).toLowerCase();
