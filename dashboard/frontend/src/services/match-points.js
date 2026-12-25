const finite = Number.isFinite;
/**
 * Poisson probabilities of 0 to n goals at a rate, n = ⌈rate + 12√rate + 12⌉: the goals left
 * out weigh less than 1e-12 (VI-23 B6).
 */
function poisson(lambda) {
  const n = Math.ceil(lambda + 12 * Math.sqrt(lambda) + 12);
  const out = new Array(n + 1);
  let p = Math.exp(-lambda);
  for (let k = 0; k <= n; k++) {
    out[k] = p;
    p = (p * lambda) / (k + 1);
  }
  return out;
}
/** Σ p[i] × P(other side scores fewer than i): the chance that the first side wins. */
function winMass(p, q) {
  let total = 0,
    below = 0;
  for (let i = 0; i < p.length; i++) {
    total += p[i] * below;
    if (i < q.length) below += q[i];
  }
  return total;
}
/** The largest xG a side may have (an engineering guard, not a sporting limit: no match nears it). */
const MAX_XG = 100;
/**
 * Win/draw/loss chances when each side scores Poisson(xG) goals; null for an xG that is not a
 * finite number in [0, MAX_XG]. xG is floored at 0.01 (documented choice); win, draw and loss
 * are each summed over the support, then normalised by their total (the dropped tail is
 * < 1e-12). The base counts shot by shot instead (agg.match_xpts_v3, 259): its season totals,
 * which rank the clubs before a match, are up to two points away from the sums made here.
 */
export function outcomeChances(xgFor, xgAgainst) {
  if (
    !finite(xgFor) ||
    !finite(xgAgainst) ||
    xgFor < 0 ||
    xgAgainst < 0 ||
    xgFor > MAX_XG ||
    xgAgainst > MAX_XG
  )
    return null;
  const a = poisson(Math.max(0.01, xgFor)),
    b = poisson(Math.max(0.01, xgAgainst));
  const win = winMass(a, b),
    loss = winMass(b, a);
  let draw = 0;
  for (let k = 0; k < Math.min(a.length, b.length); k++) draw += a[k] * b[k];
  const total = win + draw + loss;
  if (!(total > 0) || !Number.isFinite(total)) return null;
  return {
    win: win / total,
    draw: draw / total,
    loss: loss / total,
    xpts: (3 * win + draw) / total,
  };
}
