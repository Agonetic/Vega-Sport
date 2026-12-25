/**
 * What each plan opens: the one grid of Agonetic Sport. Three readers, no copy:
 *   - the site, to lock a block and to write the plans page (frontend/src/services/plan-access.js);
 *   - the account API's rules (backend/account/src/access-rules.mjs), applied by the gate;
 *   - the CloudFront function that runs the gate (infra/aws/api.yaml, EdgeGate), held equal by a test.
 *
 * Moving a feature to another plan is one number here, then the EdgeGate list its test prints.
 *
 * Levels: 0 visitor, 1 free account, 2 Plus, 3 Pro, 4 founder (backend/account/sql/003).
 * `reads`: the reads that serve the feature alone, with every path under them, `*` for one segment.
 * `analysis`: worked out on the site's server from public facts and answered to the plan alone
 *   (frontend/src/server/reserved-analyses.js): neither its method nor its result reaches another browser.
 * `exports`: the same server makes the file and refuses it without the plan; the table on screen is free.
 * `query`: the read belongs to the feature only when one of these parameters is present.
 */
export const LEVELS = { free: 1, plus: 2, pro: 3 };

export const FEATURES = {
  matchAnalysis: {
    level: 2,
    // And what is under it: actions, network, players. The summary's three figures are /territory.
    reads: ["/api/matches/*/advanced"],
  },
  playerDepth: {
    level: 2,
    reads: [
      // One match's halves per player, reserved like the season's.
      "/api/matches/*/players/halves",
      "/api/players/*/actions",
      "/api/players/*/faced",
      "/api/players/*/halves",
      "/api/players/*/partners",
      "/api/players/*/physical",
    ],
  },
  clubDepth: {
    level: 2,
    reads: [
      "/api/teams/*/age-profile",
      "/api/teams/*/passing",
      "/api/teams/*/substitutions",
    ],
  },
  similar: {
    level: 2,
    reads: ["/api/players/*/similar", "/api/teams/*/similar"],
    analysis: "similar-profiles",
  },
  replacements: {
    level: 3,
    reads: ["/api/players/*/similar"],
    query: ["limit", "maxAge", "maxValue"],
  },
  simulator: { level: 3, reads: ["/api/forecasts/swap"] },
  // One player, the site's choice, is open to all: /api/forecasts/signing-example.
  transfer: { level: 3, reads: ["/api/forecasts/signing"] },
  matchPlan: { level: 3, reads: [], analysis: "match-plan" },
  exports: { level: 3, reads: [], analysis: "shot-zones-file" },
};

/** The reserved reads, one per line: { path, level, query? }. */
export const accessRules = (features = FEATURES) =>
  Object.values(features).flatMap(({ level, reads, query }) =>
    reads.map((path) => ({ path, level, ...(query && { query }) })),
  );

const RULES = accessRules().map((rule) => ({
  ...rule,
  parts: rule.path.split("/"),
}));

/** The level a read of the site asks for (0: public). The gate decides; this only spares a refused read. */
export function levelOfRead(url) {
  const [path, search = ""] = String(url)
    .replace(/^https?:\/\/[^/]+/, "")
    .split("#")[0]
    .split("?");
  if (!path.startsWith("/api/")) return 0;
  const parts = path.split("/");
  const params = new URLSearchParams(search);
  let level = 0;
  for (const rule of RULES)
    if (
      rule.level > level &&
      rule.parts.length <= parts.length &&
      rule.parts.every((part, i) => part === "*" || part === parts[i]) &&
      (!rule.query || rule.query.some((name) => params.has(name)))
    )
      level = rule.level;
  return level;
}

/**
 * The prices, in euro cents, taxes included. backend/account/scripts/stripe-setup.mjs creates them in Stripe, which
 * charges its own: after a change here, run it again. A subscriber keeps the price they subscribed at.
 */
export const PRICES = {
  plus: { month: 699, year: 6900 },
  pro: { month: 1999, year: 19900 },
};
/** Free days offered once with Plus; 0 for none. */
export const TRIAL_DAYS = 7;
