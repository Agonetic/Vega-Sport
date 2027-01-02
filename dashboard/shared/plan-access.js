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
 * `list`: kept by the site's server, which answers to the plan alone (frontend/src/server/kept-list.js).
 * `from`: worked out in the page from the reads of another feature, which refuses them below its own plan.
 * `weekly`: a free account opens it on one match a week, which its pass names (backend/account/src/gate.mjs).
 * `exports`: the same server makes the file and refuses it without the plan; the table on screen is free.
 * `query`: the read belongs to the feature only when one of these parameters is present. `depth`: the same read is public
 *   without it, on the main figures alone, and the read API gives the rest with `depth=full` (docs/COMPTES_SITE.md section 16).
 * `free`: until which second everyone opens it, without an account; from there on its plan alone, by itself.
 */
export const LEVELS = { free: 1, plus: 2, pro: 3 };

export const FEATURES = {
  matchAnalysis: {
    level: 2,
    weekly: true,
    // And what is under it: actions, network, players. The summary's three figures are /territory.
    reads: ["/api/matches/*/advanced"],
  },
  // Before a match: where each side attacks, what the other concedes, their styles. The rest of the read is public.
  matchStyle: {
    level: 2,
    weekly: true,
    reads: ["/api/matches/*/preview"],
    query: ["depth"],
  },
  // The exact scores and the goals expected of a match to come; its three chances are public.
  matchScores: {
    level: 2,
    reads: ["/api/forecasts/match"],
    query: ["depth"],
  },
  // A club's chances of finishing at each place, or of reaching each round; its likeliest place is public.
  finalPlaces: {
    level: 2,
    reads: ["/api/forecasts/season"],
    query: ["depth"],
  },
  // Every figure of a player, a period and a context; the main ones of his whole season are public (core-stats.js).
  playerStats: {
    level: 2,
    reads: ["/api/read/players", "/api/read/player"],
    query: ["depth"],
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
  // A club's style, trends, deserved points and every figure. The main ones, and each match's own, are public.
  clubStats: {
    level: 2,
    reads: ["/api/read/club"],
    query: ["depth"],
    list: "/api/styles",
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
  // All of them are, to the end of 1 February 2027 in Paris: the owner's choice for the January window, made once.
  transfer: { level: 3, reads: ["/api/forecasts/signing"], free: 1801522800 },
  // Every pass of a player's season, with its place: the Passing view of his scouting page.
  passMaps: { level: 3, reads: ["/api/players/*/passes"] },
  // Who is good despite few minutes; one name, the site's choice, is open to all: /api/finds/<season>.
  finds: { level: 3, reads: [], list: "/api/finds" },
  // The clubs where a player has the level, ranked in the page from figures that playerStats already opens.
  fit: { level: 3, reads: [], from: "playerStats" },
  matchPlan: { level: 3, reads: [], analysis: "match-plan" },
  exports: { level: 3, reads: [], analysis: "shot-zones-file" },
};

/** When a feature open to all goes back to its plan, in seconds; 0 when its plan alone opens it. */
export const freeUntil = ({ free }, now = Date.now()) =>
  free * 1000 > now ? free : 0;

/** The reserved reads, one per line: { path, level, query?, free? }. */
export const accessRules = (features = FEATURES) =>
  Object.values(features).flatMap(({ level, reads, query, free }) =>
    reads.map((path) => ({
      path,
      level,
      ...(query && { query }),
      ...(free && { free }),
    })),
  );

const RULES = accessRules().map((rule) => ({
  ...rule,
  parts: rule.path.split("/"),
}));

/** The level a read of the site asks for (0: public). The gate decides; this only spares a refused read. */
export function levelOfRead(url, now = Date.now()) {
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
      !freeUntil(rule, now) &&
      rule.parts.length <= parts.length &&
      rule.parts.every((part, i) => part === "*" || part === parts[i]) &&
      (!rule.query || rule.query.some((name) => params.has(name)))
    )
      level = rule.level;
  return level;
}

/**
 * Lists of favourites: how many, and how many players each takes. A limit only refuses what is added: what an account
 * already holds stays. A visitor has none: a favourite is what a free account keeps.
 */
export const LISTS = {
  free: { lists: 3, players: 10 },
  paid: { lists: 100, players: 30 },
};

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
