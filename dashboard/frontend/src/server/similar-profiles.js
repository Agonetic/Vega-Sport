/**
 * The players of a position who play most like one of them (Plus, dashboard/shared/plan-access.js), over his whole
 * profile and for each role he is read in. Worked out here, never in the browser (reserved-analyses.js): the page sends
 * the position's percentiles, which every visitor sees, and gets the ranking back.
 */
import { ROLE_PROFILES, STYLE_KEYS } from "../services/scouting.js";

/** `keys` and `rows`: [id, percentile of each key or null]. The answer's `parts` are indices of `keys`, closest first. */
export function similarProfiles({ keys, target, rows }) {
  const own = rows.find(([id]) => id === target)?.slice(1);
  if (!own) return { all: [], roles: {} };
  const rank = (wanted, least) => {
    const at = wanted.map((key) => keys.indexOf(key));
    const known = at.filter((i) => i >= 0 && own[i] != null);
    const required = least(known.length);
    const out = [];
    for (const [id, ...values] of rows) {
      if (id === target) continue;
      const parts = known
        .filter((i) => values[i] != null)
        .map((i) => [i, Math.abs(own[i] - values[i])]);
      if (!parts.length || parts.length < required) continue;
      const gap = parts.reduce((sum, [, gap]) => sum + gap, 0) / parts.length;
      out.push([
        id,
        Math.round((100 - gap) * 1e4) / 1e4,
        parts.sort((a, b) => a[1] - b[1]).map(([i]) => i),
      ]);
    }
    return out.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  };
  return {
    // A handful of shared indicators must not pass for a full profile.
    all: rank(STYLE_KEYS, (known) => Math.max(5, Math.ceil(known * 0.75))),
    // A role asks for every one of its figures.
    roles: Object.fromEntries(
      ROLE_PROFILES.map((role) => [
        role.id,
        rank(role.keys, () => role.keys.length),
      ]),
    ),
  };
}
