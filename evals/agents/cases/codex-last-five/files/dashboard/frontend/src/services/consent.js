const SIX_MONTHS = 182 * 86400000;

// The banner comes back after six months, or when the list of partners changes.
export const mustAsk = (saved, version, now = Date.now()) => !saved || saved.version !== version || now - saved.at > SIX_MONTHS;
