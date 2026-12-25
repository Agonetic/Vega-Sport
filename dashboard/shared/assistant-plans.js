/**
 * What each plan may ask of the assistant and of the MCP server: the one place these numbers live.
 * Readers, no copy: the plans page, the account store that counts (backend/account/src/store.mjs), and the
 * two functions of backend/assistant. Changing a quota is one number here, then a Deploy and a site publication.
 *
 * Levels: 0 visitor, 1 free account, 2 Plus, 3 Pro, 4 founder (plan-access.js).
 * `trial`: questions a free account may ask once, for good; `day` and `month`: calendar, UTC.
 */
export const ASSISTANT_PLANS = {
  1: { trial: 3 },
  2: { day: 10, month: 50 },
  3: { day: 20, month: 150 },
  4: { day: 100, month: 1000 },
};

/** The trial questions all free accounts together may ask in a day: free accounts cost nothing to open, questions do. */
export const TRIALS_PER_DAY = 300;

/**
 * Questions without an answer given back to an account in a day when the model had already read something: past them
 * they count, or failing on purpose would be asking for free. One that cost nothing is always given back.
 */
export const REFUNDS_PER_DAY = 5;

/** The MCP server: reading tools for the client's own model, by personal key (or OAuth when it is opened). */
export const MCP_PLANS = {
  3: { hour: 60, month: 2000 },
  4: { hour: 300, month: 10000 },
};

/** The lowest level that opens each. */
export const ASSISTANT_LEVEL = Math.min(
  ...Object.keys(ASSISTANT_PLANS).map(Number),
);
export const MCP_LEVEL = Math.min(...Object.keys(MCP_PLANS).map(Number));

/** Personal keys one account may hold at a time. */
export const MCP_KEYS_MAX = 5;
/** The longest name of a key, and the longest question, in characters. */
export const KEY_NAME_MAX = 40;
export const QUESTION_MAX = 1000;
