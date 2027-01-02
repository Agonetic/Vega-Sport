/**
 * The reserved reads: path (a `*` for one segment) -> minimum level (2 Plus, 3 Pro). A read that no
 * rule names is public. The gate before the cache applies the list (gate.mjs); the site reads the
 * same grid (dashboard/shared/plan-access.js) to know which plan opens a block.
 *
 * A read enters the grid only once it is served on a path of its own: an answer that carries public
 * and reserved content together cannot be refused before the cache (VI-38).
 *
 * The list takes effect at the edge only while the paywall is on (SSM /vega/v2/paywall,
 * infra/aws/api.yaml EdgeGate; DEPLOYMENT.md).
 */
import { accessRules } from "../../../dashboard/shared/plan-access.js";

export const ACCESS_RULES = accessRules().map(({ path, level, query, free }) => ({ prefix: path, level, ...(query && { query }), ...(free && { free }) }));
