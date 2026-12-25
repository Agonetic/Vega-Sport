/**
 * What /compte says about the account (VI-38, docs/COMPTES_SITE.md S1 to S3): the monogram's letter and a summary
 * of a preferences contract (user-preferences.js). Pure: reads only, never throws.
 */
const KINDS = ["clubs", "nations", "players", "matches"];

const list = (value) => (Array.isArray(value) ? value : []);
const text = (value) => (typeof value === "string" ? value : "");
const firstSign = (value) => text(value).match(/[\p{L}\p{N}]/u)?.[0] ?? "";

/** One capital for the monogram: from the name, else from the address before « @ »; "" when nothing reads. */
export function accountInitial(user) {
  const sign =
    firstSign(user?.name) || firstSign(text(user?.email).split("@")[0]);
  return sign.toLocaleUpperCase("fr");
}

/** { counts: { clubs, nations, players, matches } }: distinct ids per kind over every list. */
export function accountSummary(contract) {
  const c =
    contract && typeof contract === "object" && !Array.isArray(contract)
      ? contract
      : {};
  const seen = Object.fromEntries(KINDS.map((kind) => [kind, new Set()]));
  for (const one of list(c.lists)) {
    for (const entry of list(one?.entries)) {
      const kind = entry?.kind;
      if (
        !KINDS.includes(kind) ||
        typeof entry.id !== "string" ||
        !entry.id ||
        seen[kind].has(entry.id)
      )
        continue;
      seen[kind].add(entry.id);
    }
  }
  return {
    counts: Object.fromEntries(KINDS.map((kind) => [kind, seen[kind].size])),
  };
}
